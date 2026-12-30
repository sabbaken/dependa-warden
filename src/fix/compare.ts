import { posix } from 'node:path'
import semver from 'semver'
import { bumpOf, isUpgradable, type AuditResult, type Vulnerability } from '../audit.ts'
import { detect, readGraph } from '../detect.ts'
import { mayBreak, SKIPPED, type Scope } from './scope.ts'
import type { AgentSummary, BehindPackage, FixedPackage, FixReport, RemainingPackage, UpgradedPackage } from './types.ts'

/** What the lockfiles install. */
export interface Installed {
  /** "root name" to versions. */
  versions: Map<string, Set<string>>
  /** "workspace name" to the version of a direct dependency. */
  direct: Map<string, { workspace: string; name: string; version: string }>
}

export async function readInstalled(dir: string): Promise<Installed> {
  const installed: Installed = { versions: new Map(), direct: new Map() }
  for (const root of (await detect(dir)).roots) {
    // A lockfile that cannot be read is reported by the audit.
    const graph = await readGraph(dir, root).catch(() => null)
    if (!graph) continue
    for (const { name, version } of graph.nodes.values()) {
      const key = `${root.path} ${name}`
      installed.versions.set(key, (installed.versions.get(key) ?? new Set()).add(version))
    }
    for (const importer of graph.importers) {
      const workspace = posix.join(root.path, importer.path)
      for (const dep of importer.deps) {
        const { name, version } = graph.nodes.get(dep.id)!
        installed.direct.set(`${workspace} ${name}`, { workspace, name, version })
      }
    }
  }
  return installed
}

export interface Snapshot { audit: AuditResult; installed: Installed }

const sameName = (a: Vulnerability, b: Vulnerability) => a.root === b.root && a.name === b.name

/** What the update did to the vulnerabilities, by what the lockfiles say and not by what the agent says. */
export function compare(before: Snapshot, after: Snapshot, summary: AgentSummary): Pick<FixReport, 'fixed' | 'remaining' | 'alsoChanged'> {
  const missing = before.audit.roots.find((r) => !after.audit.roots.some((a) => a.path === r.path))
  // Its vulnerabilities would look fixed.
  if (missing) throw new Error(`the lockfile in ${missing.path} could not be audited after the update`)

  const fixed = before.audit.vulnerabilities.flatMap((v): FixedPackage[] => {
    const now = after.audit.vulnerabilities.filter((a) => sameName(a, v))
    if (now.some((a) => a.version === v.version)) return []
    const known = before.audit.vulnerabilities.filter((b) => sameName(b, v)).map((b) => b.version)
    // A new version with the same advisory is still vulnerable.
    const still = new Set(now.filter((a) => !known.includes(a.version)).flatMap((a) => a.advisories.map((x) => x.url)))
    const advisories = v.advisories.filter((x) => !still.has(x.url))
    if (!advisories.length) return []
    const key = `${v.root} ${v.name}`
    const old = before.installed.versions.get(key) ?? new Set()
    const present = [...(after.installed.versions.get(key) ?? [])]
    if (present.includes(v.version)) return []
    const added = present.filter((x) => !old.has(x))
    // Several versions can be installed at once; the one in the same major version is the one that replaced it.
    const near = added.filter((x) => semver.parse(x)?.major === semver.parse(v.version)?.major)
    return [{
      root: v.root, name: v.name, from: v.version, to: near.length ? near : added.length ? added : present, severity: advisories[0]!.severity, advisories,
      direct: v.usedBy.some((u) => u.path.length === 1), dev: v.usedBy.length > 0 && v.usedBy.every((u) => u.dev),
    }]
  })

  const remaining = remainingOf(after.audit, summary, before.audit)
  const updated = new Set(fixed.map((f) => f.name))
  const alsoChanged = [...new Set([...before.installed.direct.keys(), ...after.installed.direct.keys()])].flatMap((key) => {
    const [old, now] = [before.installed.direct.get(key), after.installed.direct.get(key)]
    const { workspace, name } = (old ?? now)!
    if (old?.version === now?.version || updated.has(name)) return []
    return [{ workspace, name, from: old?.version ?? null, to: now?.version ?? null }]
  })
  return { fixed, remaining, alsoChanged }
}

const explained = (summary: AgentSummary | undefined, name: string) =>
  summary?.notDone.find((n) => n.package === name || n.package.startsWith(`${name}@`))

/** The agent left it and said why, so it is not sent back to it; the report still lists it. A vulnerability that the update brought in does not count. */
export const isSkipped = (summary: AgentSummary, { name, introduced }: RemainingPackage) =>
  !introduced && Boolean(explained(summary, name)?.reason.trim())

export function remainingOf(audit: AuditResult, summary?: AgentSummary, before: AuditResult = audit): RemainingPackage[] {
  return audit.vulnerabilities.map((v) => {
    const { root, name, version, severity, advisories, fix, waiting } = v
    const reason = explained(summary, name)?.reason.trim()
    const known = new Set(before.vulnerabilities.filter((b) => sameName(b, v)).flatMap((b) => b.advisories.map((a) => a.url)))
    return {
      root, name, version, severity, advisories, fix, ...(waiting ? { waiting } : {}),
      why: reason || (fix ? 'A safe version exists, but this update did not reach it.' 
        : waiting ? `The safe version is too new for the project's minimum release age until ${waiting.until.slice(0, 10)}.` : 'There is no safe version yet.'),
      introduced: advisories.some((a) => !known.has(a.url)),
    }
  })
}

/** What the upgrade did to the outdated direct dependencies, by what the lockfiles say. With a note, the agent may explain
 *  all packages it does not name with one "*" entry. */
export function compareUpgrade(before: Snapshot, after: Snapshot, summary: AgentSummary, scope: Scope, note = ''): NonNullable<FixReport['upgrade']> {
  const upgraded = before.audit.outdated.filter(isUpgradable).flatMap((o): UpgradedPackage[] => {
    const moved = new Map<string, string[]>()
    for (const workspace of o.workspaces) {
      // An alias can install a second version of the same package, so the old one must be gone too.
      if (after.audit.outdated.some((a) => a.root === o.root && a.name === o.name && a.current === o.current && a.workspaces.includes(workspace))) continue
      const to = after.installed.direct.get(`${posix.join(o.root, workspace)} ${o.name}`)?.version
      if (to && semver.valid(to) && semver.gt(to, o.current)) moved.set(to, [...(moved.get(to) ?? []), workspace])
    }
    return [...moved].map(([to, workspaces]) =>
      ({ root: o.root, name: o.name, from: o.current, to, latest: o.latest, bump: bumpOf(o.current, to)!, dev: o.dev, workspaces }))
  })
  const about = (name: string) => !scope.package || name === scope.package || upgraded.some((u) => u.name === name)
  const behind = after.audit.outdated.filter((o) => isUpgradable(o) && about(o.name)).map(({ root, name, current, latest }): BehindPackage => {
    if (scope.skipBreaking && mayBreak(current, latest)) return { root, name, version: current, latest, why: SKIPPED, explained: true }
    const reason = (explained(summary, name) ?? (note ? summary.notDone.find((n) => n.package === '*') : undefined))?.reason.trim()
    return { root, name, version: current, latest, why: reason || 'The update did not reach the latest version and gave no reason.', explained: Boolean(reason) }
  })
  return { upgraded, behind }
}

/** Direct dependencies that made a step that may break. */
export const breakingSteps = (before: Snapshot, after: Snapshot): string[] => [...before.installed.direct].flatMap(([key, { name, version }]) => {
  const now = after.installed.direct.get(key)?.version
  return now && semver.valid(version) && semver.valid(now) && mayBreak(version, now) ? [`${name} ${version} → ${now}`] : []
})

const TEST_FILE = /(^|\/)(tests?|__tests__|__snapshots__|e2e|specs?|checks|cypress|playwright)\/|\.(test|spec|e2e|cy)\.\w+$/i
const CHECK_CONFIG = /(^|\/)(\.?(eslint|prettier|biome|oxlint|stylelint|vitest|jest|playwright|cypress|lintstagedrc|lint-staged)[^/]*|tsconfig[^/]*\.json)$/i
const CI_FILE = /^(\.github|\.circleci|\.husky)\/|(^|\/)(\.gitlab-ci\.yml|azure-pipelines\.yml|Jenkinsfile|lefthook\.ya?ml)$/

type Manifest = Record<string, unknown> & { pnpm?: Record<string, unknown> }
const parse = (text: string): Manifest => {
  try { return JSON.parse(text) as Manifest } catch { return {} }
}
const differs = (a: unknown, b: unknown) => JSON.stringify(a ?? null) !== JSON.stringify(b ?? null)

/** Changes that could make the checks or the audit look better than they are. */
export async function findReviewFirst(files: string[], versions: (file: string) => Promise<readonly [string, string]>): Promise<string[]> {
  const notes: string[] = []
  for (const file of files) {
    if (TEST_FILE.test(file)) notes.push(`Test file changed: ${file}`)
    else if (CHECK_CONFIG.test(file)) notes.push(`Lint, type check or test settings changed: ${file}`)
    else if (CI_FILE.test(file)) notes.push(`CI or git hook changed: ${file}`)
    else if (/(^|\/)(\.npmrc|\.yarnrc(\.yml)?|pnpm-workspace\.yaml|\.pnpmfile\.c?js)$/.test(file)) notes.push(`Package manager settings changed: ${file}`)
    else if (/(^|\/)package\.json$/.test(file)) {
      const [old, now] = (await versions(file)).map(parse) as [Manifest, Manifest]
      if (differs(old.scripts, now.scripts)) notes.push(`Scripts changed: ${file}`)
      if (['overrides', 'resolutions', 'pnpm'].some((key) => differs(old[key], now[key]))) notes.push(`Version overrides or package manager settings changed: ${file}`)
      if (['eslintConfig', 'jest', 'prettier', 'lint-staged'].some((key) => differs(old[key], now[key]))) notes.push(`Lint or test settings changed: ${file}`)
    }
  }
  return notes
}

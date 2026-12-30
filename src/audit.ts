import semver from 'semver'
import { posix } from 'node:path'
import { detect, folder, readGraph, type PackageManager } from './detect.ts'
import type { LockGraph } from './lockfile/types.ts'
import { fetchAdvisories, fetchPackument, fetchReleaseTimes, type Advisory, type Packument } from './registry.ts'
import { isExcluded, readReleaseAge, type ReleaseAge } from './release-age.ts'
import type { Project } from './store.ts'
import { checkTools, findDeclarations, type Tool } from './toolchain.ts'

export const SEVERITIES = ['critical', 'high', 'moderate', 'low', 'info'] as const
export type Severity = (typeof SEVERITIES)[number]

export interface Vulnerability {
  root: string
  name: string
  version: string
  severity: Severity
  advisories: { title: string; url: string; severity: Severity }[]
  /** Smallest newer version without known vulnerabilities that may be installed now; null if there is none. */
  fix: string | null
  /** True when the fix may contain breaking changes. */
  fixIsBreaking: boolean
  /** The smallest safe version of all, if it is too new for the minimum release age, and when that ends. `fix` is then a higher one, or null. */
  waiting?: { version: string; until: string; isBreaking: boolean }
  usedBy: { workspace: string; dev: boolean; path: string[] }[]
}

export const BUMPS = ['major', 'minor', 'patch'] as const
export type Bump = (typeof BUMPS)[number]
export interface Outdated {
  root: string
  name: string
  current: string
  /** Newest version allowed by "^current", if newer than current. */
  compatible: string | null
  /** Newest version that may be installed now; the current one if there is nothing newer, or only `waiting`. */
  latest: string
  bump: Bump
  /** A still newer version that is too new for the minimum release age, and when that ends. Missing if there is none.
   *  `bump` and `compatible` are what they would be without that setting. */
  waiting?: { version: string; until: string; bump: Bump; compatible: string | null }
  deprecated: string | null
  dev: boolean
  workspaces: string[]
}

export interface AuditResult {
  project: Project
  date: string
  /** The audited commit of the default branch; missing if the files of the folder were audited. */
  source?: { branch: string; commit: string }
  roots: { path: string; pm: PackageManager; workspaces: { path: string; scripts: string[] }[]; packages: number; /** Missing if no minimum release age is set. */ releaseAge?: ReleaseAge }[]
  vulnerabilities: Vulnerability[]
  outdated: Outdated[]
  /** Node.js and package managers; missing in reports of earlier versions. */
  tools?: Tool[]
  /** Anything that made the audit incomplete. */
  warnings: string[]
}

const CHECKS = /^(build|lint|typecheck|type-check|test|e2e|check)(:|$)/

export async function audit(project: Project, source = folder(project.path)): Promise<AuditResult> {
  const { roots, files, manifests, warnings, privateScopes } = await detect(project.path, source)
  if (!roots.length) throw new Error('no pnpm, npm or yarn lockfile found')
  const isPublic = (name: string) => !privateScopes.has(name.split('/')[0]!)
  const result: AuditResult = { project, date: new Date().toISOString(), roots: [], vulnerabilities: [], outdated: [], warnings }
  let audited = 0
  let lastError: unknown

  const tools = findDeclarations(files, manifests, source.read, warnings)
    .then((found) => checkTools(found, roots.map((r) => r.pm), warnings))
  await Promise.all([
    ...roots.map(async (root) => {
      let graph: LockGraph
      try {
        graph = await readGraph(project.path, root, source)
      } catch (error) {
        lastError = error
        warnings.push(`${posix.join(root.path, root.lockfile)}: NOT AUDITED, ${(error as Error).message}`)
        return
      }
      audited++
      warnings.push(...graph.warnings.map((w) => (root.path === '.' ? w : `${root.path}: ${w}`)))
      const releaseAge = await readReleaseAge(root, files, source, warnings)
      result.roots.push({
        path: root.path,
        pm: root.pm,
        packages: graph.nodes.size,
        ...(releaseAge ? { releaseAge } : {}),
        workspaces: graph.importers.map((i) => ({
          path: i.path,
          scripts: Object.keys(root.manifests.get(i.path)?.scripts ?? {}).filter((s) => CHECKS.test(s)),
        })),
      })
      const [vulnerabilities, outdated] = await Promise.all([
        findVulnerabilities(graph, root.path, isPublic, warnings, releaseAge),
        findOutdated(graph, root.path, isPublic, warnings, releaseAge),
      ])
      result.vulnerabilities.push(...vulnerabilities)
      result.outdated.push(...outdated)
    }),
    tools.then((checked) => { result.tools = checked }),
  ])
  if (!audited) throw lastError
  result.roots.sort((a, b) => a.path.localeCompare(b.path))
  result.vulnerabilities.sort(
    (a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity) || a.name.localeCompare(b.name) || a.root.localeCompare(b.root),
  )
  result.outdated.sort((a, b) => a.name.localeCompare(b.name) || a.root.localeCompare(b.root))
  return result
}

/** Shortest dependency chain from each workspace to every package it pulls in. */
export function traceUsage(graph: LockGraph) {
  return graph.importers.map((importer) => {
    const parents = new Map<string, { from: string | null; dev: boolean }>()
    // Production first, so a package reached both ways counts as production.
    for (const dev of [false, true]) {
      let level = importer.deps.filter((d) => d.dev === dev && !parents.has(d.id)).map((d) => d.id)
      for (const id of level) parents.set(id, { from: null, dev })
      while (level.length) {
        const next: string[] = []
        for (const id of level) {
          for (const dep of graph.nodes.get(id)?.deps ?? []) {
            if (parents.has(dep)) continue
            parents.set(dep, { from: id, dev })
            next.push(dep)
          }
        }
        level = next
      }
    }
    const pathTo = (id: string) => {
      const path: string[] = []
      for (let at: string | null = id; at !== null; at = parents.get(at)!.from) path.unshift(graph.nodes.get(at)!.name)
      return path
    }
    return { workspace: importer.path, parents, pathTo }
  })
}

const isBreaking = (from: string, to: string) => !semver.satisfies(to, `^${from}`)
/** The size of the step to a newer version; null if it is not newer. A 0.x minor release may break, so it counts as major. */
export const bumpOf = (from: string, to: string): Bump | null => (!semver.gt(to, from) ? null
  : isBreaking(from, to) ? 'major'
  : semver.diff(from, to) === 'patch' ? 'patch' : 'minor')
/** False for an entry that is only deprecated or waiting: there is nothing newer to move to now. */
export const isUpgradable = ({ current, latest }: Outdated) => semver.gt(latest, current)
/** True if a safe version exists, but none that may be installed now: nothing can be done yet. */
export const isFixWaiting = ({ fix, waiting }: Pick<Vulnerability, 'fix' | 'waiting'>) => !fix && waiting !== undefined
const isVulnerable = (version: string, advisories: Advisory[]) =>
  advisories.some((a) => semver.satisfies(version, a.vulnerable_versions, { includePrerelease: true }))
const stableVersions = (packument: Packument) =>
  Object.keys(packument.versions).filter((v) => !semver.prerelease(v)).sort(semver.compare)

async function findVulnerabilities(
  graph: LockGraph, root: string, isPublic: (name: string) => boolean, warnings: string[], age: ReleaseAge | null,
): Promise<Vulnerability[]> {
  const versions = new Map<string, Set<string>>()
  for (const { name, version } of graph.nodes.values()) {
    if (!semver.valid(version) || !isPublic(name)) continue
    versions.set(name, (versions.get(name) ?? new Set()).add(version))
  }
  const advisories = await fetchAdvisories(versions)
  const usage = traceUsage(graph)

  const affected = [...advisories].flatMap(([name, all]) =>
    [...(versions.get(name) ?? [])].filter((v) => isVulnerable(v, all)).map((version) => ({ name, version, all })),
  )
  return Promise.all(
    affected.map(async ({ name, version, all }) => {
      const hits = all.filter((a) => isVulnerable(version, [a]))
        .sort((a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity))
      let fix: string | null = null
      let waiting: Vulnerability['waiting']
      try {
        const packument = await fetchPackument(name)
        const safe = stableVersions(packument).filter((v) => semver.gt(v, version) && !isVulnerable(v, all))
        fix = safe[0] ?? null
        if (fix && age) {
          try {
            const waitingUntil = await findWaiting(name, packument, age)
            const until = waitingUntil(fix)
            if (until) {
              waiting = { version: fix, until, isBreaking: isBreaking(version, fix) }
              fix = safe.find((v) => !waitingUntil(v)) ?? null
            }
          } catch (error) {
            warnings.push(`${name}: release dates unknown, so the fix may be too new to install, ${(error as Error).message}`)
          }
        }
      } catch (error) {
        warnings.push(`${name}: fix version unknown, ${(error as Error).message}`)
      }
      const ids = [...graph.nodes].filter(([, n]) => n.name === name && n.version === version).map(([id]) => id)
      const usedBy = usage.flatMap(({ workspace, parents, pathTo }) => {
        const reached = ids.filter((id) => parents.has(id))
        const id = reached.find((i) => !parents.get(i)!.dev) ?? reached[0]
        return id ? [{ workspace, dev: parents.get(id)!.dev, path: pathTo(id) }] : []
      })
      return {
        root, name, version, severity: hits[0]!.severity,
        advisories: hits.map(({ title, url, severity }) => ({ title, url, severity })),
        fix, fixIsBreaking: fix !== null && isBreaking(version, fix), ...(waiting ? { waiting } : {}), usedBy,
      }
    }),
  )
}

/** `tooNew` tells which versions may not be installed yet. */
export function compareVersions(current: string, packument: Packument, tooNew: (version: string) => boolean = () => false) {
  const tagged = packument['dist-tags'].latest
  if (!tagged) return null
  const newer = stableVersions(packument)
    .filter((v) => !packument.versions[v]!.deprecated && semver.gt(v, current) && semver.lte(v, tagged) && !tooNew(v))
  const latest = semver.gt(tagged, current) && tooNew(tagged) ? newer.at(-1) ?? current : tagged
  const compatible = newer.filter((v) => !isBreaking(current, v)).at(-1) ?? null
  const bump = bumpOf(current, latest)
  const flag = packument.versions[current]?.deprecated
  return { latest, compatible, bump, deprecated: flag ? String(flag) : null }
}

/** When a version may be installed, for versions that are still too new; null for all others. One without a known date counts as old enough:
 *  it is better to show an update too early than to hide it. */
async function findWaiting(name: string, packument: Packument, age: ReleaseAge, now = Date.now()): Promise<(version: string) => string | null> {
  const wait = age.minutes * 60_000
  if (packument.modified && Date.parse(packument.modified) + wait <= now) return () => null
  const times = await fetchReleaseTimes(name)
  return (version) => {
    const until = Date.parse(times[version] ?? '') + wait
    return until > now && !isExcluded(age, name, version) ? new Date(until).toISOString() : null
  }
}

async function findOutdated(
  graph: LockGraph, root: string, isPublic: (name: string) => boolean, warnings: string[], age: ReleaseAge | null,
): Promise<Outdated[]> {
  const direct = new Map<string, { name: string; current: string; dev: boolean; workspaces: string[] }>()
  for (const importer of graph.importers) {
    for (const dep of importer.deps) {
      const node = graph.nodes.get(dep.id)!
      if (!semver.valid(node.version)) continue
      if (!isPublic(node.name)) {
        warnings.push(`${node.name}: private registry, not checked`)
        continue
      }
      const key = `${node.name}@${node.version}`
      const entry = direct.get(key) ?? { name: node.name, current: node.version, dev: true, workspaces: [] }
      entry.dev &&= dep.dev
      if (!entry.workspaces.includes(importer.path)) entry.workspaces.push(importer.path)
      direct.set(key, entry)
    }
  }
  const checked = await Promise.all(
    [...direct.values()].map(async (dep): Promise<Outdated | null> => {
      try {
        const packument = await fetchPackument(dep.name)
        let cmp = compareVersions(dep.current, packument)
        if (!cmp || (!cmp.bump && !cmp.deprecated)) return null
        let waiting: Outdated['waiting']
        if (cmp.bump && age) {
          try {
            const waitingUntil = await findWaiting(dep.name, packument, age)
            const until = waitingUntil(cmp.latest)
            if (until) waiting = { version: cmp.latest, until, bump: cmp.bump, compatible: cmp.compatible }
            cmp = compareVersions(dep.current, packument, (v) => waitingUntil(v) !== null)!
          } catch (error) {
            warnings.push(`${dep.name}: release dates unknown, so the latest version may be too new to install, ${(error as Error).message}`)
          }
        }
        return { root, ...dep, ...cmp, bump: cmp.bump ?? 'patch', ...(waiting ? { waiting } : {}) }
      } catch (error) {
        warnings.push(`${dep.name}: latest version unknown, ${(error as Error).message}`)
        return null
      }
    }),
  )
  return checked.filter((o) => o !== null)
}

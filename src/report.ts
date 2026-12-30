import { posix } from 'node:path'
import { BUMPS, isFixWaiting, SEVERITIES, type AuditResult, type Outdated, type Vulnerability } from './audit.ts'
import type { ProjectRun } from './run.ts'
import { TOOL_LABELS, type Tool } from './toolchain.ts'

const cell = (text: string) => text.replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ')
const table = (head: string[], rows: string[][]) =>
  [head, head.map(() => '---'), ...rows].map((r) => `| ${r.map(cell).join(' | ')} |`).join('\n')

export function countBy<T extends string>(items: T[], order: readonly T[]) {
  return order.map((key) => [key, items.filter((i) => i === key).length] as const).filter(([, n]) => n > 0)
}

/** What to know about a version of Node.js or a package manager, in a few words. */
export function describeTool({ state, bump, endOfLife }: Tool): string {
  return {
    eol: `no longer supported since ${endOfLife}`, vulnerable: 'has known vulnerabilities', unchecked: 'not checked',
    outdated: `${bump} update`, unset: 'not set in the project', current: 'up to date',
  }[state]
}
/** Tools with a newer version to move to. */
export const outdatedTools = ({ tools = [] }: AuditResult) => tools.filter((t) => ['eol', 'vulnerable', 'outdated'].includes(t.state))
/** Tools that are as dangerous as a vulnerable package: with known vulnerabilities, or without security updates. */
export const unsafeTools = ({ tools = [] }: AuditResult) => tools.filter((t) => t.state === 'eol' || t.state === 'vulnerable')

/** "3 days", in the largest unit without a remainder. */
export function describeAge(minutes: number): string {
  const [size, unit] = minutes % 1440 === 0 ? [1440, 'day'] : minutes % 60 === 0 ? [60, 'hour'] : [1, 'minute']
  const n = Math.round((minutes / size) * 10) / 10
  return `${n} ${unit}${n === 1 ? '' : 's'}`
}
/** Dependencies with a new version that is too new for the minimum release age. */
export const waitingIn = ({ outdated }: AuditResult) => outdated.flatMap((o) => (o.waiting ? [{ ...o, waiting: o.waiting }] : []))

/** The column of a vulnerability: its severity, or "waiting" if no fix may be installed yet. */
export const vulnerabilityLevel = (v: Vulnerability) => (isFixWaiting(v) ? 'waiting' : v.severity)
export const VULNERABILITY_LEVELS = [...SEVERITIES, 'waiting'] as const

export function summarize(result: AuditResult) {
  const list = (counts: (readonly [string, number])[]) => counts.map(([k, n]) => `${n} ${k}`).join(', ') || 'none'
  const waiting = waitingIn(result).length
  return {
    /** Newer versions that may not be installed yet; empty if there are none. */
    waiting: waiting ? `${waiting} too new to install yet` : '',
    /** Only versions that need attention; empty if there are none. */
    tools: outdatedTools(result).map((t) => `${TOOL_LABELS[t.name]} ${t.version} ${describeTool(t)}`).join(', '),
    vulnerabilities: list(countBy(result.vulnerabilities.map(vulnerabilityLevel), VULNERABILITY_LEVELS)
      .map(([level, n]) => [level === 'waiting' ? 'with a fix that is too new to install yet' : level, n])),
    outdated: list(countBy(result.outdated.filter((o) => o.latest !== o.current).map((o) => o.bump), BUMPS)),
  }
}

/** The audited commit in a few words; null if the files of the folder were audited. */
export const describeSource = ({ source }: AuditResult) => source ? `${source.branch} at ${source.commit.slice(0, 7)}` : null

export type Status = 'failed' | 'incomplete' | 'vulnerable' | 'outdated' | 'clean'

/** The worst thing to know about a project. "clean" needs a complete audit with nothing found that can be acted on:
 *  a version that is too new to install does not count. A vulnerability always counts, also while its fix is too new. */
export function projectStatus(run: ProjectRun): Status {
  if (!run.ok) return 'failed'
  const { warnings, vulnerabilities, outdated } = run.result
  return warnings.length ? 'incomplete' : vulnerabilities.length || unsafeTools(run.result).length ? 'vulnerable' : outdated.some((o) => o.latest !== o.current || o.deprecated) || outdatedTools(run.result).length ? 'outdated' : 'clean'
}

export function renderReport(result: AuditResult): string {
  const { vulnerabilities, outdated, waiting, tools } = summarize(result)
  const out = [
    `# Audit: ${result.project.name}`, '',
    `- Date: ${result.date}`, `- Folder: ${result.project.path}`,
    ...(result.source ? [`- Audited: latest ${describeSource(result)} from origin, not the files in the folder`] : []),
    `- Vulnerable packages: ${vulnerabilities}`, `- Outdated direct dependencies: ${outdated}`,
    ...(waiting ? [`- Newer versions: ${waiting}`] : []),
    ...(tools ? [`- Node.js and package manager: ${tools}`] : []), '',
  ]
  if (result.warnings.length) out.push('## Not fully checked', '', ...[...new Set(result.warnings)].map((w) => `- ${w}`), '')

  out.push('## Vulnerabilities', '')
  const unsafe = unsafeTools(result)
  if (!result.vulnerabilities.length && !unsafe.length) out.push('No known vulnerabilities.', '')
  for (const t of unsafe) {
    out.push(`### ${TOOL_LABELS[t.name]} ${t.version}: ${describeTool(t)}`, '', `- Latest: ${t.latest}${t.bump === 'major' ? ' (may break)' : ''}`, `- Set in: ${t.places.join(', ')}`, '')
  }
  for (const v of result.vulnerabilities) {
    const fix = v.fix ? `${v.fix}${v.fixIsBreaking ? ' (may break)' : ''}` : v.waiting ? 'none that can be installed now' : 'no fixed version yet'
    out.push(`### ${v.severity}: ${v.name} ${v.version}`, '', `- Fix: ${fix}`)
    if (v.waiting) out.push(`- Too new to install yet: ${v.waiting.version}${v.waiting.isBreaking ? ' (may break)' : ''}, can be installed from ${v.waiting.until}. Do not install it before, and do not loosen the minimum release age.`)
    for (const u of v.usedBy) {
      out.push(`- Used by \`${posix.join(v.root, u.workspace)}\` (${u.dev ? 'dev' : 'production'}): ${u.path.join(' > ')}`)
    }
    if (!v.usedBy.length) out.push('- In the lockfile, but no workspace appears to use it')
    out.push(...v.advisories.map((a) => `- ${a.severity}: [${a.title.replace(/[[\]]/g, '')}](${a.url})`), '')
  }

  out.push('## Outdated direct dependencies', '')
  if (!result.outdated.some((o) => o.latest !== o.current || o.deprecated)) out.push(waiting ? 'No newer version can be installed now.' : 'Everything is up to date.', '')
  const row = (o: Outdated) => [
    o.name, o.current, o.compatible ?? '-', `${o.latest}${o.bump === 'major' ? ' (may break)' : ''}`, o.dev ? 'dev' : 'production',
    o.workspaces.map((w) => posix.join(o.root, w)).join(', '),
  ]
  for (const bump of BUMPS) {
    const rows = result.outdated.filter((o) => o.bump === bump && o.latest !== o.current)
    if (rows.length) out.push(`### ${bump}`, '', table(['Package', 'Current', 'Compatible', 'Latest', 'Type', 'Used by'], rows.map(row)), '')
  }
  const early = waitingIn(result)
  if (early.length) {
    out.push('### Too new to install yet', '', 'Do not install these versions before the date, and do not loosen the setting:', '',
      ...result.roots.flatMap((r) => (r.releaseAge ? [`- \`${r.path}\`: ${r.pm} waits ${describeAge(r.releaseAge.minutes)} after a release (${r.releaseAge.from})`] : [])), '',
      table(['Package', 'Current', 'New version', 'Can be installed from', 'Used by'], early.map((o) =>
        [o.name, o.current, o.waiting.version, o.waiting.until, o.workspaces.map((w) => posix.join(o.root, w)).join(', ')])), '')
  }
  const deprecated = result.outdated.filter((o) => o.deprecated)
  if (deprecated.length) out.push('### Deprecated', '', ...deprecated.map((o) => `- ${o.name} ${o.current}: ${cell(o.deprecated!)}`), '')

  if (result.tools) {
    out.push('## Node.js and package manager', '', 'From package.json, version files, Dockerfiles and GitHub workflows. "Version" is the newest release that the project allows.', '')
    out.push(table(['Tool', 'Set to', 'Version', 'Compatible', 'Latest', 'State', 'Where'], result.tools.map((t) =>
      [TOOL_LABELS[t.name], t.declared ?? '-', t.version ?? '-', t.compatible ?? '-', t.latest ?? '-', describeTool(t), t.places.join(', ') || '-'])), '')
  }

  out.push('## Workspaces', '')
  out.push(table(['Workspace', 'Package manager', 'Checks available'], result.roots.flatMap((r) =>
    r.workspaces.map((w) => [posix.join(r.path, w.path), r.pm, w.scripts.join(', ') || '-']))), '')
  return out.join('\n')
}

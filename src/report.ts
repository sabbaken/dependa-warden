import { posix } from 'node:path'
import { SEVERITIES, type AuditResult, type Bump, type Outdated } from './audit.ts'
import type { ProjectRun } from './run.ts'

const cell = (text: string) => text.replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ')
const table = (head: string[], rows: string[][]) =>
  [head, head.map(() => '---'), ...rows].map((r) => `| ${r.map(cell).join(' | ')} |`).join('\n')

export function countBy<T extends string>(items: T[], order: readonly T[]) {
  return order.map((key) => [key, items.filter((i) => i === key).length] as const).filter(([, n]) => n > 0)
}

const BUMPS: readonly Bump[] = ['major', 'minor', 'patch']

export function summarize(result: AuditResult) {
  const list = (counts: (readonly [string, number])[]) => counts.map(([k, n]) => `${n} ${k}`).join(', ') || 'none'
  return {
    vulnerabilities: list(countBy(result.vulnerabilities.map((v) => v.severity), SEVERITIES)),
    outdated: list(countBy(result.outdated.filter((o) => o.latest !== o.current).map((o) => o.bump), BUMPS)),
  }
}

/** The audited commit in a few words; null if the files of the folder were audited. */
export const describeSource = ({ source }: AuditResult) => source ? `${source.branch} at ${source.commit.slice(0, 7)}` : null

export type Status = 'failed' | 'incomplete' | 'vulnerable' | 'outdated' | 'clean'

/** The worst thing to know about a project. "clean" needs a complete audit with nothing found. */
export function projectStatus(run: ProjectRun): Status {
  if (!run.ok) return 'failed'
  const { warnings, vulnerabilities, outdated } = run.result
  return warnings.length ? 'incomplete' : vulnerabilities.length ? 'vulnerable' : outdated.length ? 'outdated' : 'clean'
}

export function renderReport(result: AuditResult): string {
  const { vulnerabilities, outdated } = summarize(result)
  const out = [
    `# Audit: ${result.project.name}`, '',
    `- Date: ${result.date}`, `- Folder: ${result.project.path}`,
    ...(result.source ? [`- Audited: latest ${describeSource(result)} from origin, not the files in the folder`] : []),
    `- Vulnerable packages: ${vulnerabilities}`, `- Outdated direct dependencies: ${outdated}`, '',
  ]
  if (result.warnings.length) out.push('## Not fully checked', '', ...[...new Set(result.warnings)].map((w) => `- ${w}`), '')

  out.push('## Vulnerabilities', '')
  if (!result.vulnerabilities.length) out.push('No known vulnerabilities.', '')
  for (const v of result.vulnerabilities) {
    const fix = v.fix ? `${v.fix}${v.fixIsBreaking ? ' (may break)' : ''}` : 'no fixed version yet'
    out.push(`### ${v.severity}: ${v.name} ${v.version}`, '', `- Fix: ${fix}`)
    for (const u of v.usedBy) {
      out.push(`- Used by \`${posix.join(v.root, u.workspace)}\` (${u.dev ? 'dev' : 'production'}): ${u.path.join(' > ')}`)
    }
    if (!v.usedBy.length) out.push('- In the lockfile, but no workspace appears to use it')
    out.push(...v.advisories.map((a) => `- ${a.severity}: [${a.title.replace(/[[\]]/g, '')}](${a.url})`), '')
  }

  out.push('## Outdated direct dependencies', '')
  if (!result.outdated.length) out.push('Everything is up to date.', '')
  const row = (o: Outdated) => [
    o.name, o.current, o.compatible ?? '-', o.latest, o.dev ? 'dev' : 'production',
    o.workspaces.map((w) => posix.join(o.root, w)).join(', '),
  ]
  for (const bump of BUMPS) {
    const rows = result.outdated.filter((o) => o.bump === bump && o.latest !== o.current)
    if (rows.length) out.push(`### ${bump}`, '', table(['Package', 'Current', 'Compatible', 'Latest', 'Type', 'Used by'], rows.map(row)), '')
  }
  const deprecated = result.outdated.filter((o) => o.deprecated)
  if (deprecated.length) out.push('### Deprecated', '', ...deprecated.map((o) => `- ${o.name} ${o.current}: ${cell(o.deprecated!)}`), '')

  out.push('## Workspaces', '')
  out.push(table(['Workspace', 'Package manager', 'Checks available'], result.roots.flatMap((r) =>
    r.workspaces.map((w) => [posix.join(r.path, w.path), r.pm, w.scripts.join(', ') || '-']))), '')
  return out.join('\n')
}

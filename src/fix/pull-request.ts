import { posix } from 'node:path'
import { SEVERITIES } from '../audit.ts'
import { countBy } from '../report.ts'
import { checkLabel } from './checks.ts'
import { code, link, md, scrub } from './text.ts'
import type { FixReport } from './types.ts'

/** GitHub accepts 65536 characters. */
const MAX_BODY = 60_000

const names = (report: FixReport) => [...new Set(report.fixed.map((f) => f.name))]
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

export function pullRequestTitle(report: FixReport): string {
  const all = names(report)
  return all.length <= 3 ? `Update vulnerable dependencies: ${all.join(', ')}`.slice(0, 200) : `Update ${all.length} vulnerable dependencies`
}

export function commitMessage(report: FixReport): string {
  const lines = report.fixed.map((f) => `- ${f.name}: ${f.from} -> ${f.to.join(', ') || 'removed'}`)
  return `${pullRequestTitle(report)}\n\n${[...new Set(lines)].join('\n')}\n`
}

/** `folders` are local paths that must not appear in the text. */
export function pullRequestBody(report: FixReport, folders: string[]): string {
  const clean = (text: string) => md(scrub(text, folders))
  const table = (head: string[], rows: string[][]) =>
    [head, head.map(() => '---'), ...rows].map((row) => `| ${row.join(' | ')} |`).join('\n')

  /** Every list shows at most `limit` entries and says how many it leaves out. */
  function render(limit: number): string {
    const some = <T>(items: T[], show: (item: T) => string) =>
      [...items.slice(0, limit).map(show), ...(items.length > limit ? [`- … and ${items.length - limit} more`] : [])].join('\n')
    const more = (total: number) => (total > limit ? `\n\n… and ${total - limit} more.` : '')
    const place = (root: string) => (root === '.' ? '' : ` in ${code(root)}`)
    const { fixed, remaining, alsoChanged, checks, summary, draftReasons, reviewFirst, warnings } = report
    const severities = countBy(fixed.map((f) => f.severity), SEVERITIES).map(([s, n]) => `${n} ${s}`).join(', ')
    const out: string[] = []

    if (draftReasons.length) {
      out.push(`> [!CAUTION]\n> **Not ready to merge.** The update could not be fully verified:\n${some(draftReasons, (r) => `> - ${clean(r)}`)}`)
    }
    out.push(`Updates ${plural(names(report).length, 'package')} with known vulnerabilities (${severities}) to versions without them${remaining.length ? '; some vulnerabilities remain, see below' : ''}. No other upgrades are intended.`)
    if (!checks.some((c) => c.after === 'passed')) {
      out.push(`> [!WARNING]\n> ${checks.length ? 'No check of the project passes' : 'The project has no check scripts'}, so nothing has verified that it still works.`)
    }

    out.push('## Updated packages', table(['Package', 'From', 'To', 'Severity', 'Dependency', 'Used in', 'Advisories'], fixed.slice(0, limit).map((f) => [
      code(f.name) + place(f.root), code(f.from), f.to.map(code).join(', ') || 'removed', f.severity,
      f.direct ? 'direct' : 'transitive', f.dev ? 'dev' : 'production',
      [...f.advisories.slice(0, limit).map((a) => link(a.title, a.url)), ...(f.advisories.length > limit ? [`and ${f.advisories.length - limit} more`] : [])].join('<br>'),
    ])) + more(fixed.length))
    if (alsoChanged.length) {
      out.push('Other direct dependencies whose version changed:', some(alsoChanged, (c) =>
        `- ${code(c.name)}${place(posix.normalize(c.workspace))}: ${c.from ? code(c.from) : 'not installed'} → ${c.to ? code(c.to) : 'removed'}`))
    }

    out.push('## Code changes', summary.codeChanges.length
      ? some(summary.codeChanges, (c) => `- ${code(scrub(c.file, folders))}: ${clean(c.change)} Why: ${clean(c.reason)}`)
      : 'The agent reported none.')
    if (reviewFirst.length) out.push('## Review these first', some(reviewFirst, (n) => `- ${clean(n)}`))
    if (summary.reviewerNotes.length) out.push('## Notes from the agent', some(summary.reviewerNotes, (n) => `- ${clean(n)}`))

    if (remaining.length) {
      out.push('## Remaining vulnerabilities', table(['Package', 'Version', 'Severity', 'Safe version', 'Why it remains'], remaining.slice(0, limit).map((r) => [
        code(r.name) + place(r.root), code(r.version), r.severity, r.fix ? code(r.fix) : 'none',
        (r.introduced ? '**New with this update.** ' : '') + clean(r.why),
      ])) + more(remaining.length))
    }
    if (warnings.length) out.push('## Not fully audited', 'There may be more vulnerabilities than listed here:', some(warnings, (w) => `- ${clean(w)}`))

    if (checks.length) {
      out.push('## Checks', table(['Check', 'Before', 'After'], checks.slice(0, limit).map((c) => [
        code(checkLabel(c)), c.before, c.before === 'passed' && c.after !== 'passed' ? `**${c.after}**` : c.after,
      ])) + more(checks.length))
      if (checks.some((c) => c.before !== 'passed')) out.push('A check that did not pass before the update cannot show whether the update broke something.')
    }
    out.push('---', 'Opened by upgrader. Claude Code made the change; versions, vulnerabilities and check results come from an audit and check runs before and after it.')
    return `${out.join('\n\n')}\n`
  }

  let body = render(200)
  for (let limit = 100; body.length > MAX_BODY && limit > 0; limit = Math.floor(limit / 2)) body = render(limit)
  return body
}

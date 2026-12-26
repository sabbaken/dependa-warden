import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { checkLabel } from './fix/checks.ts'
import type { FixOutcome } from './fix/types.ts'
import { projectStatus, type Status } from './report.ts'
import type { ProjectRun } from './run.ts'

/** What an update after the audit did to a project. The default branch stays as it was until the pull request is merged. */
export interface PageUpdate {
  state: 'ready' | 'draft' | 'existing' | 'none'
  /** The pull request; null if there is none. */
  url: string | null
  notes: string[]
  /** For each vulnerability of the audit: the versions that replace it in the pull request (none if the package is gone), or null if it is not fixed there. */
  fixed: (string[] | null)[]
}

/** What the page script receives. */
export interface PageData {
  date: string
  projects: (ProjectRun & { status: Status; update: PageUpdate | null })[]
}

/** Outcomes of an update by project name. */
export type Outcomes = ReadonlyMap<string, FixOutcome>

export function pageUpdate(run: ProjectRun, outcome: FixOutcome | undefined): PageUpdate | null {
  if (!run.ok || !outcome) return null
  const { vulnerabilities } = run.result
  const nothing = vulnerabilities.map(() => null)
  if (outcome.status === 'existing') {
    return { state: 'existing', url: outcome.url, notes: ['Not updated in this run: an earlier pull request is still open. This report does not know what it fixes.'], fixed: nothing }
  }
  if (outcome.status !== 'opened') {
    return { state: 'none', url: null, notes: [outcome.status === 'failed' ? `The update failed: ${outcome.error}` : outcome.message], fixed: nothing }
  }
  const { fixed, remaining, draftReasons, checks, warnings } = outcome.report
  const passed = checks.filter((c) => c.after === 'passed').length
  const failing = checks.filter((c) => c.after !== 'passed').map((c) => `${checkLabel(c)} (${c.after}${c.before === 'passed' ? '' : '; did not pass before either'})`)
  return {
    state: outcome.draft || draftReasons.length ? 'draft' : 'ready',
    url: outcome.url,
    notes: [
      ...draftReasons.map((reason) => `Not ready: ${reason}`),
      checks.length ? `Checks passed after the update: ${passed} of ${checks.length}.${failing.length ? ` Others: ${failing.join(', ')}.` : ''}`
        : 'The project has no check scripts, so nothing has verified that it still works.',
      ...(remaining.length ? [`Vulnerable packages that remain in the pull request: ${remaining.length}, see its description.`] : []),
      ...(warnings.length ? ['Not everything could be audited after the update, see the pull request.'] : []),
    ],
    // The branch may have moved on between the audit and the update, so only the same version with all its advisories gone counts.
    fixed: vulnerabilities.map((v) => {
      const same = (x: { root: string; name: string }) => x.root === v.root && x.name === v.name
      const fix = fixed.find((f) => same(f) && f.from === v.version)
      if (!fix || !v.advisories.every((a) => fix.advisories.some((b) => b.url === a.url))) return null
      return remaining.some((r) => same(r) && (r.version === v.version || fix.to.includes(r.version))) ? null : fix.to
    }),
  }
}

/** JSON that is safe inside a <script> element: no "</script" or "<!--" can appear. */
export const embedJson = (value: unknown) => JSON.stringify(value).replace(/</g, '\\u003c')

const asset = (name: string) => readFile(new URL(`./page/${name}`, import.meta.url), 'utf8')
const hash = (text: string) => `'sha256-${createHash('sha256').update(text).digest('base64')}'`

/** One self-contained page. The policy allows only our own script and style, and no network. */
export async function renderPage(date: string, runs: ProjectRun[], outcomes: Outcomes = new Map()): Promise<string> {
  const [script, style] = await Promise.all([asset('client.js'), asset('style.css')])
  const data: PageData = { date, projects: runs.map((run) => ({ ...run, status: projectStatus(run), update: pageUpdate(run, outcomes.get(run.project.name)) })) }
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src ${hash(script)}; style-src ${hash(style)}; img-src data:; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<meta name="color-scheme" content="light dark">
<title>Dependency audit</title>
<link rel="icon" href="data:,">
<style>${style}</style>
</head>
<body>
<noscript>This report needs JavaScript. The same data is in the Markdown and JSON files in the project folders next to this file.</noscript>
<script type="application/json" id="data">${embedJson(data)}</script>
<script>${script}</script>
</body>
</html>
`
}

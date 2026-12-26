import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { projectStatus, type Status } from './report.ts'
import type { ProjectRun } from './run.ts'

/** What the page script receives. */
export interface PageData {
  date: string
  projects: (ProjectRun & { status: Status })[]
}

/** JSON that is safe inside a <script> element: no "</script" or "<!--" can appear. */
export const embedJson = (value: unknown) => JSON.stringify(value).replace(/</g, '\\u003c')

const asset = (name: string) => readFile(new URL(`./page/${name}`, import.meta.url), 'utf8')
const hash = (text: string) => `'sha256-${createHash('sha256').update(text).digest('base64')}'`

/** One self-contained page. The policy allows only our own script and style, and no network. */
export async function renderPage(date: string, runs: ProjectRun[]): Promise<string> {
  const [script, style] = await Promise.all([asset('client.js'), asset('style.css')])
  const data: PageData = { date, projects: runs.map((run) => ({ ...run, status: projectStatus(run) })) }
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

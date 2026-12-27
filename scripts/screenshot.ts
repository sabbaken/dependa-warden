// Makes the pictures in README.md again: the real report page with invented projects, one for each status.
// Run: node scripts/screenshot.ts (needs Google Chrome; set CHROME to use another Chromium)
import { execFileSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { Bump, Outdated, Severity, Vulnerability } from '../src/audit.ts'
import { renderPage } from '../src/html.ts'
import type { ProjectRun } from '../src/run.ts'
import type { Tool } from '../src/toolchain.ts'

const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const SIZE = '1440,490'
const date = new Date().toISOString()

const repeat = <K extends string, T>(project: string, counts: Partial<Record<K, number>>, make: (kind: K, id: string) => T) =>
  (Object.entries(counts) as [K, number][]).flatMap(([kind, n]) => Array.from({ length: n }, (_, i) => make(kind, `${project}-${kind}-${i + 1}`)))

const vulnerability = (severity: Severity, id: string): Vulnerability => ({
  root: '.', name: `vulnerable-${id}`, version: '1.0.0', severity, fix: '1.0.1', fixIsBreaking: false,
  advisories: [{ title: 'Example', url: `https://example.com/${id}`, severity }],
  usedBy: [{ workspace: '.', dev: false, path: [`vulnerable-${id}`] }],
})
const outdated = (bump: Bump, id: string): Outdated => ({
  root: '.', name: `outdated-${id}`, current: '1.0.0', compatible: null, latest: { major: '2.0.0', minor: '1.1.0', patch: '1.0.1' }[bump],
  bump, deprecated: null, dev: false, workspaces: ['.'],
})
const tool = (name: Tool['name'], version: string, state: Tool['state'] = 'current', bump: Bump | null = null): Tool => ({
  name, state, declared: version, places: ['package.json'], version, compatible: null, latest: version, bump, endOfLife: null,
})

interface Findings { vulnerable?: Partial<Record<Severity, number>>; old?: Partial<Record<Bump, number>>; tools: Tool[]; warnings?: string[] }
const audited = (name: string, { vulnerable = {}, old = {}, tools, warnings = [] }: Findings): ProjectRun => {
  const project = { name, path: `~/projects/${name}` }
  return {
    project, ok: true, report: 'report.md',
    result: { project, date, roots: [], vulnerabilities: repeat(name, vulnerable, vulnerability), outdated: repeat(name, old, outdated), tools, warnings },
  }
}

const runs: ProjectRun[] = [
  audited('web-shop', {
    vulnerable: { critical: 1, high: 3, moderate: 4, low: 1 }, old: { major: 4, minor: 9, patch: 6 },
    tools: [tool('node', '20.20.2', 'eol', 'major'), tool('pnpm', '10.34.1', 'outdated', 'major')],
  }),
  audited('mobile-api', {
    vulnerable: { moderate: 2 }, old: { major: 1, minor: 3 },
    tools: [tool('node', '24.18.0'), tool('npm', '11.16.0')], warnings: ['@acme/auth: private registry, not checked'],
  }),
  audited('admin-panel', { old: { major: 2, minor: 5, patch: 3 }, tools: [tool('node', '24.15.0', 'outdated', 'minor'), tool('pnpm', '12.4.1')] }),
  audited('design-system', { tools: [tool('node', '24.18.0'), tool('pnpm', '12.4.1')] }),
  { project: { name: 'old-landing', path: '~/projects/old-landing' }, ok: false, error: 'no pnpm, npm or yarn lockfile found' },
]

const folder = await mkdtemp(join(tmpdir(), 'dependa-warden-'))
try {
  const page = join(folder, 'page.html')
  await writeFile(page, await renderPage(date, runs))
  for (const [theme, scheme] of [['light', 1], ['dark', 0]] as const) {
    const target = fileURLToPath(new URL(`../assets/report-${theme}.png`, import.meta.url))
    execFileSync(CHROME, [
      '--headless', `--user-data-dir=${join(folder, theme)}`, '--no-first-run', '--hide-scrollbars', '--force-device-scale-factor=2',
      `--window-size=${SIZE}`, `--blink-settings=preferredColorScheme=${scheme}`, `--screenshot=${target}`, pathToFileURL(page).href,
    ], { stdio: 'ignore', timeout: 60_000 })
    console.log(target)
  }
} finally {
  await rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}

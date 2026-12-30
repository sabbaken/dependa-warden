import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, beforeEach, mock, test } from 'node:test'

const home = mkdtempSync(join(tmpdir(), 'dependa-warden-age-'))
Object.assign(process.env, { HOME: home, XDG_CONFIG_HOME: join(home, 'config'), DEPENDA_WARDEN_HOME: join(home, 'data') })
for (const name of ['PNPM_CONFIG_HOME', 'NPM_CONFIG_USERCONFIG']) delete process.env[name]
mkdirSync(join(home, 'config', 'pnpm'), { recursive: true })
after(() => rmSync(home, { recursive: true, force: true }))
const { audit } = await import('../src/audit.ts')
const { remainingOf } = await import('../src/fix/compare.ts')
const { outdatedTargets, vulnerableTargets } = await import('../src/fix/scope.ts')
const { isExcluded, readReleaseAge } = await import('../src/release-age.ts')
const { renderPage, summarizePage } = await import('../src/html.ts')
const { projectStatus, renderReport, summarize } = await import('../src/report.ts')
const { skipReason } = await import('../src/tui/outcome.ts')

const HOUR = 3_600_000
const ago = (hours: number) => new Date(Date.now() - hours * HOUR).toISOString()
/** Hours since each release; the last one is "latest". */
const PACKAGES: Record<string, Record<string, number>> = {
  fresh: { '1.0.0': 900, '1.0.1': 10 },
  both: { '1.0.0': 900, '1.1.0': 200, '2.0.0': 10 },
  old: { '1.0.0': 900, '1.0.1': 200 },
  allowed: { '1.0.0': 900, '1.0.1': 10 },
  backport: { '1.0.0': 900, '1.0.1': 10, '2.0.0': 200 },
}
let full: string[] = []
let broken = ''
/** Vulnerable versions by package. */
let advisories: Record<string, string> = {}
mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
  if (url.endsWith('/bulk')) return Response.json(Object.fromEntries(Object.entries(advisories).map(([name, vulnerable_versions]) =>
    [name, [{ id: 1, url: `https://example.com/${name}`, title: 'Bad', severity: 'high', vulnerable_versions }]])))
  const name = url.split('/').at(-1)!.replace(/^private-/, '')
  const releases = PACKAGES[name.replace(/-.*/, '')]!
  const body = { 'dist-tags': { latest: Object.keys(releases).at(-1) }, versions: Object.fromEntries(Object.keys(releases).map((v) => [v, {}])) }
  if ((init.headers as Record<string, string>).accept !== 'application/json') return Response.json({ ...body, modified: ago(Math.min(...Object.values(releases))) })
  full.push(name)
  if (name === broken) return new Response('', { status: 404 })
  return Response.json({ ...body, time: Object.fromEntries(Object.entries(releases).map(([v, hours]) => [v, ago(hours)])) })
})

const USER = join(home, 'config', 'pnpm', 'config.yaml')
beforeEach(() => {
  full = []
  broken = ''
  advisories = {}
  rmSync(USER, { force: true })
})

/** An audit of a project that has 1.0.0 of these packages. */
function auditOf(names: string[], files: Record<string, string> = {}) {
  const all: Record<string, string> = {
    'package.json': JSON.stringify({ dependencies: Object.fromEntries(names.map((n) => [n, '^1.0.0'])) }),
    'pnpm-lock.yaml': `lockfileVersion: '9.0'
importers:
  .:
    dependencies:
${names.map((n) => `      ${n}: { specifier: ^1.0.0, version: 1.0.0 }`).join('\n')}
packages:
${names.map((n) => `  ${n}@1.0.0: { resolution: { integrity: x } }`).join('\n')}
snapshots:
${names.map((n) => `  ${n}@1.0.0: {}`).join('\n')}
`, ...files }
  return audit({ name: 'a', path: '/a' }, { list: async () => Object.keys(all), read: async (file) => all[file]! })
}
const scope = { goal: 'latest' as const, package: null, skipBreaking: false }

test('a version that is too new waits, and an older one that is old enough is offered instead', async () => {
  writeFileSync(USER, 'minimumReleaseAge: 4320\nminimumReleaseAgeExclude: [allowed]\n')
  const result = await auditOf(['fresh', 'both', 'old', 'allowed'])
  assert.deepEqual(result.outdated.map((o) => [o.name, o.latest, o.bump, o.waiting?.version]), [
    ['allowed', '1.0.1', 'patch', undefined], ['both', '1.1.0', 'minor', '2.0.0'], ['fresh', '1.0.0', 'patch', '1.0.1'], ['old', '1.0.1', 'patch', undefined],
  ])
  const both = result.outdated.find((o) => o.name === 'both')!
  assert.deepEqual([both.waiting!.bump, both.waiting!.compatible, both.compatible], ['major', '1.1.0', '1.1.0'])
  const until = Date.parse(result.outdated.find((o) => o.name === 'fresh')!.waiting!.until)
  assert.ok(Math.abs(until - Date.now() - 62 * HOUR) < 60_000)
  assert.ok(!full.includes('old'), 'dates of a package without recent changes are not needed')
  assert.deepEqual(outdatedTargets(result, scope).map((o) => o.name), ['allowed', 'both', 'old'])
  assert.deepEqual(result.warnings.filter((w) => /release/.test(w)), [])
  assert.match(renderReport(result), /Newer versions: 2 too new to install yet[^]*waits 3 days after a release \(.*config\.yaml\)[^]*\| fresh \| 1\.0\.0 \| 1\.0\.1 \|/)
})

test('a project where everything newer is too new is clean, and the update says why it does nothing', async () => {
  writeFileSync(USER, 'minimumReleaseAge: 4320\n')
  const run = { project: { name: 'a', path: '/a' }, ok: true as const, report: '', result: { ...await auditOf(['fresh']), warnings: [] } }
  assert.equal(projectStatus(run), 'clean')
  assert.deepEqual(skipReason(run, 'latest'), { mark: ['✓', 'green'], word: 'nothing to update', lines: ['Too new to install yet: fresh 1.0.1.'] })
  assert.deepEqual(skipReason(run, 'safe')!.lines, [])
})

test('a fix that is too new waits, and a higher one that is old enough is offered instead', async () => {
  writeFileSync(USER, 'minimumReleaseAge: 4320\nminimumReleaseAgeExclude: [allowed]\n')
  advisories = { fresh: '1.0.0', old: '1.0.0', allowed: '1.0.0', backport: '1.0.0', both: '*' }
  const result = { ...await auditOf(['fresh', 'old', 'allowed', 'backport', 'both']), warnings: [] }
  assert.deepEqual(result.vulnerabilities.map((v) => [v.name, v.fix, v.fixIsBreaking, v.waiting?.version, v.waiting?.isBreaking]), [
    ['allowed', '1.0.1', false, undefined, undefined], ['backport', '2.0.0', true, '1.0.1', false], ['both', null, false, undefined, undefined],
    ['fresh', null, false, '1.0.1', false], ['old', '1.0.1', false, undefined, undefined],
  ])
  assert.deepEqual(vulnerableTargets(result, { ...scope, goal: 'safe' }).map((v) => v.name), ['allowed', 'backport', 'old'])
  assert.equal(summarize(result).vulnerabilities, '4 high, 1 with a fix that is too new to install yet')
  assert.match(renderReport(result), /high: fresh 1\.0\.0\n\n- Fix: none that can be installed now\n- Too new to install yet: 1\.0\.1, can be installed from /)
})

test('a project whose only fix is too new stays vulnerable, and the update says why it does nothing', async () => {
  writeFileSync(USER, 'minimumReleaseAge: 4320\n')
  advisories = { fresh: '1.0.0' }
  const run = { project: { name: 'a', path: '/a' }, ok: true as const, report: '', result: { ...await auditOf(['fresh']), warnings: [] } }
  assert.equal(projectStatus(run), 'vulnerable')
  const view = skipReason(run, 'safe')!
  assert.deepEqual([view.word, view.lines], ['NOT UPDATED: fix too new to install yet', ['Still vulnerable, the fix is too new to install yet: fresh 1.0.1.']])
  assert.match(remainingOf(run.result)[0]!.why, /^The safe version is too new/)
  assert.deepEqual(summarizePage(await renderPage('', [run]))![0]!.vulnerable, { waiting: 1 })
})

test('a fix with an unknown release date counts as installable, with a warning', async () => {
  writeFileSync(USER, 'minimumReleaseAge: 4320\n')
  advisories = { 'fresh-broken': '1.0.0' }
  broken = 'fresh-broken'
  const result = await auditOf(['fresh-broken'])
  assert.deepEqual([result.vulnerabilities[0]!.fix, result.vulnerabilities[0]!.waiting], ['1.0.1', undefined])
  assert.ok(result.warnings.some((w) => /release dates unknown, so the fix may be too new/.test(w)))
})

test('without the setting, or with 0 in the project, the newest version counts', async () => {
  assert.equal((await auditOf(['fresh'])).outdated[0]!.latest, '1.0.1')
  writeFileSync(USER, 'minimumReleaseAge: 4320\n')
  const result = await auditOf(['fresh'], { 'pnpm-workspace.yaml': 'minimumReleaseAge: 0\n' })
  assert.deepEqual([result.outdated[0]!.latest, result.outdated[0]!.waiting], ['1.0.1', undefined])
  assert.deepEqual(full, [])
})

test('unknown release dates and unreadable settings hide nothing', async () => {
  writeFileSync(USER, 'minimumReleaseAge: 4320\n')
  broken = 'fresh-broken'
  const result = await auditOf(['fresh-broken'])
  assert.equal(result.outdated[0]!.latest, '1.0.1')
  assert.ok(result.warnings.some((w) => /fresh-broken: release dates unknown/.test(w)))
  writeFileSync(USER, 'minimumReleaseAge: soon\n')
  const other = await auditOf(['fresh'])
  assert.equal(other.outdated[0]!.latest, '1.0.1')
  assert.ok(other.warnings.some((w) => /minimum release age not read, "soon"/.test(w)))
})

test('npm counts days and Yarn has units; the project wins over the user', async () => {
  const read = (pm: 'npm' | 'yarn', file: string, text: string) => readReleaseAge(
    { path: 'web', pm, lockfile: '', manifests: new Map() }, [`web/${file}`], { list: async () => [], read: async () => text }, [])
  writeFileSync(join(home, '.npmrc'), 'min-release-age=3\nmin-release-age-exclude[]=@acme/*\nmin-release-age-exclude[]=nx\n')
  assert.deepEqual(await read('npm', '.npmrc', '; min-release-age=9\nregistry=x\n'), { minutes: 4320, from: '~/.npmrc', exclude: ['@acme/*', 'nx'] })
  assert.deepEqual(await read('npm', '.npmrc', 'min-release-age = 1\n'), { minutes: 1440, from: 'web/.npmrc', exclude: ['@acme/*', 'nx'] })
  assert.equal((await read('yarn', '.yarnrc.yml', 'npmMinimalAgeGate: 1w\n'))?.minutes, 10080)
  assert.equal((await read('yarn', '.yarnrc.yml', 'npmMinimalAgeGate: 90\n'))?.minutes, 90)
})

test('exceptions: names, patterns, versions and negation', () => {
  const excluded = (exclude: string[], name: string, version = '1.0.0') => isExcluded({ minutes: 1, from: '', exclude }, name, version)
  assert.ok(excluded(['@acme/*'], '@acme/a') && !excluded(['@acme/*'], '@other/a') && !excluded(['react'], 'react-dom'))
  assert.ok(excluded(['nx@1.0.0 || 1.0.2'], 'nx', '1.0.2') && !excluded(['nx@1.0.0 || 1.0.2'], 'nx', '1.0.1'))
  assert.ok(excluded(['@acme/a@^1.0.0'], '@acme/a', '1.5.0') && !excluded(['@acme/a@^1.0.0'], '@acme/a', '2.0.0'))
  assert.ok(excluded(['@acme/*', '!@acme/b'], '@acme/a') && !excluded(['@acme/*', '!@acme/b'], '@acme/b') && !excluded([], 'a'))
})

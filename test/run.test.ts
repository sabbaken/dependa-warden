import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { Script } from 'node:vm'
import type { AuditResult, Vulnerability } from '../src/audit.ts'
import type { FixOutcome, FixReport } from '../src/fix/types.ts'
import type { IndexData, PageData } from '../src/html.ts'
import type { Project } from '../src/store.ts'

const home = await mkdtemp(join(tmpdir(), 'dependa-warden-'))
process.env.DEPENDA_WARDEN_HOME = home
after(() => rm(home, { recursive: true }))
// Loaded only now, because the store reads DEPENDA_WARDEN_HOME on import.
const { updateIndex } = await import('../src/contents.ts')
const { embedJson, pageUpdate, renderPage } = await import('../src/html.ts')
const { projectStatus } = await import('../src/report.ts')
const { fetchPackument } = await import('../src/registry.ts')
const { runAudit, updatePage } = await import('../src/run.ts')
const { lastFailure, latestPage, latestReport, removeOldReports } = await import('../src/store.ts')

const project = (name: string): Project => ({ name, path: `/projects/${name}` })
const result = (name: string, extra: Partial<AuditResult> = {}): AuditResult => ({
  project: project(name), date: '2026-01-02T03:04:05.678Z', roots: [], vulnerabilities: [], outdated: [], warnings: [], ...extra,
})
const readData = (html: string) =>
  JSON.parse(html.match(/<script type="application\/json" id="data">(.*?)<\/script>/s)![1]!) as PageData

test('embedded data cannot leave its script element', async () => {
  const hostile = '</script><script>alert(1)</script><!-- <script>'
  assert.ok(!embedJson({ hostile }).includes('<'))
  const html = await renderPage('2026-01-02T03:04:05.678Z', [
    { project: project(hostile), ok: true, result: result(hostile, { warnings: [hostile] }), report: hostile },
    { project: project('b'), ok: false, error: hostile },
  ])
  assert.equal(html.match(/<script/g)?.length, 2)
  assert.equal(html.match(/<\/script/g)?.length, 2)
  assert.ok(!html.includes('alert(1)</script>'))
  const [a, b] = readData(html).projects
  assert.equal(a?.project.name, hostile)
  assert.equal(!b?.ok && b?.error, hostile)
})

test('failed and incomplete projects are never clean', () => {
  const run = (extra: Partial<AuditResult> = {}) => ({ project: project('a'), ok: true as const, result: result('a', extra), report: '' })
  assert.equal(projectStatus(run()), 'clean')
  assert.equal(projectStatus(run({ warnings: ['x: not checked'] })), 'incomplete')
  assert.equal(projectStatus({ project: project('a'), ok: false, error: 'no lockfile' }), 'failed')
})

test('one failure, in the audit or in saving, does not lose the other projects', async () => {
  await mkdir(join(home, 'reports'), { recursive: true })
  await writeFile(join(home, 'reports', 'unwritable'), 'a file where the project folder should be')
  const seen: string[] = []
  const run = await runAudit([project('good'), project('broken'), project('unwritable')], (r) => seen.push(r.project.name), async ({ name }) => {
    if (name === 'broken') throw new Error('no lockfile')
    return result(name)
  })
  assert.deepEqual(run.projects.map((r) => r.ok), [true, false, false])
  assert.deepEqual(seen.sort(), ['broken', 'good', 'unwritable'])
  assert.ok(run.projects[0]!.ok && (await readFile(run.projects[0]!.report, 'utf8')).startsWith('# Audit: good'))
  assert.equal(await latestPage(), run.page)
  assert.deepEqual(readData(await readFile(run.page!, 'utf8')).projects.map((p) => p.status), ['clean', 'failed', 'failed'])
})

test('a page is written even when every project failed', async () => {
  const run = await runAudit([project('a')], undefined, async () => { throw new Error('offline') })
  assert.deepEqual(readData(await readFile(run.page!, 'utf8')).projects.map((p) => p.status), ['failed'])
})

test('a failure after a good audit is remembered until the next good one', async () => {
  const a = project('a-then-failed')
  const run = (fail: boolean, date = new Date().toISOString()) => runAudit([a], undefined, async () => {
    if (fail) throw new Error('offline')
    return result(a.name, { date })
  })
  await run(false)
  assert.equal(await lastFailure(a), null)
  await run(true)
  assert.equal((await lastFailure(a))?.error, 'offline')
  assert.ok(await latestReport(a.name))
  assert.equal(await lastFailure({ ...a, path: '/another/project' }), null)
  await run(false, new Date(Date.now() + 1000).toISOString())
  assert.equal(await lastFailure(a), null)
})

test('a failed registry answer is not kept for the next audit', async (t) => {
  const answers = [new Response('', { status: 404 }), Response.json({ 'dist-tags': {}, versions: {} })]
  t.mock.method(globalThis, 'fetch', async () => answers.shift()!)
  await assert.rejects(fetchPackument('x'), /404/)
  assert.deepEqual(await fetchPackument('x'), { 'dist-tags': {}, versions: {} })
})

test('an aborted run saves and reports nothing more', async () => {
  const before = await latestPage()
  const abort = new AbortController()
  const seen: string[] = []
  const run = runAudit([project('stopped')], (r) => seen.push(r.project.name), async ({ name }) => {
    abort.abort()
    return result(name)
  }, abort.signal)
  await assert.rejects(run, { name: 'AbortError' })
  assert.deepEqual(seen, [])
  assert.equal(await latestReport('stopped'), null)
  assert.equal(await lastFailure(project('stopped')), null)
  assert.equal(await latestPage(), before)
})

test('only audit reports older than seven days are deleted', async () => {
  const dir = join(home, 'reports', 'aged')
  await mkdir(dir, { recursive: true })
  const old = '2025-03-01T11-59-59-999Z'
  const recent = '2025-03-01T12-00-00-000Z'
  const kept = [`${recent}-audit.json`, `${recent}-audit.md`, `${recent}-failed.json`, `${old}-fix.log`, '2020-notes-audit.md']
  for (const name of [...kept, `${old}-audit.json`, `${old}-audit.md`, `${old}-failed.json`]) await writeFile(join(dir, name), '')
  for (const date of [old, recent]) await writeFile(join(home, 'reports', `${date}-audit.html`), '')
  await removeOldReports(Date.parse('2025-03-08T12:00:00.000Z'))
  assert.deepEqual((await readdir(dir)).sort(), kept.sort())
  const pages = await readdir(join(home, 'reports'))
  assert.ok(pages.includes(`${recent}-audit.html`) && !pages.includes(`${old}-audit.html`))
})

const advisory = (id: string) => ({ title: id, url: `https://github.com/advisories/${id}`, severity: 'high' as const })
const vulnerable = (name: string, version: string, ...ids: string[]): Vulnerability =>
  ({ root: '.', name, version, severity: 'high', advisories: ids.map(advisory), fix: '9.0.0', fixIsBreaking: false, usedBy: [] })
const opened = (extra: Partial<FixReport>, draft = false): FixOutcome => ({
  project: project('a'), goal: 'safe', package: null, log: null, leftover: null, status: 'opened', url: 'https://github.com/acme/a/pull/1', draft,
  report: { package: null, upgrade: null, fixed: [], remaining: [], alsoChanged: [], checks: [], summary: { codeChanges: [], reviewerNotes: [], notDone: [] }, draftReasons: [], reviewFirst: [], warnings: [], ...extra },
})
const fixed = (name: string, from: string, to: string[], ...ids: string[]) =>
  ({ root: '.', name, from, to, severity: 'high' as const, advisories: ids.map(advisory), direct: true, dev: false })

test('only what the pull request fully fixes is marked as fixed', () => {
  const run = { project: project('a'), ok: true as const, report: '', result: result('a', { vulnerabilities: [
    vulnerable('good', '1.0.0', 'g'), vulnerable('gone', '1.0.0', 'r'), vulnerable('other-version', '1.0.0', 'o'),
    vulnerable('partial', '1.0.0', 'p1', 'p2'), vulnerable('new-problem', '1.0.0', 'n1'), vulnerable('untouched', '1.0.0', 'u'),
  ] }) }
  const outcome = opened({
    fixed: [fixed('good', '1.0.0', ['1.0.1'], 'g'), fixed('gone', '1.0.0', [], 'r'), fixed('other-version', '1.1.0', ['1.2.0'], 'o'),
      fixed('partial', '1.0.0', ['1.0.1'], 'p1'), fixed('new-problem', '1.0.0', ['2.0.0'], 'n1')],
    remaining: [{ ...vulnerable('new-problem', '2.0.0', 'n2'), why: '', introduced: true }],
  })
  const update = pageUpdate(run, outcome)!
  assert.deepEqual(update.fixed, [['1.0.1'], [], null, null, null, null])
  assert.equal(update.state, 'ready')
  assert.equal(pageUpdate(run, opened({ draftReasons: ['tests fail'] }))!.state, 'draft')
  assert.equal(pageUpdate(run, opened({}, true))!.state, 'draft')
  const base = { project: project('a'), goal: 'safe' as const, package: null, log: null, leftover: null }
  const existing = pageUpdate(run, { ...base, status: 'existing', url: 'https://github.com/acme/a/pull/2' })!
  assert.ok(existing.url && existing.fixed.every((f) => f === null))
  assert.match(pageUpdate(run, { ...base, status: 'failed', step: 'agent', error: 'boom', worktree: null, branch: null })!.notes[0]!, /boom/)
  assert.equal(pageUpdate(run, { ...base, status: 'included', url: 'u', by: 'x' }), null)
  assert.equal(pageUpdate({ project: project('a'), ok: false, error: 'x' }, outcome), null)
})

test('an update is written into the page of its audit, and the project stays vulnerable until the merge', async () => {
  const run = await runAudit([project('a')], undefined, async () => result('a', { vulnerabilities: [vulnerable('x', '1.0.0', 'x')] }))
  assert.equal(await updatePage(run, new Map([['a', [opened({ fixed: [fixed('x', '1.0.0', ['1.0.1'], 'x')] })]]])), run.page)
  const [a] = readData(await readFile(run.page!, 'utf8')).projects
  assert.equal(a!.status, 'vulnerable')
  assert.deepEqual(a!.updates[0]?.fixed, [['1.0.1']])
})

test('a dependency counts as upgraded only if every workspace moved', () => {
  const outdated = (name: string, workspaces: string[]) =>
    ({ root: '.', name, current: '1.0.0', compatible: null, latest: '2.0.0', bump: 'major' as const, deprecated: null, dev: false, workspaces })
  const run = { project: project('a'), ok: true as const, report: '', result: result('a', { outdated: [outdated('all', ['.', 'web']), outdated('half', ['.', 'web']), outdated('none', ['.'])] }) }
  const moved = (name: string, to: string, workspaces: string[]) =>
    ({ root: '.', name, from: '1.0.0', to, latest: '2.0.0', bump: 'major' as const, dev: false, workspaces })
  const outcome = opened({ upgrade: { upgraded: [moved('all', '2.0.0', ['.']), moved('all', '1.5.0', ['web']), moved('half', '2.0.0', ['.'])], behind: [] } })
  assert.deepEqual(pageUpdate(run, { ...outcome, goal: 'latest' })!.upgraded, [['2.0.0', '1.5.0'], null, null])
})

const readIndex = async () => {
  const html = await readFile(join(home, 'reports', 'index.html'), 'utf8')
  return JSON.parse(html.match(/<script type="application\/json" id="data">(.*?)<\/script>/s)![1]!) as IndexData
}

test('the contents page lists every report, the newest first, and follows updates and deletions', async () => {
  const hostile = '</script><b>'
  const run = await runAudit([project('a'), project(hostile), project('broken')], undefined, async ({ name }) => {
    if (name === 'broken') throw new Error('no lockfile')
    return result(name, { vulnerabilities: name === 'a' ? [vulnerable('x', '1.0.0', 'x')] : [] })
  })
  const file = run.page!.split('/').at(-1)!
  const listed = async () => (await readIndex()).reports.find((r) => r.file === file)
  const entry = await listed()
  assert.equal(entry?.date, run.date)
  assert.deepEqual(entry?.projects, [
    { name: 'a', status: 'vulnerable', vulnerable: { high: 1 }, outdated: {}, pulls: [] },
    { name: hostile, status: 'clean', vulnerable: {}, outdated: {}, pulls: [] },
    { name: 'broken', status: 'failed', vulnerable: null, outdated: null, pulls: [] },
  ])
  const files = (await readIndex()).reports.map((r) => r.file)
  assert.deepEqual(files, files.toSorted().reverse())

  await updatePage(run, new Map([['a', [opened({})]]]))
  assert.deepEqual((await listed())?.projects?.[0]?.pulls, ['https://github.com/acme/a/pull/1'])
  await writeFile(run.page!, 'damaged')
  await updateIndex()
  assert.equal((await listed())?.projects, null)
  await rm(run.page!)
  await updateIndex()
  assert.equal(await listed(), undefined)
  assert.ok((await latestPage())?.endsWith('-audit.html'))
})

test('page scripts are valid classic scripts', async () => {
  await updateIndex()
  for (const html of [await renderPage('2026-01-02T03:04:05.678Z', []), await readFile(join(home, 'reports', 'index.html'), 'utf8')]) {
    const code = html.match(/<script>(.*?)<\/script>/s)![1]!
    assert.doesNotThrow(() => new Script(code))
  }
})

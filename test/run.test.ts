import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import type { AuditResult } from '../src/audit.ts'
import type { PageData } from '../src/html.ts'
import type { Project } from '../src/store.ts'

const home = await mkdtemp(join(tmpdir(), 'upgrader-'))
process.env.UPGRADER_HOME = home
after(() => rm(home, { recursive: true }))
// Loaded only now, because the store reads UPGRADER_HOME on import.
const { embedJson, renderPage } = await import('../src/html.ts')
const { projectStatus } = await import('../src/report.ts')
const { fetchPackument } = await import('../src/registry.ts')
const { runAudit } = await import('../src/run.ts')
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

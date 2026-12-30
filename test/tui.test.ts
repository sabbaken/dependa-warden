import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { after, test } from 'node:test'
import type { AuditResult, Vulnerability } from '../src/audit.ts'
import type { FixOptions } from '../src/fix/fix.ts'
import type { FixOutcome, FixReport, Step } from '../src/fix/types.ts'
import type { ProjectRun } from '../src/run.ts'
import type { Host } from '../src/tui/app.ts'
import type { Key } from '../src/tui/keys.ts'

const home = await mkdtemp(join(tmpdir(), 'dependa-warden-'))
process.env.DEPENDA_WARDEN_HOME = home
after(() => rm(home, { recursive: true }))
// Loaded only now, because the store reads DEPENDA_WARDEN_HOME on import.
const { canOpen } = await import('../src/open.ts')
const { ACTIONS, toggleAction } = await import('../src/tui/actions.ts')
const { App } = await import('../src/tui/app.ts')
const { edit, field, fieldView, pastedPath } = await import('../src/tui/field.ts')
const { readKeys, shortcut } = await import('../src/tui/keys.ts')
const { footer, frame } = await import('../src/tui/layout.ts')
const { move, scrolled, scrollTo, toggle, toggleAll, triState } = await import('../src/tui/list.ts')
const { duration, outcomeView, skipReason } = await import('../src/tui/outcome.ts')
const { lastAudit } = await import('../src/tui/status.ts')
const { clean, cut, fit, lineWidth, pad, width, wrap } = await import('../src/tui/text.ts')

type Lines = ReturnType<typeof frame>['lines']
const plain = (lines: Lines) => lines.map((line) => line.map((s) => (typeof s === 'string' ? s : s[0])).join('').trimEnd())
const key = (name: string, extra: Partial<Key> = {}): Key => ({ name, text: name.length === 1 ? name : '', ctrl: false, meta: false, ...extra })
const audited = (name: string, extra: Partial<AuditResult> = {}): AuditResult => ({
  project: { name, path: `/p/${name}` }, date: new Date().toISOString(), roots: [], vulnerabilities: [], outdated: [], warnings: [], ...extra,
})

test('the "All" checkbox has three states and only clears a full selection', () => {
  const names = ['a', 'b']
  assert.equal(triState(names, new Set()), 'none')
  assert.equal(triState(names, new Set(['a'])), 'some')
  assert.equal(triState(names, new Set(['a', 'b'])), 'all')
  assert.equal(triState([], new Set()), 'none')
  assert.deepEqual([...toggleAll(names, new Set())], names)
  assert.deepEqual([...toggleAll(names, new Set(['b']))], names)
  assert.deepEqual([...toggleAll(names, new Set(names))], [])
  assert.deepEqual([...toggle(toggle(new Set(['a']), 'b'), 'a')], ['b'])
})

test('moving stays inside the list and scrolling keeps the cursor visible', () => {
  assert.equal(move(0, 5, 'up', 3), 0)
  assert.equal(move(5, 5, 'j', 3), 5)
  assert.equal(move(0, 5, 'end', 3), 5)
  assert.equal(move(0, 5, 'x', 3), null)
  assert.equal(move(0, 5, 'constructor', 3), null)
  const lines = Array.from({ length: 10 }, (_, i) => [`row${i}`])
  for (const height of [1, 2, 3, 5, 9, 10, 20]) {
    let offset = 0
    for (const at of [0, 1, 5, 9, 4, 0]) {
      offset = scrollTo(offset, at, lines.length, height)
      const shown = plain(scrolled(lines, offset, height))
      assert.ok(shown.includes(`row${at}`), `row ${at} in ${height} rows`)
      assert.ok(shown.length <= height)
    }
  }
  assert.deepEqual(plain(scrolled(lines, 2, 4)), ['row2', 'row3', 'row4', '   ↑ 2 more   ↓ 5 more'])
})

test('text is measured in cells and cannot control the terminal', () => {
  assert.equal(clean('a\x1b[2J\x1b]0;title\x07b\r\nc\u202ed'), 'ab cd')
  assert.equal(width('日本'), 4)
  assert.equal(cut('日本語', 5), '日本…')
  assert.equal(cut('日本語', 4), '日…')
  assert.equal(pad('👩‍💻', 4), '👩‍💻  ')
  assert.equal(cut('abc', 0), '')
  for (let max = 0; max < 12; max++) assert.ok(lineWidth(fit(['ab', ['日本', 'red'], 'cdef'], max)) <= max)
  assert.deepEqual(wrap('one two /long/path', 7), ['one two', '/long/p', 'ath'])
  assert.deepEqual(wrap('日', 1), [])
})

test('the footer is always in the last rows', () => {
  const hints = [{ key: 'Space', label: 'select' }, { key: 'Enter', label: 'go' }, { key: 'q', label: 'quit' }]
  assert.deepEqual(plain(footer(hints, 80, 2)), [' Space select   Enter go   q quit'])
  assert.deepEqual(plain(footer(hints, 25, 1)), [' Space select   Enter go'])
  const view = { title: 'T', status: '1 of 2 selected', notice: { text: 'x '.repeat(500), error: true }, hints, body: () => ({ lines: Array(99).fill(['body']) }) }
  for (const rows of [1, 2, 3, 5, 9, 24]) {
    for (const columns of [1, 5, 13, 40, 200]) {
      const { lines } = frame(view, { columns, rows })
      assert.equal(lines.length, rows)
      assert.ok(lines.every((line) => lineWidth(line) <= columns))
      if (columns >= 13) assert.match(plain(lines).slice(-2).join('\n'), /Space/)
    }
  }
})

test('the text field edits whole characters', () => {
  let input = field('ab👩‍💻')
  input = edit(input, key('backspace'))
  input = edit(input, key('left'))
  input = edit(input, key('я'))
  assert.deepEqual(input, { text: 'aяb', at: 2 })
  assert.equal(edit(field('~/one/two'), key('w', { ctrl: true })).text, '~/one/')
  assert.equal(edit(field(), key('paste', { text: '/my\\ app\n' })).text, '/my app')
  assert.equal(pastedPath(`'/my app'`), '/my app')
  assert.deepEqual(fieldView({ text: '0123456789', at: 10 }, 5), { text: '6789', cursor: 4 })
})

test('terminal input becomes keys, in either keyboard layout', async () => {
  const input = new PassThrough()
  const keys: Key[] = []
  readKeys(input as unknown as NodeJS.ReadStream, (k) => keys.push(k))
  input.write('\x1b[200~q\r\x1b[201~')
  input.write('Ф \r\x1b[B\x03\x1b')
  await new Promise((r) => setTimeout(r, 150))
  assert.deepEqual(keys.map((k) => k.name === 'paste' ? k.text : k.ctrl ? `ctrl+${k.name}` : shortcut(k)), ['q\r', 'a', 'space', 'enter', 'down', 'ctrl+c', 'escape'])
})

test('a saved audit that cannot be trusted is never shown as clean', async () => {
  const save = async (name: string, json: string) => {
    await mkdir(join(home, 'reports', name), { recursive: true })
    for (const [ext, text] of [['md', ''], ['json', json]]) await writeFile(join(home, 'reports', name, `2026-01-01-audit.${ext}`), text!)
    return (await lastAudit({ name, path: `/p/${name}` })).state
  }
  assert.equal((await lastAudit({ name: 'never', path: '/p/never' })).state, 'none')
  assert.equal(await save('clean', JSON.stringify(audited('clean'))), 'clean')
  assert.equal(await save('partial', JSON.stringify(audited('partial', { warnings: ['x'] }))), 'incomplete')
  assert.equal(await save('cut', '{"trunc'), 'unreadable')
  assert.equal(await save('shape', '{"project":{"path":"/p/shape"},"date":"2026-01-01"}'), 'unreadable')
  await writeFile(join(home, 'reports', 'clean', '2026-01-02-failed.json'), '{"project":{"name":"clean","path":"/p/clean"},"date":"2026-01-02","error":"offline"}')
  assert.equal((await lastAudit({ name: 'clean', path: '/p/clean' })).state, 'failed')
  assert.equal(await save('moved', JSON.stringify(audited('other'))), 'none')
})

/** The whole interface on a fake terminal. */
async function start(host: Partial<Host> = {}, first = 'not audited yet') {
  await writeFile(join(home, 'projects.json'), JSON.stringify(['a', 'b', 'c'].map((name) => ({ name, path: `/p/${name}` }))))
  const calls = { quit: 0, printed: [] as string[], opened: [] as string[] }
  const size = { columns: 100, rows: 24 }
  const app = new App({
    size: () => size, draw() {}, availableUpdate: async () => null, selfUpdate() { throw new Error('not expected') }, quit(_code, lines) { calls.quit++; calls.printed = lines },
    runAudit: async () => { throw new Error('not expected') }, updatePage: async () => '', fixProjects: async () => { throw new Error('not expected') }, openFile: async (path) => { calls.opened.push(path); return true }, ...host,
  })
  const screen = () => plain(app.frame().lines).join('\n')
  const until = async (text: string) => {
    for (let i = 0; !screen().includes(text); i++) {
      assert.ok(i < 200, `no "${text}" in:\n${screen()}`)
      await new Promise((r) => setTimeout(r, 5))
    }
  }
  await until(first)
  return { app, size, calls, screen, until, press: (...names: string[]) => names.forEach((n) => app.press(key(n))) }
}

test('choose projects, audit, see failures, go back with the selection kept', async () => {
  let finish = () => {}
  const t = await start({
    runAudit: async (projects, onProgress) => {
      const runs = projects.map((project, i) => i === 0 ? { project, ok: false as const, error: 'no\nlockfile' }
        : { project, ok: true as const, result: audited(project.name, { warnings: ['x: not checked'] }), report: '' })
      onProgress!(runs[0]!)
      await new Promise<void>((resolve) => { finish = resolve })
      onProgress!(runs[1]!)
      return { date: '', projects: runs, page: '/reports/page.html' }
    },
  })
  assert.match(t.screen(), /\[x\] All \(3\)/)
  assert.match(t.screen(), /3 of 3 selected/)
  t.press('a', 'enter')
  assert.match(t.screen(), /Nothing is selected/)
  t.press('down', 'space', 'j', 'space')
  assert.match(t.screen(), /\[-\] All \(3\)/)
  t.press('enter')
  assert.match(t.screen(), /Selected projects: a, b/)
  t.press('space', 'enter')
  assert.match(t.screen(), /Nothing is ticked/)
  t.press('space', 'enter')
  assert.match(t.screen(), /1 of 2 finished/)
  assert.match(t.screen(), /✗ a +FAILED +no lockfile/)
  assert.match(t.screen(), /b +checking/)
  t.press('q', 'n')
  assert.equal(t.calls.quit, 0)
  finish()
  await t.until('Finished: 1 failed, 1 incomplete (0s)')
  assert.match(t.screen(), /\? b +INCOMPLETE/)
  await t.until('open in the browser')
  t.press('enter') // still held down from starting the audit
  t.press('o', 'escape')
  assert.deepEqual(t.calls.opened, ['/reports/page.html', '/reports/page.html'])
  await t.until('✗ audit failed')
  assert.match(t.screen(), /2 of 3 selected/)
  t.press('q')
  assert.equal(t.calls.quit, 1)
})

test('stopping an audit aborts it and opens nothing', async () => {
  let signal: AbortSignal | undefined
  const t = await start({
    runAudit: (_projects, _onProgress, _audit, given) => new Promise((_, reject) => {
      signal = given
      given!.addEventListener('abort', () => reject(given!.reason))
    }),
  })
  t.press('enter', 'enter', 'escape', 'y')
  await t.until('Audit stopped. Reports saved for 0 of 3')
  assert.ok(signal!.aborted)
  assert.deepEqual(t.calls.opened, [])
})

const [auditAction, updateAction] = ACTIONS
const vulnerable = (fix: string | null): Vulnerability =>
  ({ root: '.', name: 'x', version: '1.0.0', severity: 'high', advisories: [], fix, fixIsBreaking: false, usedBy: [] })
const okRun = (name: string, extra: Partial<AuditResult>): ProjectRun => ({ project: { name, path: `/p/${name}` }, ok: true, result: audited(name, extra), report: '' })
const url = (n: number) => `https://github.com/acme/shop/pull/${n}`
const report = (extra: Partial<FixReport> = {}): FixReport => ({
  fixed: [{ root: '.', name: 'x', from: '1.0.0', to: ['1.0.1'], severity: 'high', advisories: [], direct: true, dev: false }],
  package: null, upgrade: null, remaining: [], alsoChanged: [], checks: [], summary: { codeChanges: [], reviewerNotes: [], notDone: [] }, draftReasons: [], reviewFirst: [], warnings: [], ...extra,
})
const project = { name: 'a', path: '/p/a' }

test('updating is locked until the audit is ticked, and unticking the audit locks it again', () => {
  assert.deepEqual([...toggleAction(new Set(), updateAction!)], [])
  const both = toggleAction(toggleAction(new Set(), auditAction!), updateAction!)
  assert.deepEqual([...both], ['audit', 'update'])
  assert.deepEqual([...toggleAction(both, updateAction!)], ['audit'])
  assert.deepEqual([...toggleAction(both, auditAction!)], [])
})

test('the action screen shows the lock in words and keeps the ticks', async () => {
  const t = await start()
  t.press('enter')
  assert.match(t.screen(), /❯ \[x\] Audit dependencies/)
  t.press('space')
  assert.match(t.screen(), /❯ \[ \] Audit dependencies/)
  assert.match(t.screen(), /\[ \] Update vulnerable .*locked: tick the audit first/)
  t.press('down', 'space')
  assert.match(t.screen(), /✗ Locked: tick the audit first/)
  t.press('up', 'space', 'down', 'space')
  assert.match(t.screen(), /\[x\] Update vulnerable dependencies to safe versions\n/)
  t.press('escape', 'enter')
  assert.match(t.screen(), /\[x\] Audit[\s\S]*\[x\] Update/)
  t.press('space')
  assert.match(t.screen(), /\[ \] Audit[\s\S]*\[ \] Update.*locked/)
  for (const [columns, rows] of [[80, 24], [60, 15], [40, 10], [40, 6]] as const) {
    Object.assign(t.size, { columns, rows })
    for (const name of ['down', 'up']) {
      t.press(name)
      assert.match(t.screen(), /❯ \[ \]/)
      assert.match(t.screen().split('\n').slice(-2).join('\n'), /Space tick/)
    }
  }
})

test('only projects with a safe version are updated, and an incomplete audit is never fine', () => {
  const word = (run: ProjectRun) => skipReason(run, 'safe')?.word ?? null
  assert.equal(word(okRun('a', { vulnerabilities: [vulnerable(null), vulnerable('2.0.0')], warnings: ['x'] })), null)
  assert.equal(word(okRun('a', { vulnerabilities: [vulnerable(null)] })), 'NOT UPDATED: no safe version yet')
  assert.equal(word(okRun('a', { warnings: ['x'] })), 'NOT UPDATED: audit incomplete')
  assert.equal(word(okRun('a', {})), 'nothing to update')
  assert.equal(word({ project, ok: false, error: 'x' }), 'NOT UPDATED: audit failed')
})

test('outcomes say what the user has to know', () => {
  const remaining = [{ ...vulnerable(null), why: '', introduced: false }]
  const text = (outcome: Record<string, unknown>) => {
    const view = outcomeView({ project, goal: 'safe', package: null, log: '/log', ...outcome } as FixOutcome)
    return [view.mark[0], view.word, view.url, ...view.lines].join('\n')
  }
  assert.equal(text({ status: 'opened', url: url(1), draft: false, report: report() }), `✓\npull request opened\n${url(1)}\nUpdated: x 1.0.0 → 1.0.1`)
  const draft = report({ draftReasons: ['tests fail'], remaining, warnings: ['w'] })
  assert.match(text({ status: 'opened', url: url(1), draft: true, report: draft }), /^!\nDRAFT[\s\S]*Not ready: tests fail[\s\S]*Still vulnerable: 1 package[\s\S]*1 warning: not everything/)
  assert.match(text({ status: 'opened', url: url(1), draft: false, report: draft }), /^!\n.*NOT READY/)
  assert.match(text({ status: 'existing', url: url(2) }), /earlier pull request is open\nhttps:/)
  assert.match(text({ status: 'nothing', reason: 'no-vulnerabilities', message: '', remaining: [], warnings: ['w'] }), /^\?\nNOT UPDATED[\s\S]*not everything/)
  assert.match(text({ status: 'nothing', reason: 'no-improvement', message: 'too risky', remaining, warnings: [] }), /^!\nNOT UPDATED\n\ntoo risky[\s\S]*Log: \/log/)
  assert.match(text({ status: 'failed', step: 'verify', error: 'boom', worktree: '/w', branch: 'b' }), /^✗\nFAILED\n\nChecking the result: boom\n.*\/w\nLog: \/log/)
  assert.deepEqual([999, 192_000, 3_720_000].map(duration), ['0s', '3m 12s', '1h 2m'])
})

test('only files and GitHub pages can be opened', () => {
  for (const target of ['/a/b.html', 'C:\\a.html', url(1)]) assert.ok(canOpen(target), target)
  for (const target of ['http://github.com/a', 'https://github.com.evil.test/a', 'https://x@github.com/a', 'https://evil.test/', 'file:///etc/passwd', 'javascript:alert(1)', `${url(1)}?a=1&calc`]) {
    assert.ok(!canOpen(target), target)
  }
})

/** The run screen in the middle of an update: "a" has a safe version, "b" too, the audit of "c" failed. */
async function startUpdate(note = '', updatePage: Host['updatePage'] = async () => '') {
  let options: Parameters<typeof import('../src/fix/fix.ts').fixProjects>[1] = {}
  let queue: string[] = []
  let end = { resolve: () => {}, reject: (_: unknown) => {} }
  const names = ['a', 'b', 'c']
  const t = await start({
    updatePage,
    runAudit: async (projects, onProgress) => {
      const runs = projects.map((p): ProjectRun => (p.name === 'c' ? { project: p, ok: false, error: 'no lockfile' } : okRun(p.name, { vulnerabilities: [vulnerable('1.0.1')] })))
      runs.forEach((r) => onProgress!(r))
      return { date: '', projects: runs, page: '/reports/page.html' }
    },
    fixProjects: (tasks, given) => {
      queue = tasks.map((t) => t.project.name)
      options = given!
      return new Promise((resolve, reject) => { end = { resolve: () => resolve([]), reject } })
    },
  })
  t.press('enter', 'down', 'space')
  if (note) {
    t.press('n')
    t.app.press(key('paste', { text: note }))
    t.press('enter')
    assert.match(t.screen(), /❯ \[x\] Update/)
  }
  t.press('enter')
  await t.until('Updating')
  const find = (name: string) => ({ name: names.find((n) => n === name)!, path: `/p/${name}` })
  return {
    ...t, queue: () => queue, signal: () => (options as FixOptions).signal!, note: () => (options as FixOptions).note,
    step: (name: string, step: Step, detail = '', round?: number) => options!.onProgress!({ project: find(name), package: null, step, detail, ...(round ? { round } : {}) }),
    outcome: (name: string, outcome: object) => options!.onOutcome!({ project: find(name), goal: 'safe', package: null, log: null, ...outcome } as FixOutcome),
    finish: () => end.resolve(), abort: (error?: Error) => end.reject(error ?? options!.signal!.reason),
  }
}
const footerOf = (screen: string) => screen.split('\n').slice(-2).join('\n')

test('the update follows the audit, shows its progress and ends with pull requests', async () => {
  const saved: string[][] = []
  const t = await startUpdate('', async (_run, outcomes) => { saved.push([...outcomes.keys()]); return '' })
  assert.deepEqual(t.queue(), ['a', 'b'])
  t.step('a', 'agent', '$ npm update x', 2)
  assert.match(t.screen(), /Updating a \(1 of 2\)/)
  assert.match(t.screen(), /a +updating, 0s\n +Round 2: Claude Code is updating packages\n +\$ npm update x\n +· b +waiting\n +✗ c +NOT UPDATED: audit failed/)
  assert.match(footerOf(t.screen()), /Esc stop.*q quit/)
  t.outcome('a', { status: 'opened', url: url(1), draft: false, report: report() })
  t.step('b', 'preflight')
  assert.match(footerOf(t.screen()), /p open pull request /)
  t.outcome('b', { status: 'existing', url: url(2) })
  t.finish()
  await t.until('Finished: 1 pull request opened, 1 already open, 1 not updated')
  assert.match(footerOf(t.screen()), /p open pull requests   o open report   Esc back to projects   q quit/)
  // After the audit, and again with the pull requests in it.
  assert.deepEqual(t.calls.opened, ['/reports/page.html', '/reports/page.html'])
  assert.deepEqual(saved, [['a'], ['a', 'b']])
  t.press('p')
  await t.until('GitHub is open')
  assert.deepEqual(t.calls.opened.slice(2), [url(1), url(2)])
  t.press('q')
  assert.deepEqual(t.calls.printed, [`Pull request for a: ${url(1)}`])
})

test('a report that could not be updated says so and is not opened again', async () => {
  const t = await startUpdate('', async () => { throw new Error('disk full') })
  t.outcome('a', { status: 'opened', url: url(1), draft: false, report: report() })
  t.finish()
  await t.until('HTML report not updated: disk full')
  await t.until('Finished:')
  assert.deepEqual(t.calls.opened, ['/reports/page.html'])
})

test('the note goes to one update only', async () => {
  const t = await startUpdate("'all'\nexcept MUI")
  assert.equal(t.note(), "'all' except MUI")
  assert.equal(t.app.notes.safe, '')
  t.finish()
})

test('the note can be written only for a ticked update, and is shown, cancelled and removed', async () => {
  const t = await start()
  t.press('enter', 'n')
  assert.match(t.screen(), /Tick the update first/)
  t.press('down', 'space')
  assert.match(footerOf(t.screen()), /n add note/)
  t.press('n', 'q', 'n', 'enter')
  assert.match(t.screen(), /Note for Claude Code: qn/)
  assert.match(footerOf(t.screen()), /n edit note/)
  t.press('n', 'x', 'escape')
  assert.equal(t.app.notes.safe, 'qn')
  Object.assign(t.size, { columns: 40, rows: 10 })
  assert.match(t.screen(), /Note for Claude Code: qn/)
  t.press('n', 'backspace', 'backspace', 'enter')
  assert.equal(t.app.notes.safe, '')
  assert.doesNotMatch(t.screen(), /Note for/)
  assert.equal(t.calls.quit, 0)
})

test('the project in progress stays visible until the user scrolls away', async () => {
  const t = await startUpdate()
  Object.assign(t.size, { columns: 40, rows: 10 })
  t.step('a', 'install')
  t.outcome('a', { status: 'failed', step: 'install', error: 'long '.repeat(60), worktree: null, branch: null })
  t.step('b', 'baseline', 'the detail')
  assert.match(t.screen(), /the detail/)
  t.press('home')
  assert.doesNotMatch(t.screen(), /the detail/)
  t.step('b', 'verify', 'the detail')
  assert.doesNotMatch(t.screen(), /the detail/)
  t.press('q', 'n')
  assert.match(footerOf(t.screen()), /Esc stop/)
})

test('stopping an update waits for the cleanup and keeps the results on the screen', async () => {
  const t = await startUpdate()
  t.step('a', 'agent', 'x', 1)
  t.press('escape')
  assert.match(t.screen(), /Stop updating\? The unfinished work on a is discarded. Pull requests already opened stay/)
  t.press('y')
  assert.ok(t.signal().aborted)
  assert.match(t.screen(), /Stopping… cleaning up a/)
  assert.match(footerOf(t.screen()), /q quit after the cleanup/)
  t.press('escape')
  assert.match(t.screen(), /Stopping…/)
  t.abort()
  await t.until('Stopped: 0 pull requests opened, 3 not updated')
  assert.match(t.screen(), /a +STOPPED[\s\S]*b +NOT STARTED/)
  assert.equal(t.calls.quit, 0)
})

test('a copy that could not be removed is not called discarded', async () => {
  const t = await startUpdate()
  t.outcome('a', { status: 'nothing', reason: 'no-improvement', message: 'm', remaining: [], warnings: [], leftover: '/w/a' })
  t.step('b', 'agent')
  t.press('q', 'y')
  t.abort(new Error('could not remove the unfinished copy in /w/b'))
  await t.until('Stopped:')
  assert.match(t.screen(), /Could not remove its copy in \/w\/a/)
  assert.match(t.screen(), /Stopped, but could not remove the unfinished copy in \/w\/b/)
  assert.doesNotMatch(t.screen(), /discarded/)
  assert.equal(t.calls.printed.length, 2)
})

test('quitting waits for the cleanup and prints a pull request that still opened', async () => {
  const t = await startUpdate()
  t.step('a', 'publish')
  t.press('q')
  assert.match(t.screen(), /The pull request of a may still open/)
  t.press('y')
  await new Promise((r) => setTimeout(r, 20))
  assert.equal(t.calls.quit, 0)
  assert.match(footerOf(t.screen()), /Ctrl\+C quit now, without cleanup/)
  t.outcome('a', { status: 'opened', url: url(1), draft: false, report: report() })
  t.abort()
  for (let i = 0; !t.calls.quit && i < 100; i++) await new Promise((r) => setTimeout(r, 5))
  assert.equal(t.calls.quit, 1)
  assert.deepEqual(t.calls.printed, [`Pull request for a: ${url(1)}`])
})

test('the second Ctrl+C does not wait', async () => {
  const t = await startUpdate()
  t.step('a', 'verify')
  t.app.press(key('c', { ctrl: true }))
  assert.ok(t.signal().aborted)
  assert.equal(t.calls.quit, 0)
  t.app.press(key('c', { ctrl: true }))
  assert.equal(t.calls.quit, 1)
  assert.match(t.calls.printed.join(), /may be left/)
  t.abort()
})

test('each kind of update has its own note, and they run one after the other', async () => {
  const outdated = { root: '.', name: 'y', current: '1.0.0', compatible: null, latest: '2.0.0', bump: 'major' as const, deprecated: null, dev: false, workspaces: ['.'] }
  const given: unknown[] = []
  const saved: string[][] = []
  const t = await start({
    updatePage: async (_run, outcomes) => { saved.push([...outcomes.values()].flat().map((o) => `${o.goal} ${o.project.name}`)); return '' },
    runAudit: async (projects) => ({ date: '', page: '/page.html', projects: projects.map((p) => okRun(p.name, p.name === 'a' ? { vulnerabilities: [vulnerable('1.0.1')], outdated: [outdated] } : p.name === 'b' ? { outdated: [outdated] } : {})) }),
    fixProjects: async (tasks, options) => {
      const { goal = 'safe', note, onProgress, onOutcome } = options!
      given.push([goal, note, tasks.map((t) => t.project.name)])
      for (const { project: p, package: only } of tasks) {
        onProgress!({ project: p, package: only, step: 'agent', detail: '' })
        const upgrade = { upgraded: [{ root: '.', name: 'y', from: '1.0.0', to: '1.9.0', latest: '2.0.0', bump: 'minor' as const, dev: false, workspaces: ['.'] }], behind: [{ root: '.', name: 'y', version: '1.9.0', latest: '2.0.0', why: 'w', explained: true }] }
        onOutcome!({ project: p, goal, package: only, log: null, leftover: null, status: 'opened', url: url(given.length), draft: false, report: report(goal === 'latest' ? { fixed: [], upgrade } : {}) })
      }
      return []
    },
  })
  t.press('enter', 'down', 'space', 'n', 'x', 'enter', 'down', 'down', 'down', 'space')
  assert.match(t.screen(), /Note for Claude Code: x[^]*\[x\] Upgrade dependencies to the latest versions/)
  t.press('n')
  assert.match(t.screen(), /Note for the upgrade[^]*only React/)
  t.press('y', 'enter', 'home', 'n')
  assert.match(t.screen(), /Each update has its own note/)
  Object.assign(t.size, { rows: 60 })
  t.press('enter')
  await t.until('Finished: 3 pull requests opened, 3 with nothing to update')
  assert.deepEqual(given, [['safe', 'x', ['a']], ['latest', 'y', ['a', 'b']]])
  assert.match(t.screen(), /Vulnerable dependencies\n[^]*Updated: x 1\.0\.0 → 1\.0\.1[^]*Latest versions\n[^]*Updated: y 1\.0\.0 → 1\.9\.0\n +Not at the latest version: 1 package/)
  assert.deepEqual(saved.at(-1), ['safe a', 'latest a', 'latest b'])
  assert.deepEqual(t.app.notes, { safe: '', latest: '' })
})

test('settings belong to one kind of update: separate pull requests, and nothing that may break', async () => {
  const outdated = (name: string, latest: string) => ({ root: '.', name, current: '1.0.0', compatible: null, latest, bump: 'minor' as const, deprecated: null, dev: false, workspaces: ['.'] })
  let given: unknown[] = []
  const t = await start({
    runAudit: async (projects) => ({ date: '', page: null, projects: projects.map((p) => okRun(p.name, { outdated: p.name === 'a' ? [outdated('x', '1.1.0'), outdated('y', '1.2.0'), outdated('z', '2.0.0')] : [outdated('z', '2.0.0')] })) }),
    fixProjects: async (tasks, options) => {
      given = [options!.goal, options!.skipBreaking, ...tasks.map((task) => `${task.project.name}/${task.package}`)]
      const base = { project: tasks[0]!.project, goal: 'latest' as const, log: null, leftover: null }
      options!.onProgress!({ project: base.project, package: 'x', step: 'agent', detail: '' })
      options!.onOutcome!({ ...base, package: 'x', status: 'opened', url: url(1), draft: false, report: report() })
      options!.onOutcome!({ ...base, package: 'y', status: 'included', url: url(1), by: 'x' })
      return []
    },
  })
  t.press('enter')
  assert.doesNotMatch(t.screen(), /Separate pull request/)
  t.press('down', 'down', 'space')
  assert.match(t.screen(), /\[ \] Separate pull request for each package[^]*\[ \] Skip versions that may break/)
  t.press('down', 'space', 'down', 'space')
  assert.match(t.screen(), /\[x\] Separate[^]*❯ \[x\] Skip/)
  assert.deepEqual(t.app.settings.safe, { separate: false, skipBreaking: false })
  Object.assign(t.size, { rows: 60 })
  t.press('enter')
  await t.until('Finished: 1 pull request opened, 1 included in another, 3 not updated')
  assert.deepEqual(given, ['latest', true, 'a/x', 'a/y'])
  assert.match(t.screen(), /✓ a › x +pull request opened, 0s[^]*✓ a › y +included in the pull request of x\n[^]*! a +NOT UPDATED: may break\n +Skipped, may break: z\.[^]*! b +NOT UPDATED: may break/)
})

test('a new version is offered at the start; "not now" leaves a key for it', async () => {
  const updates: string[] = []
  const t = await start({ availableUpdate: async () => '9.9.9', selfUpdate: (version) => { updates.push(version) } }, 'Update now?')
  t.press('enter', 'space')
  assert.match(t.screen(), /Dependa Warden 9\.9\.9 is available/)
  t.press('n')
  await t.until('not audited yet')
  assert.match(t.screen(), /3 of 3 selected/)
  assert.match(t.screen(), /u update to 9\.9\.9/)
  t.press('u')
  assert.deepEqual(updates, [])
  t.press('y', 'y')
  assert.deepEqual(updates, ['9.9.9'])
})

test('a new version found late does not interrupt', async () => {
  let found = (_: string) => {}
  const t = await start({ availableUpdate: () => new Promise((resolve) => { found = resolve }) })
  t.press('down')
  found('9.9.9')
  await t.until('Press u to update')
  assert.match(t.screen(), /not audited yet/)
})

import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { after, test } from 'node:test'
import type { AuditResult } from '../src/audit.ts'
import type { Host } from '../src/tui/app.ts'
import type { Key } from '../src/tui/keys.ts'

const home = await mkdtemp(join(tmpdir(), 'upgrader-'))
process.env.UPGRADER_HOME = home
after(() => rm(home, { recursive: true }))
// Loaded only now, because the store reads UPGRADER_HOME on import.
const { App } = await import('../src/tui/app.ts')
const { edit, field, fieldView, pastedPath } = await import('../src/tui/field.ts')
const { readKeys, shortcut } = await import('../src/tui/keys.ts')
const { footer, frame } = await import('../src/tui/layout.ts')
const { move, scrolled, scrollTo, toggle, toggleAll, triState } = await import('../src/tui/list.ts')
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
async function start(host: Partial<Host> = {}) {
  await writeFile(join(home, 'projects.json'), JSON.stringify(['a', 'b', 'c'].map((name) => ({ name, path: `/p/${name}` }))))
  const calls = { quit: 0, opened: [] as string[] }
  const app = new App({
    size: () => ({ columns: 100, rows: 24 }), draw() {}, quit() { calls.quit++ },
    runAudit: async () => { throw new Error('not expected') }, openFile: async (path) => { calls.opened.push(path); return true }, ...host,
  })
  const screen = () => plain(app.frame().lines).join('\n')
  const until = async (text: string) => {
    for (let i = 0; !screen().includes(text); i++) {
      assert.ok(i < 200, `no "${text}" in:\n${screen()}`)
      await new Promise((r) => setTimeout(r, 5))
    }
  }
  await until('not audited yet')
  return { calls, screen, until, press: (...names: string[]) => names.forEach((n) => app.press(key(n))) }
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
  t.press('enter')
  assert.match(t.screen(), /Nothing is selected/)
  t.press('down', 'space', 'j', 'space')
  assert.match(t.screen(), /\[-\] All \(3\)/)
  t.press('enter')
  assert.match(t.screen(), /Selected projects: a, b/)
  t.press('enter')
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
  t.press('a', 'enter', 'enter', 'escape', 'y')
  await t.until('Audit stopped. Reports saved for 0 of 3')
  assert.ok(signal!.aborted)
  assert.deepEqual(t.calls.opened, [])
})

import { projectStatus, type Status } from '../report.ts'
import type { AuditRun, ProjectRun } from '../run.ts'
import { short } from '../store.ts'
import type { App, Screen } from './app.ts'
import { shortcut } from './keys.ts'
import { move, scrolled, scrollTo } from './list.ts'
import { details, MARKS } from './status.ts'
import { pad, width, wrap, type Line } from './text.ts'

const SPINNER = '⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏'
const TICK = 100
const ORDER: Status[] = ['failed', 'incomplete', 'vulnerable', 'outdated', 'clean']

/** Runs the audit at once and shows its progress, then its results. */
export function runScreen(app: App): Screen {
  const projects = app.chosen()
  const finished = new Map<string, ProjectRun>()
  const abort = new AbortController()
  const started = Date.now()
  let result: AuditRun | null = null
  let crash = ''
  let opened = ''
  let unopened = false
  let asking: 'leave' | 'quit' | null = null
  let offset = 0
  let last = 0
  let page = 1
  const timer = setInterval(() => app.changed(), TICK)
  let seconds = 0
  const running = () => !result && !crash

  async function run() {
    try {
      result = await app.host.runAudit(projects, (done) => {
        finished.set(done.project.name, done)
        if (done.ok) app.failed.delete(done.project.name)
        else app.failed.add(done.project.name)
        app.changed()
      }, undefined, abort.signal)
      if (abort.signal.aborted) return // stopped while the page was being written
    } catch (error) {
      if (abort.signal.aborted) return
      crash = (error as Error).message
    }
    clearInterval(timer)
    seconds = Math.round((Date.now() - started) / 1000)
    asking = null
    app.changed()
    if (result?.page) await openPage(result.page)
  }

  async function openPage(path: string) {
    opened = 'Opening it in the browser…'
    unopened = false
    app.changed()
    unopened = !(await app.host.openFile(path))
    opened = unopened ? 'Could not open the browser. Open the file yourself.' : 'It is open in the browser.'
    app.changed()
  }

  function stop() {
    abort.abort()
    clearInterval(timer)
    app.home()
    const saved = [...finished.values()].filter((r) => r.ok).length
    app.notify('current', `Audit stopped. Reports saved for ${saved} of ${projects.length} project(s), no common HTML report.`)
  }

  /** What happened, then the report and the browser. With `brief`, one row each and only what must be known. */
  function summary(columns: number, brief: boolean): Line[] {
    const rows = (text: string, style?: 'bold' | 'red') =>
      (brief ? [text] : wrap(text, columns - 3)).map((row): Line => ['  ', style ? [row, style] : row])
    if (crash) return rows(`✗ The audit stopped with an error: ${crash}`, 'red')
    if (!result) return rows(`Auditing: ${finished.size} of ${projects.length} finished, ${Math.floor((Date.now() - started) / 1000)}s`, 'bold')
    const statuses = result.projects.map(projectStatus)
    const counts = ORDER.map((s) => [s, statuses.filter((x) => x === s).length] as const).filter(([, n]) => n)
    return [
      ...rows(`Finished: ${counts.map(([s, n]) => `${n} ${s}`).join(', ')} (${seconds}s)`, 'bold'),
      ...(!result.page ? rows(`✗ HTML report not written: ${result.pageError}`, 'red') : brief ? [] : rows(`HTML report: ${short(result.page)}`)),
      ...(opened && (!brief || unopened) ? rows(opened) : []),
    ]
  }

  function rows(columns: number): Line[] {
    const longest = Math.max(...projects.map((p) => width(p.name)))
    const name = Math.min(longest, Math.max(4, columns - 18))
    const left = columns - name - 18
    // One layout for all rows, so that the columns stay aligned.
    const wide = [...finished.values()].every((done) => width(details(done)) <= left)
    const spin = SPINNER[Math.floor((Date.now() - started) / TICK) % SPINNER.length]!
    return projects.flatMap((project): Line[] => {
      const done = finished.get(project.name)
      if (!done) {
        return [running() ? ['  ', [spin, 'cyan'], ' ', pad(project.name, name), '  ', ['checking…', 'dim']]
          : ['  ', ['✗', 'red'], ' ', pad(project.name, name), '  ', ['NOT CHECKED', 'red']]]
      }
      const status = projectStatus(done)
      const [symbol, style] = MARKS[status]
      const word = status === 'failed' || status === 'incomplete' ? status.toUpperCase() : status
      const head: Line = ['  ', [symbol, style], ' ', [pad(project.name, name), 'bold'], '  ', [word.padEnd(10), style]]
      const text = details(done)
      if (wide) return [[...head, '  ', text]]
      return [head, ...wrap(text, columns - 6).map((row): Line => ['    ', row])]
    })
  }

  const screen: Screen = {
    title: 'Audit',
    question: () => (asking === 'leave' ? 'Stop the audit and go back? Finished projects stay saved.'
      : asking === 'quit' ? 'Stop the audit and quit? Finished projects stay saved.' : null),
    hints() {
      const scroll = last > 0 ? [{ key: '↑↓', label: 'scroll' }] : []
      if (asking) return [{ key: 'y', label: asking === 'quit' ? 'stop and quit' : 'stop' }, { key: 'n/Esc', label: 'continue' }]
      if (running()) return [{ key: 'Esc', label: 'stop' }, { key: 'q', label: 'quit' }, ...scroll]
      return [
        ...(result?.page ? [{ key: 'o', label: 'open report' }] : []), { key: 'Esc', label: 'back to projects' }, { key: 'q', label: 'quit' }, ...scroll,
      ]
    },
    body(columns, height) {
      const list = rows(columns)
      const roomy = height >= 10
      let top = summary(columns, false)
      if (height - top.length < 4) top = summary(columns, true).slice(0, Math.max(0, height - 1))
      if (roomy) top = [[], ...top, []]
      page = Math.max(0, height - top.length)
      last = scrollTo(0, list.length - 1, list.length, page)
      offset = Math.min(offset, last)
      return { lines: [...top, ...scrolled(list, offset, page)] }
    },
    press(key) {
      const name = shortcut(key)
      if (asking) {
        if (name === 'y') return asking === 'quit' ? app.host.quit() : stop()
        if (name === 'n' || name === 'escape') asking = null
        return
      }
      if (name === 'q') {
        if (!running()) return app.host.quit()
        asking = 'quit'
      } else if (name === 'escape') {
        if (!running()) return app.home()
        asking = 'leave'
      } else if (name === 'o' && result?.page) void openPage(result.page)
      else offset = move(offset, last, name, page) ?? offset
    },
  }
  void run()
  return screen
}

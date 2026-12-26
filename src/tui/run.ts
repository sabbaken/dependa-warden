import { projectStatus, type Status } from '../report.ts'
import type { AuditRun, ProjectRun } from '../run.ts'
import { short } from '../store.ts'
import { goalsOf } from './actions.ts'
import type { App, Screen } from './app.ts'
import { shortcut } from './keys.ts'
import { move, scrolled, scrollTo } from './list.ts'
import { duration } from './outcome.ts'
import { details, MARKS } from './status.ts'
import { pad, width, wrap, type Line } from './text.ts'
import { startUpdates, type Updates } from './update.ts'

const SPINNER = '⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏'
const TICK = 100
const ORDER: Status[] = ['failed', 'incomplete', 'vulnerable', 'outdated', 'clean']

/** Runs the ticked actions at once and shows their progress, then the results. */
export function runScreen(app: App): Screen {
  const projects = app.chosen()
  const finished = new Map<string, ProjectRun>()
  const goals = goalsOf(app.ticked)
  const updating = goals.length > 0
  const abort = new AbortController()
  const started = Date.now()
  let result: AuditRun | null = null
  let updates: Updates | null = null
  let crash = ''
  let opened = ''
  let unopened = false
  /** Why the page does not show the last pull requests. */
  let stale = ''
  let saving = Promise.resolve()
  let asking: 'leave' | 'quit' | null = null
  let offset = 0
  let last = 0
  let page = 1
  /** Keeps the project in progress on the screen until the user scrolls away from it. */
  let follow = true
  const timer = setInterval(() => app.changed(), TICK).unref()
  let took: number | null = null
  const running = () => took === null
  const time = () => duration(took ?? Date.now() - started)
  const spinner = () => SPINNER[Math.floor((Date.now() - started) / TICK) % SPINNER.length]!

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
    if (result?.page) void openPage(result.page)
    if (result && updating) {
      const audit = result
      // After each project, so that the report is right even if the rest is stopped. One write at a time.
      updates = startUpdates(app, audit.projects, goals, abort.signal, app.notes, app.settings, (outcomes) => {
        if (audit.page) saving = saving.then(() => app.host.updatePage(audit, outcomes)).then(() => { stale = '' }, (error: Error) => { stale = error.message })
      })
      app.notes = { safe: '', latest: '' }
      app.changed()
      await updates.done
      await saving
      if (follow) offset = 0
    }
    clearInterval(timer)
    took = Date.now() - started
    asking = null
    app.changed()
    // The tab opened after the audit does not reload by itself.
    if (result?.page && !stale && updates?.urls().length && !abort.signal.aborted) void openPage(result.page)
  }

  async function openPage(path: string) {
    opened = 'Opening it in the browser…'
    unopened = false
    app.changed()
    unopened = !(await app.host.openFile(path))
    opened = unopened ? 'Could not open the browser. Open the file yourself.' : 'It is open in the browser.'
    app.changed()
  }

  async function openPullRequests(urls: string[]) {
    app.notify(screen, 'Opening GitHub in the browser…')
    let ok = true
    for (const url of urls) ok = (await app.host.openFile(url)) && ok
    app.notify(screen, ok ? 'GitHub is open in the browser.' : 'Could not open the browser. Open the address on the screen yourself.', !ok)
  }

  function stop() {
    abort.abort()
    asking = null
    if (updates) return // the results stay on the screen
    clearInterval(timer)
    app.home()
    const saved = [...finished.values()].filter((r) => r.ok).length
    app.notify('current', `Audit stopped. Reports saved for ${saved} of ${projects.length} project(s), no common HTML report.${updating ? ' Nothing was updated.' : ''}`)
  }

  /** What happened, then the report and the browser. With `brief`, one row each and only what must be known. */
  function summary(columns: number, brief: boolean): Line[] {
    const rows = (text: string, style?: 'bold' | 'red') =>
      (brief ? [text] : wrap(text, columns - 3)).map((row): Line => ['  ', style ? [row, style] : row])
    if (crash) return rows(`✗ The audit stopped with an error: ${crash}`, 'red')
    if (!result) return rows(`Auditing: ${finished.size} of ${projects.length} finished, ${time()}`, 'bold')
    const statuses = result.projects.map(projectStatus)
    const counts = ORDER.map((s) => [s, statuses.filter((x) => x === s).length] as const).filter(([, n]) => n)
    return [
      ...rows(updates ? `${updates.summary()}${running() ? `, ${time()}` : ` (${time()})`}` : `Finished: ${counts.map(([s, n]) => `${n} ${s}`).join(', ')} (${time()})`, 'bold'),
      ...(!result.page ? rows(`✗ HTML report not written: ${result.pageError}`, 'red') : brief ? [] : rows(`HTML report: ${short(result.page)}`)),
      ...(stale ? rows(`✗ HTML report not updated: ${stale}`, 'red') : []),
      ...(opened && (!brief || unopened) ? rows(opened) : []),
    ]
  }

  function auditRows(columns: number): Line[] {
    const longest = Math.max(...projects.map((p) => width(p.name)))
    const name = Math.min(longest, Math.max(4, columns - 18))
    const left = columns - name - 18
    // One layout for all rows, so that the columns stay aligned.
    const wide = [...finished.values()].every((done) => width(details(done)) <= left)
    return projects.flatMap((project): Line[] => {
      const done = finished.get(project.name)
      if (!done) {
        return [running() ? ['  ', [spinner(), 'cyan'], ' ', pad(project.name, name), '  ', ['checking…', 'dim']]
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

  function question(): string | null {
    if (!asking) return null
    if (!updates) return `Stop the audit and ${asking === 'quit' ? 'quit' : 'go back'}? Finished projects stay saved.`
    const now = updates.current()
    const loss = !now ? '' : now.publishing ? ` The pull request of ${now.name} may still open.` : ` The unfinished work on ${now.name} is discarded.`
    return `Stop updating${asking === 'quit' ? ' and quit' : ''}?${loss} Pull requests already opened stay.`
  }

  const screen: Screen = {
    title: updating ? 'Audit and update' : 'Audit',
    question,
    stop() {
      abort.abort()
      asking = null
      return updates && running() ? done : undefined
    },
    hints() {
      const scroll = last > 0 ? [{ key: '↑↓', label: 'scroll' }] : []
      if (asking) return [{ key: 'y', label: asking === 'quit' ? 'stop and quit' : 'stop' }, { key: 'n/Esc', label: 'continue' }]
      if (running() && abort.signal.aborted) {
        return [app.leaving ? { key: 'Ctrl+C', label: 'quit now, without cleanup' } : { key: 'q', label: 'quit after the cleanup' }, ...scroll]
      }
      const urls = updates?.urls().length ?? 0
      const open = [
        ...(urls ? [{ key: 'p', label: `open pull request${urls > 1 ? 's' : ''}` }] : []), ...(result?.page ? [{ key: 'o', label: 'open report' }] : []),
      ]
      if (running()) return [{ key: 'Esc', label: 'stop' }, { key: 'q', label: 'quit' }, ...scroll, ...open]
      return [
        ...open, { key: 'Esc', label: 'back to projects' }, { key: 'q', label: 'quit' }, ...scroll,
      ]
    },
    body(columns, height) {
      const update = updates?.rows(columns, spinner())
      const list = update ? [...update.lines, [], ['  ', ['Audit results', 'bold']] as Line, ...auditRows(columns)] : auditRows(columns)
      const roomy = height >= 10
      let top = summary(columns, false)
      // An update says more about a project, so it needs the room more than the path of the report does.
      if (height - top.length < (updates ? 10 : 4)) top = summary(columns, true).slice(0, Math.max(0, height - 1))
      if (roomy) top = [[], ...top, []]
      page = Math.max(0, height - top.length)
      last = scrollTo(0, list.length - 1, list.length, page)
      offset = Math.min(offset, last)
      if (update?.focus) {
        const [first, end] = update.focus
        const shown = scrollTo(scrollTo(offset, end, list.length, page), first, list.length, page)
        follow ||= shown === offset
        if (follow) offset = shown
      }
      return { lines: [...top, ...scrolled(list, offset, page)] }
    },
    press(key) {
      const name = shortcut(key)
      if (asking) {
        if (name === 'y') return asking === 'quit' ? void app.leave() : stop()
        if (name === 'n' || name === 'escape') asking = null
        return
      }
      const to = move(offset, last, name, page)
      if (to !== null) {
        if (to !== offset) follow = false
        offset = to
      } else if (name === 'q') {
        if (!running() || abort.signal.aborted) return void app.leave()
        asking = 'quit'
      } else if (name === 'escape') {
        if (!running()) return app.home()
        if (!abort.signal.aborted) asking = 'leave'
      } else if (name === 'o' && result?.page) void openPage(result.page)
      else if (name === 'p' && updates?.urls().length) void openPullRequests(updates.urls())
    },
  }
  const done = run()
  return screen
}

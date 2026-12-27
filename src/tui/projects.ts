import { loadProjects, short } from '../store.ts'
import { actionsScreen } from './actions.ts'
import { addScreen } from './add.ts'
import type { App, Screen } from './app.ts'
import { shortcut } from './keys.ts'
import type { Hint } from './layout.ts'
import { move, scrolled, scrollTo, toggle, toggleAll, triState } from './list.ts'
import { removeScreen } from './remove.ts'
import { ago, lastAudit, MARKS, type LastAudit } from './status.ts'
import { pad, width, wrap, type Line, type Style } from './text.ts'

const BOX = { none: '[ ]', some: '[-]', all: '[x]' }
const QUIT: Hint = { key: 'q', label: 'quit' }
const ADD: Hint = { key: 'n', label: 'add project' }

/** Widths of the name, path, last audit and date columns; a column of 0 is left out. */
export function columnWidths(space: number, names: number, paths: number, audit: number, dates: number) {
  const date = dates && names + audit + dates + 4 <= space ? dates : 0
  const rest = date ? space - date - 2 : space
  // A status cut in half could mislead, so the name gives way first.
  const name = Math.min(names, Math.max(4, rest - audit - 2))
  const path = Math.min(paths, rest - name - audit - 4)
  return { name, path: path >= 10 ? path : 0, audit, date }
}

export function projectsScreen(app: App): Screen & { load(focus?: string): Promise<void> } {
  let state: 'loading' | 'ready' | { error: string } = 'loading'
  let audits = new Map<string, LastAudit>()
  /** All projects are selected at the start; later loads keep what the user chose. */
  let first = true
  /** 0 is the "All" row. */
  let cursor = 0
  let offset = 0
  let page = 1

  async function load(focus?: string) {
    let selectAll = false
    try {
      app.projects = await loadProjects()
      state = 'ready'
      selectAll = first
      first = false
    } catch (error) {
      state = { error: (error as Error).message }
      app.projects = []
    }
    const names = app.projects.map((p) => p.name)
    app.selected = new Set(names.filter((n) => selectAll || app.selected.has(n) || n === focus))
    if (focus) cursor = names.indexOf(focus) + 1
    cursor = Math.min(cursor, names.length)
    app.changed()
    audits = new Map(await Promise.all(app.projects.map(async (p): Promise<[string, LastAudit]> => {
      const last = await lastAudit(p)
      return [p.name, app.failed.has(p.name) && last.state !== 'failed' ? { state: 'failed', text: 'audit failed' } : last]
    })))
    app.changed()
  }

  function table(columns: number, rows: number): Line[] {
    const names = app.projects.map((p) => p.name)
    const cells = app.projects.map((project) => {
      const audit = audits.get(project.name)
      if (!audit) return { project, style: 'dim' as const, status: '…', date: '' }
      const [symbol, style] = MARKS[audit.state]
      return { project, style, status: `${symbol} ${audit.text}`, date: audit.date ? ago(audit.date) : '' }
    })
    const all = `All (${names.length})`
    const longest = (texts: string[]) => Math.max(...texts.map(width))
    const size = columnWidths(columns - 8, longest([...names, all]), longest(app.projects.map((p) => short(p.path))),
      longest([...cells.map((c) => c.status), 'Last audit']), cells.some((c) => c.date) ? longest([...cells.map((c) => c.date), 'When']) : 0)
    const line = (index: number, box: string, name: string, path: string, status: string, style: Style, date: string): Line => [
      ' ', index === cursor ? ['❯', ['cyan', 'bold']] : ' ', ' ', index === cursor ? [box, ['cyan', 'bold']] : box, ' ',
      index === cursor || index === 0 ? [pad(name, size.name), 'bold'] : pad(name, size.name),
      ...(size.path ? ['  ', [pad(path, size.path), 'dim'] as const] : []), '  ', [pad(status, size.audit), style],
      ...(size.date ? ['  ', [pad(date, size.date), 'dim'] as const] : []),
    ]
    const header = line(0, BOX[triState(names, app.selected)], all, 'Folder', 'Last audit', 'dim', 'When')
    const items = cells.map(({ project, style, status, date }, i) =>
      line(i + 1, app.selected.has(project.name) ? BOX.all : BOX.none, project.name, short(project.path), status, style, date))
    if (rows < 2) return [[header, ...items][cursor]!]
    page = rows - 1
    offset = scrollTo(offset, cursor - 1, items.length, page)
    return [header, ...scrolled(items, offset, page)]
  }

  return {
    title: 'Projects',
    load,
    hints() {
      const update: Hint[] = app.newVersion ? [{ key: 'u', label: `update to ${app.newVersion}` }] : []
      if (state === 'loading') return [QUIT, ...update]
      if (state !== 'ready') return [{ key: 'r', label: 'read again' }, QUIT, ...update]
      if (!app.projects.length) return [ADD, QUIT, ...update]
      return [
        { key: 'Space', label: 'select' }, { key: 'Enter', label: 'choose action' }, { key: 'a', label: 'all/none' }, QUIT, ...update,
        ADD, { key: 'd', label: 'remove selected' }, { key: '↑↓', label: 'move' }, { key: 'PgUp PgDn Home End', label: 'jump' },
      ]
    },
    body(columns, rows) {
      const text = (...parts: string[]) => ({ lines: parts.flatMap((p) => (p ? wrap(p, columns - 4) : [''])).map((row): Line => ['  ', row]) })
      if (state === 'loading') return text('Loading projects…')
      if (state !== 'ready') return text(`✗ ${state.error}`, '', 'Nothing was changed. Fix the file, then press r.')
      if (!app.projects.length) {
        return text('No projects yet.', '', 'Press n to add the folder of a Node.js project. dependa-warden only reads it: an audit never changes your files.')
      }
      return { lines: table(columns, rows) }
    },
    press(key) {
      const name = shortcut(key)
      if (name === 'q') return void app.leave()
      if (name === 'u') return app.offerUpdate()
      if (state === 'loading') return
      if (state !== 'ready') {
        if (name === 'r') void load()
        return
      }
      if (name === 'n') return app.show(addScreen(app))
      const names = app.projects.map((p) => p.name)
      if (!names.length) return
      const to = move(cursor, names.length, name, page)
      if (to !== null) cursor = to
      else if (name === 'a' || (name === 'space' && cursor === 0)) app.selected = toggleAll(names, app.selected)
      else if (name === 'space') app.selected = toggle(app.selected, names[cursor - 1]!)
      else if (name === 'enter' || name === 'd' || name === 'delete') {
        if (!app.selected.size) app.notify('current', 'Nothing is selected. Press Space to select a project, or a for all.', true)
        else app.show(name === 'enter' ? actionsScreen(app) : removeScreen(app))
      }
    },
  }
}

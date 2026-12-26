import { latestPage, short } from '../store.ts'
import type { App, Screen } from './app.ts'
import { shortcut } from './keys.ts'
import { move, scrolled, scrollTo, toggle } from './list.ts'
import { noteScreen } from './note.ts'
import { runScreen } from './run.ts'
import { wrap, type Line, type Style } from './text.ts'

export type ActionId = 'audit' | 'update'
/** `needs` is an action that has to run before this one. To add an action, add it here and run it in `run.ts`. */
interface Action { id: ActionId; label: string; about: string; needs?: ActionId; locked?: string }

export const ACTIONS: readonly Action[] = [
  { id: 'audit', label: 'Audit dependencies', about: 'Find known vulnerabilities and outdated packages in the latest default branch. Changes nothing.' },
  {
    id: 'update', label: 'Update vulnerable dependencies to safe versions', needs: 'audit', locked: 'tick the audit first',
    about: 'Claude Code updates them, adapts the code if needed, and opens a pull request per project. Never merges.',
  },
]

export const isLocked = ({ needs }: Action, ticked: ReadonlySet<ActionId>) => needs !== undefined && !ticked.has(needs)

/** Ticks or unticks an action. Whatever needs an unticked action is unticked too; a locked action stays as it is. */
export function toggleAction(ticked: ReadonlySet<ActionId>, action: Action): Set<ActionId> {
  if (isLocked(action, ticked)) return new Set(ticked)
  const next = toggle(ticked, action.id) as Set<ActionId>
  for (const a of ACTIONS) if (isLocked(a, next)) next.delete(a.id)
  return next
}

export function actionsScreen(app: App): Screen {
  let cursor = 0
  let offset = 0
  let page: string | null = null
  void latestPage().then((path) => {
    page = path
    app.changed()
  })

  async function openPage(path: string) {
    app.notify(screen, 'Opening the report…')
    const ok = await app.host.openFile(path)
    app.notify(screen, ok ? 'The report is open in the browser.' : `Could not open the browser. Open the file yourself: ${short(path)}`, !ok)
  }

  /** A saved note is always on the screen, so that it is never used unnoticed. */
  function note(columns: number, about: boolean): Line[] {
    if (app.note) return wrap(`Note for Claude Code: ${app.note}`, columns - 8).map((row): Line => ['       ', [row, 'yellow']])
    if (!about || !app.ticked.has('update')) return []
    return wrap('Press n to add a note for this run, for example what not to update.', columns - 8).map((row): Line => ['       ', [row, 'dim']])
  }

  function item(action: Action, i: number, columns: number, about: boolean): Line[] {
    const locked = isLocked(action, app.ticked)
    const style: Style | null = i === cursor ? ['cyan', 'bold'] : locked ? 'dim' : null
    const paint = (text: string) => (style ? [text, style] as const : text)
    return [
      ...wrap(`${action.label}${locked ? ` (locked: ${action.locked})` : ''}`, columns - 8).map((row, n): Line => (n
        ? ['       ', paint(row)] : [' ', paint(i === cursor ? '❯' : ' '), ' ', paint(app.ticked.has(action.id) ? '[x]' : '[ ]'), ' ', paint(row)])),
      ...(about ? wrap(action.about, columns - 8).map((row): Line => ['       ', [row, 'dim']]) : []),
      ...(action.id === 'update' ? note(columns, about) : []),
    ]
  }

  const screen: Screen = {
    title: 'Action',
    hints: () => [
      { key: 'Space', label: 'tick' }, { key: 'Enter', label: 'run' },
      ...(app.ticked.has('update') ? [{ key: 'n', label: app.note ? 'edit note' : 'add note' }] : []),
      { key: 'Esc', label: 'back' }, { key: 'q', label: 'quit' },
      ...(page ? [{ key: 'o', label: 'open latest report' }] : []), { key: '↑↓', label: 'move' },
    ],
    body(columns, rows) {
      // The more room, the more explanations: for all actions, for the current one, or for none.
      const layouts = [() => true, (i: number) => i === cursor, () => false].map((about) => ACTIONS.map((a, i) => item(a, i, columns, about(i))))
      const blocks = layouts.find((l) => l.flat().length <= rows) ?? layouts.at(-1)!
      const roomy = blocks === layouts[0] && rows >= blocks.flat().length + blocks.length + 3
      const items = blocks.flatMap((block) => (roomy ? [...block, []] : block))
      if (items.length > rows) {
        const at = blocks.slice(0, cursor).flat().length
        offset = scrollTo(scrollTo(offset, at + blocks[cursor]!.length - 1, items.length, rows), at, items.length, rows)
        return { lines: scrolled(items, offset, rows) }
      }
      const chosen = app.chosen().map((p) => p.name)
      const names = wrap(`Selected projects: ${chosen.join(', ')}`, columns - 4)
      const space = Math.max(0, rows - items.length - (roomy ? 2 : 0))
      const shown = names.slice(0, space)
      if (shown.length && names.length > space) shown[shown.length - 1] = `… ${chosen.length} projects in total`
      const top = shown.map((row): Line => ['  ', row])
      return { lines: roomy ? [[], ...top, [], ...items] : [...top, ...items] }
    },
    press(key) {
      const name = shortcut(key)
      const action = ACTIONS[cursor]!
      if (name === 'q') return void app.leave()
      if (name === 'escape' || name === 'left') return app.home()
      if (name === 'o' && page) return void openPage(page)
      if (name === 'n') {
        if (app.ticked.has('update')) app.show(noteScreen(app, screen))
        else app.notify(screen, 'The note is for the update. Tick the update first.', true)
      } else if (name === 'space') {
        if (isLocked(action, app.ticked)) app.notify(screen, 'Locked: tick the audit first. It finds what has to be updated.', true)
        app.ticked = toggleAction(app.ticked, action)
      } else if (name === 'enter') {
        if (app.ticked.size) app.show(runScreen(app))
        else app.notify(screen, 'Nothing is ticked. Press Space to tick what to do.', true)
      } else cursor = move(cursor, ACTIONS.length - 1, name, ACTIONS.length) ?? cursor
    },
  }
  return screen
}

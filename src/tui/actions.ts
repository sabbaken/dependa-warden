import type { Settings } from '../fix/scope.ts'
import type { Goal } from '../fix/types.ts'
import { latestPage, short } from '../store.ts'
import type { App, Screen } from './app.ts'
import { shortcut } from './keys.ts'
import { move, scrolled, scrollTo, toggle } from './list.ts'
import { noteScreen } from './note.ts'
import { runScreen } from './run.ts'
import { wrap, type Line, type Style } from './text.ts'

export type ActionId = 'audit' | 'update' | 'upgrade'
/** `needs` is an action that has to run before this one. `goal` is for actions of Claude Code: they run one after another and take a note. To add an action, add it here and run it in `run.ts`. */
interface Action { id: ActionId; label: string; about: string; needs?: ActionId; locked?: string; goal?: Goal; /** What a note can say. */ example?: string }

export const ACTIONS: readonly Action[] = [
  { id: 'audit', label: 'Audit dependencies', about: 'Find known vulnerabilities and outdated packages in the latest default branch. Changes nothing.' },
  {
    id: 'update', label: 'Update vulnerable dependencies to safe versions', needs: 'audit', locked: 'tick the audit first',
    goal: 'safe', example: 'update everything except Material UI, I will do that myself',
    about: 'Claude Code updates them, adapts the code if needed, and opens a pull request. Never merges.',
  },
  {
    id: 'upgrade', label: 'Upgrade dependencies to the latest versions', needs: 'audit', locked: 'tick the audit first',
    goal: 'latest', example: 'only React and its types, or: no major versions',
    about: 'Claude Code upgrades all outdated direct dependencies, or those that your note names, and opens a pull request. Never merges.',
  },
]

/** Settings of an action with a goal, shown under it while it is ticked. */
const OPTIONS: readonly { id: keyof Settings; label: string }[] = [
  { id: 'separate', label: 'Separate pull request for each package (otherwise one for all)' },
  { id: 'skipBreaking', label: 'Skip versions that may break (major, or minor below 1.0)' },
]

/** What Claude Code has to do, in the order of the list. */
export const goalsOf = (ticked: ReadonlySet<ActionId>): Goal[] => ACTIONS.flatMap((a) => (a.goal && ticked.has(a.id) ? [a.goal] : []))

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
  /** What the cursor can stand on: the actions, and the settings of the ticked ones. */
  const items = () => ACTIONS.flatMap((action) => [
    { action, option: null }, ...(action.goal && app.ticked.has(action.id) ? OPTIONS.map((option) => ({ action, option })) : []),
  ])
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
  function note({ id, goal }: Action, columns: number, about: boolean): Line[] {
    if (!goal) return []
    if (app.notes[goal]) return wrap(`Note for Claude Code: ${app.notes[goal]}`, columns - 8).map((row): Line => ['       ', [row, 'yellow']])
    if (!about || !app.ticked.has(id)) return []
    return wrap(`Press n to add a note for this run, for example what ${goal === 'safe' ? 'not to update' : 'to upgrade'}.`, columns - 8).map((row): Line => ['       ', [row, 'dim']])
  }

  /** The action whose note "n" edits: the current one, or else the only ticked one that takes a note. */
  function notable(): Action | undefined {
    const able = ACTIONS.filter((a) => a.goal && app.ticked.has(a.id))
    const { action } = items()[cursor]!
    return able.find((a) => a === action) ?? (able.length === 1 && !action.goal ? able[0] : undefined)
  }

  function item({ action, option }: ReturnType<typeof items>[number], i: number, columns: number, about: boolean): Line[] {
    if (option) {
      const style: Style | null = i === cursor ? ['cyan', 'bold'] : null
      const paint = (text: string) => (style ? [text, style] as const : text)
      return wrap(option.label, columns - 12).map((row, n): Line => (n ? ['           ', paint(row)]
        : ['     ', paint(i === cursor ? '❯' : ' '), ' ', paint(app.settings[action.goal!][option.id] ? '[x]' : '[ ]'), ' ', paint(row)]))
    }
    const locked = isLocked(action, app.ticked)
    const style: Style | null = i === cursor ? ['cyan', 'bold'] : locked ? 'dim' : null
    const paint = (text: string) => (style ? [text, style] as const : text)
    return [
      ...wrap(`${action.label}${locked ? ` (locked: ${action.locked})` : ''}`, columns - 8).map((row, n): Line => (n
        ? ['       ', paint(row)] : [' ', paint(i === cursor ? '❯' : ' '), ' ', paint(app.ticked.has(action.id) ? '[x]' : '[ ]'), ' ', paint(row)])),
      ...(about ? wrap(action.about, columns - 8).map((row): Line => ['       ', [row, 'dim']]) : []),
      ...note(action, columns, about),
    ]
  }

  const screen: Screen = {
    title: 'Action',
    hints: () => {
      const noted = notable()?.goal
      return [
        { key: 'Space', label: 'tick' }, { key: 'Enter', label: 'run' },
        ...(noted ? [{ key: 'n', label: app.notes[noted] ? 'edit note' : 'add note' }] : []),
        { key: 'Esc', label: 'back' }, { key: 'q', label: 'quit' },
        ...(page ? [{ key: 'o', label: 'open latest report' }] : []), { key: '↑↓', label: 'move' },
      ]
    },
    body(columns, rows) {
      // The more room, the more explanations: for all actions, for the current one, or for none.
      const all = items()
      const layouts = [() => true, (i: number) => i === cursor, () => false].map((about) => all.map((a, i) => item(a, i, columns, about(i))))
      const blocks = layouts.find((l) => l.flat().length <= rows) ?? layouts.at(-1)!
      const roomy = blocks === layouts[0] && rows >= blocks.flat().length + ACTIONS.length + 3
      const lines = blocks.flatMap((block, i) => (roomy && !all[i + 1]?.option ? [...block, []] : block))
      if (lines.length > rows) {
        const at = blocks.slice(0, cursor).flat().length
        offset = scrollTo(scrollTo(offset, at + blocks[cursor]!.length - 1, lines.length, rows), at, lines.length, rows)
        return { lines: scrolled(lines, offset, rows) }
      }
      const chosen = app.chosen().map((p) => p.name)
      const names = wrap(`Selected projects: ${chosen.join(', ')}`, columns - 4)
      const space = Math.max(0, rows - lines.length - (roomy ? 2 : 0))
      const shown = names.slice(0, space)
      if (shown.length && names.length > space) shown[shown.length - 1] = `… ${chosen.length} projects in total`
      const top = shown.map((row): Line => ['  ', row])
      return { lines: roomy ? [[], ...top, [], ...lines] : [...top, ...lines] }
    },
    press(key) {
      const name = shortcut(key)
      const { action, option } = items()[cursor]!
      if (name === 'q') return void app.leave()
      if (name === 'escape' || name === 'left') return app.home()
      if (name === 'o' && page) return void openPage(page)
      if (name === 'n') {
        const noted = notable()
        if (noted) app.show(noteScreen(app, noted.goal!, noted.example!, screen))
        else app.notify(screen, goalsOf(app.ticked).length > 1 ? 'Each update has its own note. Move to one of them first.' : 'The note is for an update. Tick the update first.', true)
      } else if (name === 'space' && option) {
        const settings = app.settings[action.goal!]
        settings[option.id] = !settings[option.id]
      } else if (name === 'space') {
        if (isLocked(action, app.ticked)) app.notify(screen, 'Locked: tick the audit first. It finds what can be updated.', true)
        app.ticked = toggleAction(app.ticked, action)
      } else if (name === 'enter') {
        if (app.ticked.size) app.show(runScreen(app))
        else app.notify(screen, 'Nothing is ticked. Press Space to tick what to do.', true)
      } else cursor = move(cursor, items().length - 1, name, items().length) ?? cursor
    },
  }
  return screen
}

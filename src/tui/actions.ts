import { latestPage, short } from '../store.ts'
import type { App, Screen } from './app.ts'
import { shortcut } from './keys.ts'
import { move } from './list.ts'
import { runScreen } from './run.ts'
import { wrap, type Line } from './text.ts'

/** An entry of the action list. To add an action, add it to `actions` below. */
interface Action { label: string; about: string; run(): void }

export function actionsScreen(app: App): Screen {
  let cursor = 0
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

  const actions = (): Action[] => [
    { label: 'Audit', about: 'Find vulnerable and outdated packages. Changes nothing in the projects.', run: () => app.show(runScreen(app)) },
    ...(page ? [{ label: 'Open the latest report', about: `From an earlier audit: ${short(page)}`, run: () => void openPage(page!) }] : []),
  ]

  const screen: Screen = {
    title: 'Action',
    hints: () => [
      { key: 'Enter', label: 'run' }, { key: 'Esc', label: 'back to projects' }, { key: 'q', label: 'quit' }, { key: '↑↓', label: 'move' },
    ],
    body(columns, rows) {
      const list = actions()
      const roomy = rows >= list.length * 3 + 5
      const items = list.flatMap(({ label, about }, i): Line[] => [
        [' ', i === cursor ? ['❯', ['cyan', 'bold']] : ' ', ' ', i === cursor ? [label, ['cyan', 'bold']] : label],
        ...(rows >= list.length * 2 + 1 ? [['   ', [about, 'dim']] as Line] : []),
        ...(roomy ? [[]] : []),
      ])
      const chosen = app.chosen().map((p) => p.name)
      const names = wrap(`Selected projects: ${chosen.join(', ')}`, columns - 4)
      const space = Math.max(0, rows - items.length - (roomy ? 3 : 0))
      const shown = names.slice(0, space)
      if (shown.length && names.length > space) shown[shown.length - 1] = `… ${chosen.length} projects in total`
      const top = shown.map((row): Line => ['  ', row])
      return { lines: roomy ? [[], ...top, [], ...items] : [...top, ...items] }
    },
    press(key) {
      const name = shortcut(key)
      if (name === 'q') return app.host.quit()
      if (name === 'escape' || name === 'left') return app.home()
      const list = actions()
      if (name === 'enter') return list[cursor]!.run()
      cursor = move(cursor, list.length - 1, name, list.length) ?? cursor
    },
  }
  return screen
}

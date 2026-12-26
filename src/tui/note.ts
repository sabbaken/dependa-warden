import type { App, Screen } from './app.ts'
import { edit, field, fieldView } from './field.ts'
import { wrap, type Line } from './text.ts'

/** Edits the note that Claude Code gets with the next update. `back` is the screen to return to. */
export function noteScreen(app: App, back: Screen): Screen {
  let input = field(app.note)
  return {
    title: 'Action › Note for the update',
    hints: () => [
      { key: 'Enter', label: 'save' }, { key: 'Esc', label: 'cancel' }, { key: 'Ctrl+U', label: 'clear' }, { key: 'Ctrl+C', label: 'quit' },
    ],
    body(columns, rows) {
      const label = columns >= 30 ? '  Note: ' : ' '
      const view = fieldView(input, columns - label.length - 1)
      const top: Line[] = rows >= 6 ? [[]] : []
      const about = 'Claude Code follows it in this update only, in all selected projects. For example: update everything except Material UI, I will do that myself. Save it empty to remove it.'
      return {
        lines: [...top, [label, view.text], ...(rows >= 6 ? [[]] : []), ...wrap(about, columns - 4).map((row): Line => ['  ', [row, 'dim']])],
        cursor: { row: top.length, column: label.length + view.cursor },
      }
    },
    press(key) {
      if (key.name === 'escape') return app.show(back)
      if (key.name === 'enter') {
        app.note = input.text.trim()
        return app.show(back)
      }
      input = edit(input, key, (text) => text)
    },
  }
}

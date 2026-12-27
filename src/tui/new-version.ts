import type { App, Screen } from './app.ts'
import { shortcut } from './keys.ts'
import { wrap, type Line } from './text.ts'

/** Asks whether to update this program. It opens by itself, so Enter and Space, which may be meant for the project list, do nothing. */
export function newVersionScreen(app: App, version: string): Screen {
  return {
    title: 'New version',
    hints: () => [{ key: 'y', label: 'update now' }, { key: 'n/Esc', label: 'not now' }, { key: 'Ctrl+C', label: 'quit' }],
    body(columns) {
      const text = (row: string) => wrap(row, columns - 4)
      return {
        lines: [
          ...text(`Dependa Warden ${version} is available. Update now?`).map((row): Line => ['  ', [row, 'bold']]),
          [],
          ...text('Press y: Homebrew installs it, and the new version opens by itself.').map((row): Line => ['  ', row]),
          ...text('Press n to go on without it. You will be asked again at the next start.').map((row): Line => ['  ', [row, 'dim']]),
        ],
      }
    },
    press(key) {
      const name = shortcut(key)
      if (name === 'y') app.updateSelf()
      else if (name === 'n' || name === 'escape' || name === 'q') app.home()
    },
  }
}

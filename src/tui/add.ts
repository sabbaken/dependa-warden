import { describeRoots, detect } from '../detect.ts'
import { addProject } from '../store.ts'
import type { App, Screen } from './app.ts'
import { edit, field, fieldView } from './field.ts'
import { wrap, type Line } from './text.ts'

export function addScreen(app: App): Screen {
  let input = field()
  let error = ''
  let busy = false

  async function submit() {
    if (!input.text.trim()) {
      error = 'Enter a folder.'
      return
    }
    busy = true
    let name: string
    let message: string
    let bad = false
    try {
      const { project, added } = await addProject(input.text)
      name = project.name
      message = `${added ? 'Added' : 'Already in the list'}: ${name}`
      try {
        const { roots } = await detect(project.path)
        bad = !roots.length
        message += ` (${describeRoots(roots)})`
      } catch (cause) {
        bad = true
        message += `, but it cannot be read: ${(cause as Error).message}`
      }
    } catch (cause) {
      busy = false
      error = (cause as Error).message
      return app.changed()
    }
    app.home(name)
    app.notify('current', message, bad)
  }

  return {
    title: 'Projects › Add',
    hints: () => (busy ? [{ key: 'Ctrl+C', label: 'quit' }] : [
      { key: 'Enter', label: 'add' }, { key: 'Esc', label: 'cancel' }, { key: 'Ctrl+U', label: 'clear' }, { key: 'Ctrl+C', label: 'quit' },
    ]),
    body(columns, rows) {
      const label = columns >= 30 ? '  Folder: ' : ' '
      const view = fieldView(input, columns - label.length - 1)
      const top: Line[] = rows >= 6 ? [[]] : []
      const below: Line[] = busy ? [['  Checking the folder…']]
        : error ? wrap(`✗ ${error}`, columns - 4).map((row) => ['  ', [row, 'red']])
        : wrap('The folder of a git repository, for example ~/projects/my-app. You can paste the path.', columns - 4).map((row) => ['  ', [row, 'dim']])
      return {
        lines: [...top, [label, view.text], ...(rows >= 6 ? [[]] : []), ...below],
        ...(busy ? {} : { cursor: { row: top.length, column: label.length + view.cursor } }),
      }
    },
    press(key) {
      if (busy) return
      if (key.name === 'escape') return app.home()
      if (key.name === 'enter') return void submit()
      input = edit(input, key)
      error = ''
    },
  }
}

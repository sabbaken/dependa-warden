import { removeProjects, short } from '../store.ts'
import type { App, Screen } from './app.ts'
import { shortcut } from './keys.ts'
import { move, scrolled, scrollTo } from './list.ts'
import { wrap, type Line } from './text.ts'

export function removeScreen(app: App): Screen {
  const chosen = app.chosen()
  let offset = 0
  let page = 1
  let busy = false

  async function remove() {
    busy = true
    try {
      await removeProjects(chosen.map((p) => p.name))
      for (const { name } of chosen) app.failed.delete(name)
      app.home()
      app.notify('current', `Removed from the list: ${chosen.map((p) => p.name).join(', ')}. Files are not touched.`)
    } catch (error) {
      app.home()
      app.notify('current', `Not removed: ${(error as Error).message}`, true)
    }
  }

  return {
    title: 'Projects › Remove',
    hints: () => (busy ? [{ key: 'Ctrl+C', label: 'quit' }] : [
      { key: 'y', label: 'remove' }, { key: 'n/Esc', label: 'cancel' }, { key: '↑↓', label: 'scroll' }, { key: 'Ctrl+C', label: 'quit' },
    ]),
    body(columns, rows) {
      const question = `Remove ${chosen.length} project(s) from the list? Their files and saved reports are not touched.`
      const top: Line[] = [...wrap(question, columns - 4).map((row): Line => ['  ', [row, 'bold']]), ...(rows >= 8 ? [[]] : [])]
      const items = chosen.map((p): Line => ['  - ', p.name, '  ', [short(p.path), 'dim']])
      page = Math.max(0, rows - top.length)
      offset = Math.min(offset, scrollTo(offset, items.length - 1, items.length, page))
      return { lines: [...top, ...scrolled(items, offset, page)] }
    },
    press(key) {
      if (busy) return
      const name = shortcut(key)
      if (name === 'y') return void remove()
      if (name === 'n' || name === 'escape' || name === 'q') return app.home()
      offset = move(offset, chosen.length - 1, name, page) ?? offset
    },
  }
}

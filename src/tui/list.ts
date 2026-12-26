import type { Line } from './text.ts'

export type Tri = 'none' | 'some' | 'all'

export function triState(names: string[], selected: ReadonlySet<string>): Tri {
  const count = names.filter((n) => selected.has(n)).length
  return count === 0 ? 'none' : count === names.length ? 'all' : 'some'
}

/** Like the checkbox in a table header: only a full selection is cleared. */
export const toggleAll = (names: string[], selected: ReadonlySet<string>) =>
  new Set(triState(names, selected) === 'all' ? [] : names)

export function toggle(selected: ReadonlySet<string>, name: string): Set<string> {
  const next = new Set(selected)
  if (!next.delete(name)) next.add(name)
  return next
}

/** Where a navigation key leads, or null if the key is not one. `page` is the number of visible rows. */
export function move(at: number, last: number, key: string, page: number): number | null {
  const step = Math.max(1, page - 1)
  const to: Record<string, number> = {
    up: at - 1, k: at - 1, down: at + 1, j: at + 1, pageup: at - step, pagedown: at + step, home: 0, end: last,
  }
  return Object.hasOwn(to, key) ? Math.max(0, Math.min(last, to[key]!)) : null
}

/** A list that does not fit gives its last row to "more" counters, when there is room for them. */
const visibleRows = (count: number, height: number) => (count > height && height >= 3 ? height - 1 : height)

/** The offset closest to the current one that shows row `at`. */
export function scrollTo(offset: number, at: number, count: number, height: number): number {
  const rows = Math.max(1, visibleRows(count, height))
  const shown = Math.min(Math.max(offset, at - rows + 1), Math.max(0, at))
  return Math.max(0, Math.min(shown, count - rows))
}

export function scrolled(lines: Line[], offset: number, height: number): Line[] {
  const rows = visibleRows(lines.length, height)
  const shown = lines.slice(offset, offset + rows)
  if (rows === height) return shown
  const above = offset
  const below = lines.length - offset - rows
  const more = [above > 0 && `↑ ${above} more`, below > 0 && `↓ ${below} more`].filter((x) => x !== false)
  return [...shown, [[`   ${more.join('   ')}`, 'dim']]]
}

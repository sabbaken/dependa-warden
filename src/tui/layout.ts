import { fit, lineWidth, wrap, type Line, type Span } from './text.ts'

export interface Size { columns: number; rows: number }
export interface Hint { key: string; label: string }
export interface Notice { text: string; error: boolean }
export interface Body { lines: Line[]; /** Where the text cursor is, if there is one. */ cursor?: { row: number; column: number } }
export interface Frame { lines: Line[]; cursor?: { row: number; column: number } }

export interface View {
  title: string
  /** Right side of the header. */
  status: string
  notice: Notice | null
  /** Keys that work right now, the most important first: the last ones go when there is no room. */
  hints: Hint[]
  body(columns: number, rows: number): Body
}

/** Lays the hints out in at most `rows` rows, leaving out the last hints if needed but never all of them. */
export function footer(hints: Hint[], columns: number, rows: number): Line[] {
  const lines: Span[][] = []
  for (const { key, label } of hints) {
    const hint: Span[] = [[key, ['bold', 'cyan']], ` ${label}`]
    const line = lines.at(-1)
    if (line && lineWidth(line) + 3 + lineWidth(hint) <= columns - 1) line.push('   ', ...hint)
    else if (lines.length < rows) lines.push([' ', ...hint])
    else break
  }
  return lines
}

function header(title: string, status: string, columns: number): Line {
  const right: Line = status ? [status, ' '] : []
  const left = fit([' ', ['Dependa Warden', 'bold'], ` › ${title}`], columns - lineWidth(right) - (status ? 2 : 0))
  return [...left, ' '.repeat(Math.max(0, columns - lineWidth(left) - lineWidth(right))), ...right]
}

/** A screen of exactly the given size: header, body, and the footer in the last rows whatever happens above it. */
export function frame(view: View, { columns, rows }: Size): Frame {
  const rules = rows >= 9
  const foot = footer(view.hints, columns, rows >= 9 ? 2 : 1)
  const rule: Line = [['─'.repeat(columns), 'dim']]
  const head = rows >= 3 ? [header(view.title, view.status, columns), ...(rules ? [rule] : [])] : []
  const notice: Line[] = view.notice
    ? wrap(`${view.notice.error ? '✗ ' : '• '}${view.notice.text}`, columns - 2).slice(0, rules ? 3 : 1)
      .map((text) => [' ', view.notice!.error ? [text, 'red'] as const : text])
    : []
  const bottom = [...notice, ...(rules ? [rule] : []), ...foot]
  const space = Math.max(0, rows - head.length - bottom.length)
  const body = view.body(columns, space)
  const lines = [
    ...head, ...Array.from({ length: space }, (_, i) => body.lines[i] ?? []), ...bottom,
  ].slice(-rows).map((line) => fit(line, columns))
  const { cursor } = body
  return cursor && cursor.row < space ? { lines, cursor: { row: head.length + cursor.row, column: cursor.column } } : { lines }
}

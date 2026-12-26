import { stripVTControlCharacters, styleText } from 'node:util'
import stringWidth from 'string-width'

export type Style = Parameters<typeof styleText>[0]
export type Span = string | readonly [text: string, style: Style]
/** One row of the screen. Spans hold untrusted text: escape codes come only from the style. */
export type Line = readonly Span[]

const segmenter = new Intl.Segmenter()
export const graphemes = (text: string) => Array.from(segmenter.segment(text), (s) => s.segment)

/** Removes everything that could move the cursor, change colors or reorder text. */
export const clean = (text: string) =>
  stripVTControlCharacters(text).replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ').replace(/[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '')

export const width = (text: string) => stringWidth(clean(text))

/** The longest beginning of the text that fits. */
function take(text: string, max: number): string {
  let out = ''
  let used = 0
  for (const g of graphemes(text)) {
    used += stringWidth(g)
    if (used > max) break
    out += g
  }
  return out
}

export function cut(text: string, max: number): string {
  const safe = clean(text)
  return stringWidth(safe) <= max ? safe : max < 1 ? '' : `${take(safe, max - 1)}…`
}

/** Exactly `size` cells wide. */
export function pad(text: string, size: number): string {
  const short = cut(text, size)
  return short + ' '.repeat(Math.max(0, size - stringWidth(short)))
}

export const lineWidth = (line: Line) => line.reduce((sum, span) => sum + width(typeof span === 'string' ? span : span[0]), 0)

/** Cleans a line and cuts it to the width. */
export function fit(line: Line, max: number): Line {
  const fits = lineWidth(line) <= max
  const out: Span[] = []
  let left = max
  for (const span of line) {
    const [text, style] = typeof span === 'string' ? [span] : span
    const safe = clean(text)
    const full = stringWidth(safe)
    const part = fits || full < left ? safe : left < 1 ? '' : `${take(safe, left - 1)}…`
    if (part) out.push(style ? [part, style] : part)
    if (!fits && full >= left) break
    left -= full
  }
  return out
}

/** Terminals disagree about the width of some emoji, so the text after anything but plain ASCII goes to an explicit column. */
export function paint(line: Line): string {
  let out = ''
  let column = 1
  for (const span of line) {
    const [text, style] = typeof span === 'string' ? [span] : span
    out += style ? styleText(style, text) : text
    column += stringWidth(text)
    if (/[^\x20-\x7e]/.test(text)) out += `\x1b[${column}G`
  }
  return out
}

/** Breaks text into rows, at spaces where possible. */
export function wrap(text: string, max: number): string[] {
  if (max < 1) return []
  const rows: string[] = []
  let row = ''
  for (const word of clean(text).split(' ')) {
    const joined = row ? `${row} ${word}` : word
    if (stringWidth(joined) <= max) {
      row = joined
      continue
    }
    if (row) rows.push(row)
    row = word
    while (stringWidth(row) > max) {
      // A wide character may not fit even alone; drop it rather than loop forever.
      const head = take(row, max)
      if (head) rows.push(head)
      row = head ? row.slice(head.length) : row.slice(graphemes(row)[0]!.length)
    }
  }
  if (row) rows.push(row)
  return rows
}

import type { Key } from './keys.ts'
import { clean, graphemes, width } from './text.ts'

/** A one-line text input; `at` is the cursor, counted in visible characters. */
export interface Field { text: string; at: number }

export const field = (text = ''): Field => ({ text, at: graphemes(text).length })

function insert({ text, at }: Field, added: string): Field {
  const all = graphemes(text)
  const before = all.slice(0, at).join('') + clean(added)
  return { text: before + all.slice(at).join(''), at: graphemes(before).length }
}

/** A folder dragged into the terminal arrives quoted or with escaped spaces. */
export function pastedPath(text: string): string {
  const path = text.trim()
  const quoted = path.match(/^(['"])(.*)\1$/s)
  return quoted ? quoted[2]! : path.replace(/\\([ ()[\]{}&'"!$;`\\])/g, '$1')
}

const wordStart = (all: string[], at: number) => {
  let to = at
  while (to > 0 && /[\s/]/.test(all[to - 1]!)) to--
  while (to > 0 && !/[\s/]/.test(all[to - 1]!)) to--
  return to
}

/** The field after a key press. Keys that mean nothing here change nothing. `pasted` turns pasted text into what to insert. */
export function edit(state: Field, key: Key, pasted = pastedPath): Field {
  const all = graphemes(state.text)
  const { at } = state
  const without = (from: number, to: number): Field => ({ text: [...all.slice(0, from), ...all.slice(to)].join(''), at: from })
  if (key.name === 'paste') return insert(state, pasted(key.text))
  if (key.ctrl) {
    switch (key.name) {
      case 'a': return { ...state, at: 0 }
      case 'e': return { ...state, at: all.length }
      case 'b': return { ...state, at: Math.max(0, at - 1) }
      case 'f': return { ...state, at: Math.min(all.length, at + 1) }
      case 'd': return without(at, at + 1)
      case 'h': return without(Math.max(0, at - 1), at)
      case 'w': return without(wordStart(all, at), at)
      case 'u': return without(0, at)
      case 'k': return without(at, all.length)
    }
  }
  switch (key.name) {
    case 'left': return { ...state, at: Math.max(0, at - 1) }
    case 'right': return { ...state, at: Math.min(all.length, at + 1) }
    case 'home': return { ...state, at: 0 }
    case 'end': return { ...state, at: all.length }
    case 'backspace': return key.meta ? without(wordStart(all, at), at) : without(Math.max(0, at - 1), at)
    case 'delete': return without(at, at + 1)
  }
  return key.text && !key.ctrl && !key.meta ? insert(state, key.text) : state
}

/** The part of the field that fits, and the cell of the cursor in it. */
export function fieldView({ text, at }: Field, max: number): { text: string; cursor: number } {
  const all = graphemes(text)
  let from = 0
  // One cell stays free for the cursor after the last character.
  while (from < at && width(all.slice(from, at).join('')) > max - 1) from++
  let to = at
  while (to < all.length && width(all.slice(from, to + 1).join('')) <= max - 1) to++
  return { text: all.slice(from, to).join(''), cursor: width(all.slice(from, at).join('')) }
}

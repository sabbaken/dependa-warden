import { emitKeypressEvents, type Interface } from 'node:readline'

export interface Key { name: string; /** What to insert into a text field. */ text: string; ctrl: boolean; meta: boolean }

// Shortcuts work by the place of the key, so the Russian layout does not have to be switched off.
const RUSSIAN = 'йцукенгшщзфывапролдячсмить'
const LATIN = 'qwertyuiopasdfghjklzxcvbnm'

/** The key as a shortcut: a letter in any layout or case, or a name such as "space", "enter", "up". */
export function shortcut(key: Key): string {
  if (key.ctrl || key.meta) return ''
  const letter = key.text.toLowerCase()
  const at = letter ? RUSSIAN.indexOf(letter) : -1
  return at >= 0 ? LATIN[at]! : key.name || letter
}

const NAMES: Record<string, string> = { return: 'enter' }

/** Turns terminal input into keys. A bracketed paste arrives as one key named "paste". Returns a function that stops it. */
export function readKeys(stdin: NodeJS.ReadStream, onKey: (key: Key) => void): () => void {
  let pasted: string | null = null
  const listener = (char: string | undefined, key: { name?: string; sequence?: string; ctrl?: boolean; meta?: boolean }) => {
    const { name = '', ctrl = false, meta = false } = key
    if (name === 'paste-start') pasted = ''
    else if (name === 'paste-end') {
      if (pasted !== null) onKey({ name: 'paste', text: pasted, ctrl: false, meta: false })
      pasted = null
    } else if (pasted !== null && !(ctrl && name === 'c')) pasted += char ?? ''
    else {
      const printable = char !== undefined && !ctrl && !/^[\p{Cc}]/u.test(char)
      onKey({ name: NAMES[name] ?? name, text: printable ? char : '', ctrl, meta: meta && name !== 'escape' }) // Node reports a lone Esc as Alt
    }
  }
  // Node waits half a second to tell Esc from an escape sequence; that is noticeable, and local terminals need far less.
  emitKeypressEvents(stdin, { escapeCodeTimeout: 50 } as unknown as Interface)
  stdin.on('keypress', listener)
  return () => stdin.off('keypress', listener)
}

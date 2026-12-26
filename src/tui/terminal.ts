import { readKeys, type Key } from './keys.ts'
import type { Frame, Size } from './layout.ts'
import { paint } from './text.ts'

export interface Terminal {
  size(): Size
  draw(frame: Frame): void
  /** Gives the terminal back as it was. Safe to call twice. */
  close(): void
}

const SIGNALS = { SIGINT: 2, SIGTERM: 15, SIGHUP: 1 } as const

/** Takes over the whole terminal until close(), which also runs on every way out of the process.
 *  `onEnd` is called, maybe more than once, when a signal asks the program to end or the terminal is gone. */
export function openTerminal(onKey: (key: Key) => void, onResize: () => void, onEnd: (code: number) => void): Terminal {
  const { stdin, stdout } = process
  let shown: string[] = []
  let open = true

  const enter = () => {
    stdin.setRawMode(true)
    // Alternate screen, no automatic line wrap, bracketed paste, hidden cursor.
    stdout.write('\x1b[?1049h\x1b[?7l\x1b[?2004h\x1b[?25l')
    shown = []
  }
  const close = () => {
    if (!open) return
    open = false
    stopKeys()
    try {
      stdout.write('\x1b[?2026l\x1b[0m\x1b[?25h\x1b[?2004l\x1b[?7h\x1b[?1049l')
      stdin.setRawMode(false)
    } catch {} // the terminal itself may be gone
    stdin.pause()
  }
  const crash = (error: unknown) => {
    close()
    console.error(error)
    process.exit(1)
  }
  const lost = () => {
    close()
    onEnd(1)
  }
  const redraw = () => {
    shown = []
    onResize()
  }

  process.on('exit', close)
  process.on('uncaughtException', crash)
  for (const [signal, number] of Object.entries(SIGNALS)) process.on(signal, () => onEnd(128 + number))
  process.on('SIGCONT', () => {
    if (!open) return
    enter()
    redraw()
  })
  stdin.on('end', lost).on('error', lost)
  stdout.on('error', lost).on('resize', redraw)
  const stopKeys = readKeys(stdin, onKey)
  enter()
  stdin.resume()

  return {
    // Some terminals report 0 for an unknown size.
    size: () => ({ columns: stdout.columns || 80, rows: stdout.rows || 24 }),
    draw({ lines, cursor }) {
      if (!open) return
      const next = lines.map(paint)
      // Only changed rows, in one synchronized update, so nothing flickers.
      const changes = next.map((line, i) => (line === shown[i] ? '' : `\x1b[${i + 1};1H\x1b[2K${line}`)).join('')
      shown = next
      stdout.write(`\x1b[?2026h\x1b[?25l${changes}${cursor ? `\x1b[${cursor.row + 1};${cursor.column + 1}H\x1b[?25h` : ''}\x1b[?2026l`)
    },
    close,
  }
}

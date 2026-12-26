import { openFile } from '../open.ts'
import { runAudit } from '../run.ts'
import { App } from './app.ts'
import { openTerminal } from './terminal.ts'

export function startTui() {
  const terminal = openTerminal((key) => app.press(key), () => app.changed())
  // process.exit also drops requests still running; the terminal is restored on the way out.
  const app = new App({ size: terminal.size, draw: terminal.draw, quit: () => process.exit(0), runAudit, openFile })
  app.changed()
}

import { fixProjects } from '../fix/fix.ts'
import { openFile } from '../open.ts'
import { runAudit, updatePage } from '../run.ts'
import { availableUpdate, selfUpdate } from '../self-update.ts'
import { App } from './app.ts'
import { openTerminal } from './terminal.ts'

/** How long a cleanup may take after a signal. Whoever sent it, such as a closing terminal window, does not wait forever. */
const PATIENCE = 8000

export function startTui() {
  const terminal = openTerminal((key) => app.press(key), () => app.changed(), (code) => {
    if (!app.leaving) setTimeout(() => app.quitNow(code), PATIENCE)
    void app.leave(code)
  })
  const app = new App({
    size: terminal.size, draw: terminal.draw, runAudit, updatePage, fixProjects, openFile, availableUpdate,
    quit(code, lines) {
      terminal.close()
      if (lines.length) console.log(lines.join('\n'))
      process.exit(code) // also drops requests still running
    },
    selfUpdate(version, lines) {
      terminal.close()
      if (lines.length) console.log(lines.join('\n'))
      process.exit(selfUpdate(version))
    },
  })
  app.changed()
}

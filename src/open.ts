import { execFile, spawn } from 'node:child_process'
import { promisify } from 'node:util'

// ".html" may belong to an editor on macOS, so ask which application opens web links.
const MAC_BROWSER = `ObjC.import('AppKit')
$.NSWorkspace.sharedWorkspace.URLForApplicationToOpenURL($.NSURL.URLWithString('https://example.com')).path.js`

async function macArgs(path: string): Promise<string[]> {
  try {
    const { stdout } = await promisify(execFile)('osascript', ['-l', 'JavaScript', '-e', MAC_BROWSER], { timeout: 5000 })
    if (stdout.trim()) return ['-a', stdout.trim(), path]
  } catch {}
  return [path]
}

/** A file, or a page on GitHub. Other addresses are refused, because they come from the output of other programs. */
export const canOpen = (target: string) =>
  !/^[a-z][a-z\d+.-]+:/i.test(target) || /^https:\/\/github\.com\/[\w./-]+$/.test(target)

/** Opens an HTML file or a GitHub page in the default browser. Resolves to false if that did not work; never throws. */
export async function openFile(path: string): Promise<boolean> {
  if (!canOpen(path)) return false
  const [command, args] =
    process.platform === 'darwin' ? ['open', await macArgs(path)] as const
    : process.platform === 'win32' ? ['rundll32', ['url.dll,FileProtocolHandler', path]] as const
    : ['xdg-open', [path]] as const
  return new Promise((resolve) => {
    const child = spawn(command, args, { stdio: 'ignore', detached: true })
    // Some launchers stay alive as long as the browser does; do not wait for them.
    const timer = setTimeout(() => resolve(true), 3000)
    const done = (ok: boolean) => {
      clearTimeout(timer)
      resolve(ok)
    }
    child.on('error', () => done(false))
    child.on('exit', (code) => done(code === 0))
    child.unref()
  })
}

import { execFile, execFileSync, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { promisify, stripVTControlCharacters } from 'node:util'
import { reportDir, stamp } from '../store.ts'

export const MINUTE = 60_000
const KEEP = 1024 * 1024
const GRACE = 3000

export interface Log { path: string; write(text: string): void; close(): Promise<void> }

/** The log lies beside the reports; its name must not look like an audit report. */
export async function openLog(project: string): Promise<Log> {
  await mkdir(reportDir(project), { recursive: true })
  const path = join(reportDir(project), `${stamp(new Date().toISOString())}-fix.log`)
  const stream = createWriteStream(path, { mode: 0o600 })
  stream.on('error', () => {}) // a full disk must not end the whole program
  return {
    path,
    write: (text) => void stream.write(text),
    close: () => new Promise((resolve) => (stream.destroyed ? resolve() : stream.end(() => resolve()))),
  }
}

/** Our environment without what a package manager or git hook around us left there. */
export function cleanEnv(extra: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const leaked = /^(npm_.*|NODE_ENV|INIT_CWD|GIT_(DIR|WORK_TREE|INDEX_FILE|PREFIX|COMMON_DIR|OBJECT_DIRECTORY))$/
  return { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !leaked.test(key))), ...extra }
}

export interface RunOptions {
  cwd: string
  env: NodeJS.ProcessEnv
  timeout: number
  log: Log
  input?: string
  signal?: AbortSignal
  onLine?: (line: string) => void
  /** Also stops programs it left running in other process groups. Not for programs that may start a service for others, such as git. */
  sweep?: boolean
}
export interface RunResult { code: number | null; timedOut: boolean; stdout: string; /** End of stdout and stderr together. */ output: string }

const live = new Set<number>()
const PS = ['-A', '-o', 'pid=,ppid=']

/** The processes and all their descendants. Some children start their own process group, so the group is not enough. */
function family(pids: Iterable<number>, table: string): Set<number> {
  const found = new Set(pids)
  const rows = table.trim().split('\n').map((row) => row.trim().split(/\s+/).map(Number))
  for (let size = -1; size !== found.size;) {
    size = found.size
    for (const [pid, parent] of rows) if (found.has(parent!)) found.add(pid!)
  }
  return found
}

function send(pids: Iterable<number>, signal: NodeJS.Signals | 0): boolean {
  let reached = false
  for (const pid of pids) {
    try {
      process.kill(pid, signal)
      reached = true
    } catch {} // already gone
  }
  return reached
}

async function killTree(pid: number) {
  const table = async () => (await promisify(execFile)('ps', PS).catch(() => ({ stdout: '' }))).stdout
  let pids = family([pid], await table())
  send([-pid, ...pids], 'SIGTERM')
  for (const end = Date.now() + GRACE; Date.now() < end && send(pids, 0);) await new Promise((r) => setTimeout(r, 50))
  if (!send(pids, 0)) return
  pids = family(pids, await table())
  send([-pid, ...pids], 'SIGKILL')
}

/** Programs that have the mark in their environment, wherever they are in the process tree. */
async function marked(mark: string): Promise<number[]> {
  const args = [process.platform === 'darwin' ? '-AEww' : 'axeww', '-o', 'pid=,command=']
  const { stdout } = await promisify(execFile)('ps', args, { maxBuffer: 64 * KEEP }).catch(() => ({ stdout: '' }))
  return stdout.split('\n').filter((line) => line.includes(mark)).map((line) => parseInt(line, 10))
}

process.on('exit', () => {
  if (!live.size) return
  let table = ''
  try { table = execFileSync('ps', PS, { encoding: 'utf8' }) } catch {}
  send([...[...live].map((pid) => -pid), ...family(live, table)], 'SIGKILL')
})

/** Runs a program without a shell or terminal. Rejects if it cannot start or is aborted; a bad exit code is a result. */
export async function run(command: string, args: string[], { cwd, env, timeout, log, input, signal, onLine, sweep }: RunOptions): Promise<RunResult> {
  signal?.throwIfAborted()
  log.write(`\n[${new Date().toISOString()}] $ ${[command, ...args].join(' ')}\n`)
  // Its own session: nothing can prompt on our terminal, and the whole group can be stopped.
  const mark = `DEPENDA_WARDEN_RUN=${randomUUID()}`
  const child = spawn(command, args, { cwd, env: { ...env, DEPENDA_WARDEN_RUN: mark.split('=')[1] }, detached: true, stdio: ['pipe', 'pipe', 'pipe'] })
  let stdout = ''
  let output = ''
  let timedOut = false
  const take = (chunk: string) => {
    log.write(chunk)
    output = (output + chunk).slice(-KEEP)
  }
  child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
    if (!onLine) stdout += chunk
    take(chunk)
  })
  child.stderr.setEncoding('utf8').on('data', take)
  if (onLine) createInterface({ input: child.stdout }).on('line', onLine)
  child.stdin.on('error', () => {}) // it may exit without reading
  child.stdin.end(input ?? '')

  const closed = new Promise<void>((resolve) => child.once('close', () => resolve()))
  let killing: Promise<void> | undefined
  const stop = () => { killing ??= child.pid === undefined ? Promise.resolve() : killTree(child.pid) }
  const timer = setTimeout(() => {
    timedOut = true
    stop()
  }, timeout)
  signal?.addEventListener('abort', stop, { once: true })
  if (child.pid !== undefined) live.add(child.pid)
  try {
    const code = await new Promise<number | null>((resolve, reject) => {
      child.once('error', (error: NodeJS.ErrnoException) =>
        reject(error.code === 'ENOENT' ? new Error(`cannot run "${command}": program or folder not found`) : error))
      child.once('exit', resolve)
    })
    await killing
    // Servers it left behind would hold their ports.
    send([-child.pid!], 'SIGKILL')
    if (sweep) send(await marked(mark), 'SIGKILL')
    await Promise.race([closed, new Promise((r) => setTimeout(r, 1000).unref())])
    signal?.throwIfAborted()
    log.write(`\n[exit ${timedOut ? 'after timeout' : code}]\n`)
    return { code, timedOut, stdout, output: stripVTControlCharacters(output) }
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', stop)
    child.stdout.destroy()
    child.stderr.destroy()
    if (child.pid !== undefined) live.delete(child.pid)
  }
}

/** The end of the output, for an error message. */
export const lastLines = (output: string, count = 5) => output.trim().split('\n').filter((l) => l.trim()).slice(-count).join('\n')

/** Like `run`, but a bad exit code rejects too. Resolves to stdout. */
export async function must(command: string, args: string[], options: RunOptions): Promise<string> {
  const { code, timedOut, stdout, output } = await run(command, args, options)
  const name = [command, ...args.filter((a) => !a.startsWith('-') && !a.includes('=')).slice(0, 2)].join(' ')
  if (timedOut) throw new Error(`"${name}" did not finish in ${Math.round(options.timeout / MINUTE)} min`)
  if (code !== 0) throw new Error(`"${name}" failed: ${lastLines(output) || `exit code ${code}`}`)
  return stdout
}

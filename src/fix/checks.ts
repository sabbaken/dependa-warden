import { delimiter, join, posix } from 'node:path'
import { readFile } from 'node:fs/promises'
import type { PackageManager } from '../detect.ts'
import type { Manifest } from '../lockfile/types.ts'
import { cleanEnv, lastLines, MINUTE, run, type Log } from './process.ts'
import type { CheckState } from './types.ts'

export interface InstallRoot { path: string; pm: PackageManager; manifest: Manifest }
export interface Check { root: string; name: string; /** The script as it was before the change. */ body: string }
export interface CheckRun extends Check { state: CheckState; output: string }

const KINDS = ['build', 'typecheck', 'lint', 'check', 'test', 'e2e'] as const
const KIND_OF: Record<string, (typeof KINDS)[number]> = {
  build: 'build', typecheck: 'typecheck', types: 'typecheck', tsc: 'typecheck', lint: 'lint', check: 'check', checks: 'check',
  test: 'test', tests: 'test', e2e: 'e2e',
}
/** Parts of a script name that mean it changes files, never ends, or reaches beyond the project. */
const UNSAFE_NAME = /^(fix|write|watch|update|ui|dev|debug|open|headed|serve|start|staged|deploy|release|publish|prod|production|seed|migrate|snapshots?)$/
const UNSAFE_BODY = /(^|\s)(--(fix|write|watch|watchAll|ui|update|update-snapshots?|open|headed|debug)(?!-|=false|\s+false)\b|(vitest|tsc|jest)\s+(watch|-w)\b)/

function kindOf(name: string) {
  const parts = name.toLowerCase().replace('type-check', 'typecheck').split(/[:._-]/)
  if (parts.some((p) => UNSAFE_NAME.test(p))) return null
  if (parts.includes('e2e')) return 'e2e'
  return KIND_OF[parts[0]!] ?? (parts.at(-1) === 'check' ? 'check' : null)
}

/** Check scripts of a package.json, quick ones first. */
export function selectChecks(root: string, manifest: Manifest): Check[] {
  return Object.entries(manifest.scripts ?? {})
    .flatMap(([name, body]) => {
      const kind = kindOf(name)
      return kind && typeof body === 'string' && !UNSAFE_BODY.test(body) ? [{ root, name, body, kind }] : []
    })
    .sort((a, b) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind))
    .map(({ root, name, body }) => ({ root, name, body }))
}

export const checkLabel = ({ root, name }: { root: string; name: string }) => (root === '.' ? name : `${root}: ${name}`)

const INSTALL: Record<PackageManager, string[]> = {
  pnpm: ['install', '--frozen-lockfile'],
  npm: ['ci'],
  yarn: ['install', '--frozen-lockfile', '--non-interactive'],
}

const PROBE_TIMEOUT = 15_000
/** Like the agent's sandbox on macOS, which hides the system's certificate service. Some versions of pnpm cannot connect without it. */
const NO_CERTIFICATE_SERVICE = ['-p', '(version 1)(allow default)(deny mach-lookup (global-name "com.apple.trustd") (global-name "com.apple.trustd.agent"))']

/** Installs and runs scripts in `dir`, the project's folder in the worktree. */
export async function openPackages(dir: string, roots: InstallRoot[], log: Log, signal?: AbortSignal) {
  const env = cleanEnv({
    CI: '1', FORCE_COLOR: '0', NO_COLOR: '1', COREPACK_ENABLE_DOWNLOAD_PROMPT: '0',
    // Installing a hook manager would change the git config shared with the user's checkout.
    HUSKY: '0', LEFTHOOK: '0', SKIP_INSTALL_SIMPLE_GIT_HOOKS: '1',
    // Turbo would otherwise share the cache folder of the user's checkout.
    TURBO_CACHE_DIR: join(dir, 'node_modules', '.cache', 'turbo'),
  })
  const start = (root: string, command: string, args: string[], timeout: number, more: NodeJS.ProcessEnv = {}) =>
    run(command, args, { cwd: join(dir, root), env: { ...env, ...more }, timeout, log, signal, sweep: true })

  /** The installed version if it suits the project, otherwise Corepack's. */
  async function command({ path, pm, manifest }: InstallRoot): Promise<string[]> {
    const version = async (cmd: string, args: string[]) => {
      const result = await start(path, cmd, [...args, '--version'], 3 * MINUTE).catch(() => null)
      signal?.throwIfAborted()
      return result?.code === 0 ? result.stdout.trim() : null
    }
    const wanted = manifest.packageManager?.match(new RegExp(`^${pm}@([^+]+)`))?.[1]
    const installed = await version(pm, [])
    if (installed && (!wanted || installed === wanted)) return [pm]
    if (await version('corepack', [pm])) return ['corepack', pm]
    if (installed) return [pm]
    throw new Error(`${pm} is not installed`)
  }
  const commands = new Map<string, string[]>()
  for (const root of roots) commands.set(root.path, await command(root))
  const pm = (root: string, args: string[], timeout: number) => {
    const [cmd, ...first] = commands.get(root)!
    return start(root, cmd!, [...first, ...args], timeout)
  }

  return {
    commands,

    /** Asks the registry for a small package the way the agent will have to. Resolves to an error text, or null if every package manager can. */
    async registryProblem(): Promise<string | null> {
      for (const { path, pm: name } of roots) {
        const [cmd, ...first] = commands.get(path)!
        const args = [...first, name === 'yarn' ? 'info' : 'view', 'is-number', 'version']
        // The agent does not get the user's npm settings either.
        const ask = (command: string, list: string[]) => start(path, command, list, PROBE_TIMEOUT, { NPM_CONFIG_USERCONFIG: '/dev/null' })
        const sandboxed = process.platform === 'darwin'
        const result = await (sandboxed ? ask('/usr/bin/sandbox-exec', [...NO_CERTIFICATE_SERVICE, cmd!, ...args]) : ask(cmd!, args))
        if (result.code === 0 && !result.timedOut) continue
        const plain = sandboxed ? await ask(cmd!, args) : result
        const place = path === '.' ? '' : ` (${path})`
        if (plain.code === 0 && !plain.timedOut) {
          const version = (await start(path, cmd!, [...first, '--version'], PROBE_TIMEOUT)).stdout.trim()
          return `${name} ${version}${place} cannot reach the npm registry inside the sandbox of Claude Code, so nothing could be updated. `
            + `Update ${name} in this project${name === 'pnpm' ? ' ("pnpm self-update")' : ''}, push that to the default branch and try again.`
        }
        return `${name}${place} cannot reach the npm registry: ${plain.timedOut ? `no answer in ${PROBE_TIMEOUT / 1000} s` : lastLines(plain.output) || `exit code ${plain.code}`}`
      }
      return null
    },

    /** Installs exactly what the lockfiles say. Resolves to an error text, or null if all went well. */
    async install(onRoot: (label: string) => void): Promise<string | null> {
      for (const root of roots) {
        const label = [...commands.get(root.path)!, ...INSTALL[root.pm]].join(' ') + (root.path === '.' ? '' : ` (${root.path})`)
        onRoot(label)
        const { code, timedOut, output } = await pm(root.path, INSTALL[root.pm], 15 * MINUTE)
        if (code !== 0) return `"${label}" ${timedOut ? 'did not finish in 15 min' : 'failed'}:\n${lastLines(output, 40)}`
      }
      return null
    },

    async check(check: Check): Promise<CheckRun> {
      const { root, name, body } = check
      const timeout = (kindOf(name) === 'e2e' ? 30 : 15) * MINUTE
      const manifest = await readFile(join(dir, root, 'package.json'), 'utf8').then((t) => JSON.parse(t) as Manifest).catch(() => null)
      // A script that was changed or removed since is no proof, so the original command runs.
      const result = manifest?.scripts?.[name] === body
        ? await pm(root, ['run', name], timeout)
        : await start(root, 'sh', ['-c', body], timeout, { PATH: [join(dir, root, 'node_modules', '.bin'), env.PATH].join(delimiter) })
      const state = result.timedOut ? 'timed out' : result.code === 0 ? 'passed' : 'failed'
      return { ...check, state, output: result.output.slice(-8000) }
    },

    /** Folders outside the project where the package managers must be able to write. */
    async caches(): Promise<string[]> {
      const ask = { pnpm: ['store', 'path'], npm: ['config', 'get', 'cache'], yarn: ['cache', 'dir'] }
      const found = await Promise.all(roots.map(async (root) => (await pm(root.path, ask[root.pm], MINUTE)).stdout.trim()))
      // pnpm keeps a folder per store version, and the version the project uses may have another one.
      return [...new Set(found.filter((path) => posix.isAbsolute(path) && !path.includes('\n')).map((path) => path.replace(/\/v\d+$/, '')))]
    },
  }
}
export type Packages = Awaited<ReturnType<typeof openPackages>>

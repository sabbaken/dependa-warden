import { randomUUID } from 'node:crypto'
import { existsSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { cleanEnv, lastLines, MINUTE, run, type Log } from './process.ts'
import type { AgentSummary } from './types.ts'

const text = { type: 'string' }
const listOf = (properties: Record<string, unknown>) =>
  ({ type: 'array', items: { type: 'object', properties, required: Object.keys(properties), additionalProperties: false } })
const SCHEMA = {
  type: 'object',
  properties: {
    codeChanges: listOf({ file: text, change: text, reason: text }),
    reviewerNotes: { type: 'array', items: text },
    notDone: listOf({ package: text, reason: text }),
    blocked: text,
  },
  required: ['codeChanges', 'reviewerNotes', 'notDone', 'blocked'],
  additionalProperties: false,
}

/** The agent gave up on the whole project, because something outside its task is broken. */
export class AgentBlocked extends Error {}

export interface AgentOptions {
  /** The project's folder in the worktree. */
  dir: string
  /** The .git folder shared with the user's checkout. */
  commonDir: string
  /** Package manager commands, such as "pnpm" or "corepack pnpm". */
  commands: string[]
  /** Folders outside the project that package managers write to. */
  caches: string[]
  log: Log
  signal?: AbortSignal | undefined
}

/** Claude Code may edit files in the project and run package managers there. Everything else is refused, nothing asks. */
export function agentArgs({ dir, commonDir, commands, caches }: AgentOptions): string[] {
  const settings = {
    disableAllHooks: true,
    // The system enforces what command patterns cannot: no writes outside the project, no hosts but the registry.
    sandbox: {
      enabled: true,
      failIfUnavailable: true,
      autoAllowBashIfSandboxed: false,
      allowUnsandboxedCommands: false,
      filesystem: {
        allowWrite: [
          ...caches, ...['Library/Caches/pnpm', '.cache/pnpm', '.cache/node'].map((path) => join(homedir(), path)),
          `/tmp/pnpm-store-operation-locks-${process.getuid?.()}`, // pnpm 12 ignores TMPDIR for these
        ].flatMap((path) => (existsSync(path) ? [realpathSync(path)] : [])),
        // The file ".git" says where that folder is.
        denyWrite: [commonDir, join(dir, '.git')],
      },
      // The registry is reachable, so a publish token must not be.
      credentials: { files: ['~/.npmrc', '~/.config/gh'].map((path) => ({ path, mode: 'deny' })) },
      network: { allowedDomains: ['registry.npmjs.org', 'registry.yarnpkg.com'] },
    },
  }
  const rules = (list: string[]) => list.map((command) => `Bash(${command} *)`)
  return [
    '-p', '--output-format', 'stream-json', '--verbose', '--json-schema', JSON.stringify(SCHEMA),
    '--permission-mode', 'acceptEdits', '--permission-prompts', 'none',
    // Project settings bring its CLAUDE.md or AGENTS.md; the user's own rules, plugins and servers stay out.
    '--setting-sources', 'project', '--settings', JSON.stringify(settings),
    '--strict-mcp-config', '--no-chrome', '--disable-slash-commands',
    '--tools', 'Bash', 'Read', 'Edit', 'Write', 'Glob', 'Grep',
    '--allowedTools', ...rules([...new Set([...commands, 'npm', 'npx', 'node'])]),
    '--disallowedTools', ...rules(['git push', 'git commit', 'gh', 'claude', 'npm publish', 'pnpm publish', 'yarn publish']), 'mcp__*',
  ]
}

interface Event {
  type: string
  subtype?: string
  is_error?: boolean
  result?: string
  structured_output?: unknown
  message?: { content?: { type: string; text?: string; name?: string; input?: Record<string, unknown> }[] }
}

/** What the agent is doing, for one line on the screen; null if the event says nothing about it. */
export function describe(event: Event, dir: string): string | null {
  if (event.type === 'system' && event.subtype === 'api_retry') return 'Waiting for the Claude service…'
  if (event.type !== 'assistant' || !Array.isArray(event.message?.content)) return null
  const block = event.message.content.findLast((b) => b.type === 'tool_use' || (b.type === 'text' && b.text?.trim()))
  if (!block) return null
  if (block.type === 'text') return block.text!.trim().split('\n')[0]!
  if (block.name === 'StructuredOutput') return 'Writing the summary'
  const input = block.input ?? {}
  const what = input.command ?? input.file_path ?? input.pattern ?? ''
  const short = String(what).replaceAll(`${dir}/`, '').split('\n')[0]!
  return block.name === 'Bash' ? `$ ${short}` : `${block.name} ${short}`.trim()
}

const strings = (value: unknown) => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [])
function objects<K extends string>(value: unknown, ...keys: K[]): Record<K, string>[] {
  if (!Array.isArray(value)) return []
  return value.filter((v) => v && typeof v === 'object').map((v) =>
    Object.fromEntries(keys.map((k) => [k, typeof v[k] === 'string' ? v[k] : ''])) as Record<K, string>)
}
export function readSummary(value: unknown): AgentSummary {
  const v = (value ?? {}) as Record<string, unknown>
  return {
    codeChanges: objects(v.codeChanges, 'file', 'change', 'reason'),
    reviewerNotes: strings(v.reviewerNotes),
    notDone: objects(v.notDone, 'package', 'reason'),
  }
}

/** One Claude Code session. Each call to `work` continues it with a new message. */
export function openAgent(options: AgentOptions) {
  const session = randomUUID()
  let started = false
  // Also for programs the agent starts: no key for GitHub and no address to push to.
  const count = Number(process.env.GIT_CONFIG_COUNT) || 0
  const env = cleanEnv({
    NPM_CONFIG_USERCONFIG: '/dev/null', GH_TOKEN: 'disabled', GITHUB_TOKEN: 'disabled', GIT_TERMINAL_PROMPT: '0',
    GIT_CONFIG_COUNT: String(count + 1), [`GIT_CONFIG_KEY_${count}`]: 'remote.origin.pushurl', [`GIT_CONFIG_VALUE_${count}`]: 'disabled:',
    HUSKY: '0', LEFTHOOK: '0', SKIP_INSTALL_SIMPLE_GIT_HOOKS: '1', COREPACK_ENABLE_DOWNLOAD_PROMPT: '0', NO_COLOR: '1',
    TURBO_CACHE_DIR: join(options.dir, 'node_modules', '.cache', 'turbo'),
    // pnpm would ask before it replaces node_modules; the second name is for pnpm 11 and later.
    npm_config_confirm_modules_purge: 'false', pnpm_config_confirm_modules_purge: 'false',
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1', CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: '1', BASH_DEFAULT_TIMEOUT_MS: String(10 * MINUTE),
  })
  delete env.CI // with it, package managers refuse to change a lockfile

  return {
    async work(prompt: string, onActivity: (detail: string) => void): Promise<AgentSummary> {
      const { dir, log, signal } = options
      let last: Event | null = null
      log.write(`\n[prompt]\n${prompt}\n`)
      const { code, timedOut, output } = await run('claude', [...agentArgs(options), started ? '--resume' : '--session-id', session], {
        cwd: dir, env, timeout: 60 * MINUTE, log, input: prompt, signal,
        onLine(line) {
          let event: Event
          try { event = JSON.parse(line) as Event } catch { return }
          if (event?.type === 'result') last = event
          const detail = event && describe(event, dir)
          if (detail) onActivity(detail)
        },
      })
      started = true
      const result = last as Event | null
      if (timedOut) throw new Error('Claude Code did not finish in 60 min')
      if (code !== 0 || !result || result.is_error || result.subtype !== 'success') {
        const why = result?.result || result?.subtype || lastLines(output.split('\n').filter((l) => !l.startsWith('{')).join('\n')) || `exit code ${code}`
        throw new Error(`Claude Code stopped: ${why}`)
      }
      const { blocked } = (result.structured_output ?? {}) as { blocked?: unknown }
      if (typeof blocked === 'string' && blocked.trim()) throw new AgentBlocked(`Claude Code could not go on: ${blocked.trim().slice(0, 1000)}`)
      return readSummary(result.structured_output)
    },
  }
}

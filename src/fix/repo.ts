import { existsSync } from 'node:fs'
import { mkdir, readFile, realpath, rm, statfs } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { HOME, type Project } from '../store.ts'
import { cleanEnv, MINUTE, must, run, type Log } from './process.ts'
import type { Scope } from './scope.ts'
import type { Goal } from './types.ts'

/** A copy of a project with its packages and build results can take more than 1 GB, and a full disk harms every program. */
const MIN_FREE = 2e9

/** An open pull request stops only updates with the same goal. */
export const BRANCH_PREFIX: Record<Goal, string> = { safe: 'dependa-warden/security-', latest: 'dependa-warden/latest-' }
/** The part of the branch name for one package, such as "@types+node-"; "" for all. The name is untrusted. */
const branchPart = (name: string | null) => (name ? `${name.replaceAll('/', '+').replace(/[^\w@+.-]|\.(?=\.)/g, '_')}-` : '')

/** Whether an open pull request already does this work: the common one stops everything, one for a package stops that package and the common one. */
export function isSameWork(branch: string, goal: Goal, name: string | null): boolean {
  if (!branch.startsWith(BRANCH_PREFIX[goal])) return false
  const rest = branch.slice(BRANCH_PREFIX[goal].length)
  return !name || /^\d+$/.test(rest) || (rest.startsWith(branchPart(name)) && /^\d+$/.test(rest.slice(branchPart(name).length)))
}

/** Files whose change is the point of an update, never a by-product of a build. */
const DEPENDENCY_FILE = /(^|\/)(package\.json|package-lock\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|yarn\.lock)$/

export interface Target {
  /** "owner/name" on github.com. */
  slug: string
  defaultBranch: string
  /** Folder of the project inside the repository, "" for its root. */
  prefix: string
}

export function parseGitHub(url: string): string | null {
  const match = url.trim().match(/^(?:https?:\/\/(?:[^@/]+@)?github\.com\/|(?:ssh:\/\/)?(?:[^@/]+@)?(?:ssh\.)?github\.com(?::\d+)?[:/])([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i)
  return match ? `${match[1]}/${match[2]}` : null
}

/** The default branch and its newest commit, from "git ls-remote --symref origin HEAD". */
export function parseHead(output: string): { branch: string; commit: string } | null {
  const branch = output.match(/^ref: refs\/heads\/(\S+)\tHEAD$/m)?.[1]
  const commit = output.match(/^([0-9a-f]{40,64})\tHEAD$/m)?.[1]
  return branch && commit ? { branch, commit } : null
}

export const NO_HOOKS = ['-c', 'core.hooksPath=/dev/null']

/** An environment in which git and gh fail instead of asking for a password. */
export async function gitEnv(cwd: string, log: Log, signal?: AbortSignal): Promise<NodeJS.ProcessEnv> {
  const env = cleanEnv({
    GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '', SSH_ASKPASS: '', SSH_ASKPASS_REQUIRE: 'never', GCM_INTERACTIVE: 'never',
    GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', NO_COLOR: '1',
  })
  const ssh = env.GIT_SSH_COMMAND || (await run('git', ['config', '--get', 'core.sshCommand'], { cwd, env, timeout: MINUTE, log, signal })).stdout.trim()
  env.GIT_SSH_COMMAND = `${ssh || 'ssh'} -o BatchMode=yes`
  return env
}

type GitOptions = { cwd?: string; hooks?: boolean; timeout?: number; signal?: AbortSignal | undefined; input?: string }

/** Git and GitHub work for one project. All changes happen in a new worktree on a new branch. */
export async function openRepo(project: Project, { goal, package: only }: Scope, log: Log, signal?: AbortSignal) {
  const env = await gitEnv(project.path, log, signal)
  const git = (args: string[], { cwd = project.path, hooks = false, timeout = 5 * MINUTE, ...rest }: GitOptions = {}) =>
    must('git', [...(hooks ? [] : NO_HOOKS), ...args], { cwd, env, timeout, log, signal, ...rest })
  const gh = (args: string[], options: { input?: string; signal?: AbortSignal | undefined } = {}) =>
    must('gh', args, { cwd: project.path, env, timeout: 2 * MINUTE, log, signal, ...options })
  const config = async (key: string) =>
    (await run('git', ['config', '--get', key], { cwd: project.path, env, timeout: MINUTE, log, signal })).stdout.trim()

  const name = new Date().toISOString().replace(/\D/g, '').slice(0, 17)
  const branch = BRANCH_PREFIX[goal] + branchPart(only) + name
  let worktree = ''
  let base = ''
  let link = ''
  const at = async (args: string[], options: GitOptions = {}) => {
    // With another address in ".git", git would work on another repository, such as the user's checkout.
    if (await readFile(join(worktree, '.git'), 'utf8').catch(() => '') !== link) throw new Error('the file ".git" of the worktree was changed')
    return git(args, { cwd: worktree, ...options })
  }
  const list = async (args: string[]) => (await at([...args, '-z'])).split('\0').filter(Boolean)
  const undoUnstaged = async () => {
    await at(['checkout', '-q', '--', '.'])
    await at(['clean', '-fdq', '-e', 'node_modules'])
  }

  return {
    branch,
    git: at,
    get worktree() { return worktree },
    get base() { return base },

    /** Finds out what could stop the pull request at the end. `existing` is an open one from an earlier run. */
    async preflight(): Promise<Target & { existing: string | null }> {
      // The configured address first: "insteadOf" rules may hide GitHub in the effective one.
      const slug = parseGitHub(await config('remote.origin.url')) ?? parseGitHub(await git(['remote', 'get-url', 'origin']))
      if (!slug) throw new Error('the remote "origin" is not a github.com repository')
      const pushUrl = await config('remote.origin.pushurl')
      if (pushUrl && parseGitHub(pushUrl) !== slug) throw new Error('the remote "origin" pushes to another address than it fetches from')
      await gh(['auth', 'status', '--active', '--hostname', 'github.com']).catch((error: Error) => {
        signal?.throwIfAborted()
        throw new Error(/cannot run/.test(error.message) ? 'the GitHub CLI "gh" is not installed' : `not logged in to GitHub, run "gh auth login" (${error.message})`)
      })
      const info = JSON.parse(await gh(['repo', 'view', `github.com/${slug}`, '--json', 'viewerPermission,isArchived'])) as
        { viewerPermission: string; isArchived: boolean }
      if (info.isArchived) throw new Error(`${slug} is archived on GitHub`)
      if (!['ADMIN', 'MAINTAIN', 'WRITE'].includes(info.viewerPermission)) throw new Error(`no permission to push to ${slug}`)
      const open = JSON.parse(await gh([
        'pr', 'list', '-R', `github.com/${slug}`, '--state', 'open', '--limit', '1000', '--json', 'url,headRefName,isCrossRepository',
      ])) as { url: string; headRefName: string; isCrossRepository: boolean }[]
      const existing = open.find((pr) => isSameWork(pr.headRefName, goal, only) && !pr.isCrossRepository)?.url ?? null
      const defaultBranch = parseHead(await git(['ls-remote', '--symref', 'origin', 'HEAD']))?.branch
      if (!defaultBranch) throw new Error('cannot read the default branch of "origin"')
      return { slug, defaultBranch, prefix: (await git(['rev-parse', '--show-prefix'])).trim(), existing }
    },

    async createWorktree({ defaultBranch, prefix }: Target): Promise<string> {
      const parent = resolve(HOME, 'worktrees')
      await mkdir(parent, { recursive: true })
      const { bavail, bsize } = await statfs(parent)
      if (bavail * bsize < MIN_FREE) {
        throw new Error(`only ${(bavail * bsize / 1e9).toFixed(1)} GB is free on the disk, a copy of the project with its packages needs ${MIN_FREE / 1e9} GB`)
      }
      const remote = `refs/remotes/origin/${defaultBranch}`
      await git(['fetch', '--no-tags', '--no-write-fetch-head', 'origin', `+refs/heads/${defaultBranch}:${remote}`])
      worktree = join(await realpath(parent), `${basename(project.name)}-${name}`)
      await git(['worktree', 'add', '--no-track', '-b', branch, worktree, remote])
      link = await readFile(join(worktree, '.git'), 'utf8')
      base = (await at(['rev-parse', 'HEAD'])).trim()
      const dir = join(worktree, prefix)
      if (!existsSync(dir)) throw new Error(`the folder ${prefix} is not on the branch ${defaultBranch}`)
      return dir
    },

    /** Where git keeps the data shared with the user's checkout. */
    commonDir: async () => realpath(resolve(worktree, (await at(['rev-parse', '--git-common-dir'])).trim())),

    /** Undoes what the checks changed before the agent starts. Returns those files. */
    async undoGenerated(): Promise<string[]> {
      const files = [...await list(['diff', '--name-only']), ...await list(['ls-files', '--others', '--exclude-standard'])]
        .filter((f) => !f.split('/').includes('node_modules'))
      await undoUnstaged()
      return files
    },

    /** Stages the agent's work as one change against the base, whatever it did to git. Returns the tree. */
    async stage(generated: string[]): Promise<string> {
      await at(['symbolic-ref', 'HEAD', `refs/heads/${branch}`])
      await at(['reset', '-q', base])
      await at(['add', '-A', '--', '.', ':(exclude,glob)**/node_modules/**'])
      const byProducts = new Set(generated.filter((f) => !DEPENDENCY_FILE.test(f)))
      const undo = (await list(['diff', '--cached', '--name-only', '--no-renames'])).filter((f) => byProducts.has(f))
      if (undo.length) await at(['--literal-pathspecs', 'reset', '-q', base, '--', ...undo])
      await undoUnstaged()
      return (await at(['write-tree'])).trim()
    },
    undoUnstaged,

    changedFiles: () => list(['diff', '--cached', '--name-only', '--no-renames', base]),
    /** A file before and after the change; "" where it does not exist. */
    versions: async (file: string) => [
      (await run('git', ['show', `${base}:${file}`], { cwd: worktree, env, timeout: MINUTE, log, signal })).stdout,
      await readFile(join(worktree, file), 'utf8').catch(() => ''),
    ] as const,

    async commit(message: string) {
      await at(['commit', '-q', '-F', '-'], { hooks: true, input: message, timeout: 15 * MINUTE })
    },

    /** Pushes the branch and opens the pull request. Not interruptible: a stop halfway would leave a branch on GitHub. */
    async publish({ slug, defaultBranch }: Target, title: string, body: string, draft: boolean): Promise<{ url: string; draft: boolean }> {
      const ref = `refs/heads/${branch}`
      await at(['push', '--no-follow-tags', '--recurse-submodules=no', 'origin', `${ref}:${ref}`], { hooks: true, timeout: 20 * MINUTE, signal: undefined })
      const create = async (asDraft: boolean, text: string) => {
        const out = await gh([
          'pr', 'create', '-R', `github.com/${slug}`, '--base', defaultBranch, '--head', branch, '--title', text, '--body-file', '-',
          ...(asDraft ? ['--draft'] : []),
        ], { input: body, signal: undefined })
        const url = out.match(/https:\/\/\S+\/pull\/\d+/)?.[0]
        if (!url) throw new Error(`gh did not print the address of the pull request: ${out.trim()}`)
        return { url, draft: asDraft }
      }
      try {
        return await create(draft, title).catch((error: Error) => {
          // Private repositories on the free plan have no drafts; the title has to say it there.
          if (draft && /draft pull requests are not supported/i.test(error.message)) return create(false, `[Not ready] ${title}`)
          throw error
        })
      } catch (error) {
        throw new Error(`the branch ${branch} is on GitHub, but the pull request could not be opened: ${(error as Error).message}`)
      }
    },

    hasWork: async () => Boolean(worktree && existsSync(worktree)) &&
      ((await at(['status', '--porcelain'], { signal: undefined })) !== '' || (await at(['rev-parse', 'HEAD'], { signal: undefined })).trim() !== base),

    /** Removes ignored files, which are installed packages and build results. A kept worktree would hold gigabytes of them. */
    shrink: () => at(['clean', '-fdXq'], { signal: undefined }),

    async cleanup() {
      if (!worktree) return
      await git(['worktree', 'remove', '--force', '--force', worktree], { signal: undefined }).catch(async () => {
        await rm(worktree, { recursive: true, force: true, maxRetries: 3 })
        // Not "prune", which would also forget other worktrees, such as one on a disk that is not connected.
        await git(['worktree', 'remove', '--force', '--force', worktree], { signal: undefined }).catch(() => {}) // git may not know it
      })
      await git(['branch', '-D', branch], { signal: undefined })
    },
  }
}
export type Repo = Awaited<ReturnType<typeof openRepo>>

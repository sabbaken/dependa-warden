import { existsSync } from 'node:fs'
import { audit, type AuditResult } from './audit.ts'
import type { Source } from './detect.ts'
import { MINUTE, must, type Log } from './fix/process.ts'
import { gitEnv, NO_HOOKS, parseHead } from './fix/repo.ts'
import type { Project } from './store.ts'

const NO_LOG: Log = { path: '', write() {}, close: async () => {} }

/** Audits the newest commit of the default branch of "origin", whatever is checked out in the project's folder.
 *  Files are read from git's own data, so the folder, its branches and its index stay as they are.
 *  Rejects if the newest commit cannot be fetched: an older state must not be taken for the current one. */
export async function auditLatest(project: Project, signal?: AbortSignal): Promise<AuditResult> {
  const cwd = project.path
  if (!existsSync(cwd)) throw new Error(`folder not found: ${cwd}`)
  const env = await gitEnv(cwd, NO_LOG, signal)
  const git = (...args: string[]) => must('git', [...NO_HOOKS, ...args], { cwd, env, timeout: 5 * MINUTE, log: NO_LOG, signal })

  const newest = async () => {
    const head = parseHead(await git('ls-remote', '--symref', 'origin', 'HEAD'))
    if (!head) throw new Error('cannot read the default branch of "origin"')
    // By commit, not by branch: no refs are written, so projects in one repository can be fetched at the same time.
    await git('fetch', '--no-tags', '--no-write-fetch-head', '--no-recurse-submodules', 'origin', head.commit)
    return head
  }
  const head = await newest().catch((error: Error) => {
    signal?.throwIfAborted()
    throw new Error(`cannot get the latest version from "origin": ${error.message}`)
  })

  const source: Source = {
    // Relative to the project's folder, which may be a part of the repository.
    list: async () => (await git('ls-tree', '-r', '-z', '--name-only', head.commit)).split('\0').filter(Boolean),
    read: (file) => git('cat-file', 'blob', `${head.commit}:./${file}`),
  }
  return { ...await audit(project, source), source: head }
}

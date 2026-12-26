import { existsSync } from 'node:fs'
import { audit as auditProject } from '../audit.ts'
import { detect } from '../detect.ts'
import { HOME, type Project } from '../store.ts'
import { openAgent } from './agent.ts'
import { checkLabel, openPackages, selectChecks, type CheckRun } from './checks.ts'
import { compare, findReviewFirst, isSkipped, readInstalled, remainingOf, type Snapshot } from './compare.ts'
import { cleanEnv, MINUTE, openLog, run, type Log } from './process.ts'
import { firstPrompt, nextPrompt } from './prompt.ts'
import { commitMessage, pullRequestBody, pullRequestTitle } from './pull-request.ts'
import { openRepo, type Repo } from './repo.ts'
import type { AgentSummary, FixOutcome, FixProgress, FixReport, Step } from './types.ts'

export const MAX_ROUNDS = 3

export interface FixOptions {
  onProgress?: (progress: FixProgress) => void
  /** Stops all programs and removes the worktree; the promise then rejects. Has no effect once the branch is being pushed. */
  signal?: AbortSignal
  /** What the user tells the agent for this run, such as packages to leave alone. */
  note?: string
}

type Ending = FixOutcome extends infer O ? (O extends FixOutcome ? Omit<O, 'project' | 'log' | 'leftover'> : never) : never
type Report = (step: Step, detail: string, round?: number) => void

/** Updates the project's vulnerable dependencies in a separate worktree and opens a pull request. Prints nothing.
 *  Rejects only when aborted, with the reason of the signal or with an error if the worktree could not be removed.
 *  Wait for that before leaving the program, or the worktree stays behind. */
export async function fixProject(project: Project, { onProgress = () => {}, signal, note = '' }: FixOptions = {}): Promise<FixOutcome> {
  signal?.throwIfAborted()
  let step = 'preflight' as Step
  let log: Log | null = null
  let repo: Repo | null = null
  let leftover = null as string | null
  const report: Report = (now, detail, round) => {
    step = now
    log?.write(`\n== ${now}${round ? ` ${round}` : ''}: ${detail}\n`)
    onProgress({ project, step: now, ...(round ? { round } : {}), detail })
  }
  const cleanup = async () => {
    report('cleanup', 'Removing the worktree')
    await repo?.cleanup().catch((error: Error) => {
      log?.write(`\ncleanup failed: ${error.message}\n`)
      if (existsSync(repo!.worktree)) leftover = repo!.worktree
    })
  }
  let ending: Ending
  try {
    report('preflight', 'Checking git, GitHub and Claude')
    log = await openLog(project.name)
    repo = await openRepo(project, log, signal)
    ending = await work(project, repo, log, report, note.trim(), signal)
    await cleanup()
  } catch (error) {
    // A push that began before the stop may have left a branch on GitHub, so its failure is an outcome to report.
    if (signal?.aborted && (step !== 'publish' || error === signal.reason)) {
      await cleanup()
      await log?.close()
      throw leftover ? new Error(`could not remove the unfinished copy in ${leftover}`) : signal.reason
    }
    const failedAt = step
    const keep = (failedAt === 'agent' || failedAt === 'verify' || failedAt === 'publish') && (await repo?.hasWork().catch(() => true))
    log?.write(`\nfailed: ${(error as Error).stack}\n`)
    if (!keep) await cleanup()
    else await repo!.shrink().catch((e: Error) => log?.write(`\nshrink failed: ${e.message}\n`))
    ending = {
      status: 'failed', step: failedAt, error: (error as Error).message,
      worktree: keep ? repo!.worktree : null, branch: keep ? repo!.branch : null,
    }
  }
  log?.write(`\n== ${ending.status}\n`)
  await log?.close()
  return { project, log: log?.path ?? null, leftover, ...ending }
}

async function work(project: Project, repo: Repo, log: Log, report: Report, note: string, signal?: AbortSignal): Promise<Ending> {
  const target = await repo.preflight()
  if (target.existing) return { status: 'existing', url: target.existing }
  await checkClaude(project, log, signal)

  report('worktree', `Getting ${target.defaultBranch} from GitHub`)
  const dir = await repo.createWorktree(target)

  const look = async (): Promise<Snapshot> => {
    const [audit, installed] = await Promise.all([auditProject({ name: project.name, path: dir }), readInstalled(dir)])
    signal?.throwIfAborted()
    return { audit: { ...audit, warnings: [...new Set(audit.warnings)] }, installed }
  }
  report('audit', 'Looking for vulnerable dependencies')
  const before = await look()
  const { vulnerabilities, warnings } = before.audit
  if (!vulnerabilities.some((v) => v.fix)) {
    return {
      status: 'nothing', reason: vulnerabilities.length ? 'no-safe-versions' : 'no-vulnerabilities',
      message: vulnerabilities.length ? 'No safe versions exist yet for the vulnerable dependencies.' : 'No known vulnerabilities.',
      remaining: remainingOf(before.audit), warnings,
    }
  }

  report('install', 'Preparing the package manager')
  const audited = new Set(before.audit.roots.map((r) => r.path))
  const roots = (await detect(dir)).roots.filter((r) => audited.has(r.path))
    .map(({ path, pm, manifests }) => ({ path, pm, manifest: manifests.get('.') ?? {} }))
  const packages = await openPackages(dir, roots, log, signal)
  const broken = await packages.install((detail) => report('install', detail))
  if (broken) throw new Error(broken)

  const checks = roots.flatMap((r) => selectChecks(r.path, r.manifest))
  const baseline: CheckRun[] = []
  for (const [i, check] of checks.entries()) {
    report('baseline', `${checkLabel(check)} (${i + 1} of ${checks.length})`)
    baseline.push(await packages.check(check))
  }
  const generated = await repo.undoGenerated()

  const agent = openAgent({
    dir, commonDir: await repo.commonDir(), caches: await packages.caches(), log, signal,
    commands: [...packages.commands.values()].map((c) => c.join(' ')),
  })
  let prompt = firstPrompt(vulnerabilities, baseline, packages.commands, note)
  let tree = (await repo.git(['rev-parse', 'HEAD^{tree}'])).trim()
  let summary: AgentSummary = { codeChanges: [], reviewerNotes: [], notDone: [] }
  let stopped = ''
  let verified: { after: Snapshot; install: string | null; runs: CheckRun[] } | null = null

  for (let round = 1; round <= MAX_ROUNDS; round++) {
    report('agent', round === 1 ? 'Claude Code is reading the project' : 'Claude Code is repairing problems', round)
    try {
      summary = await agent.work(prompt, (detail) => report('agent', detail, round))
    } catch (error) {
      // An earlier round may have been verified, and its work is still staged.
      if (signal?.aborted || !verified || verified.install || !compare(before, verified.after, summary).fixed.length) throw error
      log.write(`\nround ${round} failed, using the round before: ${(error as Error).message}\n`)
      stopped = 'Claude Code stopped before it had repaired everything.'
      await repo.undoUnstaged()
      break
    }
    report('verify', 'Reading the changes', round)
    const next = await repo.stage(generated)
    if (next === tree) break // nothing new to verify
    tree = next

    const install = await packages.install((detail) => report('verify', detail, round))
    const runs: CheckRun[] = []
    for (const [i, check] of checks.entries()) {
      if (!install) report('verify', `${checkLabel(check)} (${i + 1} of ${checks.length})`, round)
      runs.push(install ? { ...check, state: 'not run', output: '' } : await packages.check(check))
    }
    await repo.undoUnstaged()
    report('verify', 'Auditing again', round)
    const after = await look()
    verified = { after, install, runs }

    const regressions = install ? [] : runs.filter((c, i) => baseline[i]!.state === 'passed' && c.state !== 'passed')
    const remaining = compare(before, after, summary).remaining.filter((r) => r.fix && !isSkipped(summary, r))
    if (!install && !regressions.length && !remaining.length) break
    prompt = nextPrompt({ install, regressions, remaining }, note)
  }

  const result = verified && compare(before, verified.after, summary)
  if (!verified || !result?.fixed.length) {
    const reasons = summary.notDone.map((n) => `${n.package}: ${n.reason}`).join('; ')
    return {
      status: 'nothing', reason: 'no-improvement', warnings: verified?.after.audit.warnings ?? warnings,
      message: `No vulnerability was removed. ${reasons || 'The agent gave no reason, see the log.'}`,
      remaining: result?.remaining ?? remainingOf(before.audit, summary),
    }
  }

  const { after, install, runs } = verified
  const newWarnings = after.audit.warnings.filter((w) => !warnings.includes(w))
  const fix: FixReport = {
    ...result, summary,
    checks: runs.map(({ root, name, state }, i) => ({ root, name, before: baseline[i]!.state, after: state })),
    draftReasons: [
      ...(stopped ? [stopped] : []),
      ...(install ? ['The install with a frozen lockfile fails, so no check could run.'] : []),
      ...(install ? [] : runs.flatMap((c, i) => (baseline[i]!.state === 'passed' && c.state !== 'passed'
        ? [`The check "${checkLabel(c)}" passed before the update; now: ${c.state}.`] : []))),
      ...(newWarnings.length ? ['The audit after the update is less complete than the one before it, see "Not fully audited".'] : []),
    ],
    reviewFirst: await findReviewFirst(await repo.changedFiles(), repo.versions),
    warnings: [...new Set([...warnings, ...newWarnings])],
  }

  report('publish', 'Opening the pull request')
  const body = pullRequestBody(fix, [dir, repo.worktree, project.path, HOME])
  log.write(`\n[pull request]\n${pullRequestTitle(fix)}\n\n${body}\n`)
  await repo.commit(commitMessage(fix))
  return { status: 'opened', ...(await repo.publish(target, pullRequestTitle(fix), body, fix.draftReasons.length > 0)), report: fix }
}

async function checkClaude(project: Project, log: Log, signal?: AbortSignal) {
  const options = { cwd: project.path, env: cleanEnv({}), timeout: MINUTE, log: { ...log, write: () => {} }, signal }
  const { code } = await run('claude', ['auth', 'status'], options).catch((error: Error) => {
    signal?.throwIfAborted()
    throw /cannot run/.test(error.message) ? new Error('Claude Code ("claude") is not installed') : error
  })
  if (code !== 0) throw new Error('Claude Code is not logged in, run "claude" once and log in')
}

/** Fixes projects strictly one after another, because e2e tests use fixed ports. A failure does not stop the rest. */
export async function fixProjects(
  projects: Project[], options: FixOptions & { onOutcome?: (outcome: FixOutcome) => void } = {},
): Promise<FixOutcome[]> {
  const outcomes: FixOutcome[] = []
  for (const project of projects) {
    const outcome = await fixProject(project, options)
    outcomes.push(outcome)
    options.onOutcome?.(outcome)
  }
  return outcomes
}

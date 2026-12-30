import { existsSync } from 'node:fs'
import { posix } from 'node:path'
import { audit as auditProject, isFixWaiting } from '../audit.ts'
import { detect } from '../detect.ts'
import { waitingIn } from '../report.ts'
import { HOME, type Project } from '../store.ts'
import { AgentBlocked, openAgent } from './agent.ts'
import { checkLabel, openPackages, selectChecks, type CheckRun } from './checks.ts'
import { breakingSteps, compare, compareUpgrade, findReviewFirst, isSkipped, readInstalled, remainingOf, type Snapshot } from './compare.ts'
import { cleanEnv, MINUTE, openLog, run, type Log } from './process.ts'
import { firstPrompt, nextPrompt } from './prompt.ts'
import { commitMessage, pullRequestBody, pullRequestTitle } from './pull-request.ts'
import { openRepo, type Repo } from './repo.ts'
import { isUnfinished, remainingIn, SKIPPED, targetNames, type Scope } from './scope.ts'
import type { AgentSummary, FixOutcome, FixProgress, FixReport, Goal, Step } from './types.ts'

export const MAX_ROUNDS = 3

export interface FixOptions {
  /** "safe" if not given. */
  goal?: Goal
  /** Update only this package, in its own pull request. */
  package?: string | null
  /** Leave packages whose new version may contain breaking changes. */
  skipBreaking?: boolean
  onProgress?: (progress: FixProgress) => void
  /** Stops all programs and removes the worktree; the promise then rejects. Has no effect once the branch is being pushed. */
  signal?: AbortSignal
  /** What the user tells the agent for this run, such as packages to leave alone. */
  note?: string
  /** Results of the checks before the change, by project and commit, so that several pull requests of a project need them only once. */
  baselines?: Map<string, Baseline>
  /** Projects in which nothing can be done in this run, with the error, so that their other pull requests fail at once. */
  blocked?: Map<string, string>
}
interface Baseline { runs: CheckRun[]; /** Files that the checks changed. */ generated: string[] }

type Ending = FixOutcome extends infer O ? (O extends FixOutcome ? Omit<O, 'project' | 'goal' | 'package' | 'log' | 'leftover'> : never) : never
type Report = (step: Step, detail: string, round?: number) => void

/** Updates the project's vulnerable dependencies, or upgrades its outdated ones, in a separate worktree and opens a pull request. Prints nothing.
 *  Rejects only when aborted, with the reason of the signal or with an error if the worktree could not be removed.
 *  Wait for that before leaving the program, or the worktree stays behind. */
export async function fixProject(project: Project, {
  goal = 'safe', package: only = null, skipBreaking = false, onProgress = () => {}, signal, note = '', baselines = new Map(), blocked = new Map(),
}: FixOptions = {}): Promise<FixOutcome> {
  const scope: Scope = { goal, package: only, skipBreaking }
  signal?.throwIfAborted()
  let step = 'preflight' as Step
  let log: Log | null = null
  let repo: Repo | null = null
  let leftover = null as string | null
  const report: Report = (now, detail, round) => {
    step = now
    log?.write(`\n== ${now}${round ? ` ${round}` : ''}: ${detail}\n`)
    onProgress({ project, package: only, step: now, ...(round ? { round } : {}), detail })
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
    repo = await openRepo(project, scope, log, signal)
    ending = await work(project, scope, repo, log, report, note.trim(), baselines, blocked, signal)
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
  return { project, goal, package: only, log: log?.path ?? null, leftover, ...ending }
}

async function work(
  project: Project, scope: Scope, repo: Repo, log: Log, report: Report, note: string, baselines: Map<string, Baseline>,
  blocked: Map<string, string>, signal?: AbortSignal,
): Promise<Ending> {
  const { goal, package: only, skipBreaking } = scope
  const known = blocked.get(project.path)
  if (known) throw new Error(known)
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
  report('audit', `Looking for ${goal === 'safe' ? 'vulnerable' : 'outdated'} dependencies`)
  const before = await look()
  const { vulnerabilities, warnings } = before.audit
  if (!targetNames(before.audit, scope).length) {
    const remaining = remainingIn(scope, remainingOf(before.audit))
    const skipped = skipBreaking && targetNames(before.audit, { ...scope, skipBreaking: false }).length > 0
    if (goal === 'latest') {
      const early = waitingIn(before.audit).some((o) => !only || o.name === only)
      return { status: 'nothing', reason: skipped ? 'skipped' : 'up-to-date', message: skipped ? SKIPPED : early ? 'The newer versions are too new for the minimum release age.' : only ? `No newer version of ${only}.` : 'No newer versions of the direct dependencies.', remaining, warnings }
    }
    return {
      status: 'nothing', reason: skipped ? 'skipped' : remaining.length ? 'no-safe-versions' : 'no-vulnerabilities',
      message: skipped ? SKIPPED : remaining.some(isFixWaiting) ? `The safe versions are too new for the minimum release age${remaining.every(isFixWaiting) ? '' : ', or do not exist yet'}.`
        : remaining.length ? 'No safe versions exist yet for the vulnerable dependencies.' : `No known vulnerabilities${only ? ` in ${only}` : ''}.`,
      remaining, warnings,
    }
  }

  report('install', 'Preparing the package manager')
  const audited = new Set(before.audit.roots.map((r) => r.path))
  const roots = (await detect(dir)).roots.filter((r) => audited.has(r.path))
    .map(({ path, pm, manifests }) => ({ path, pm, manifest: manifests.get('.') ?? {} }))
  const packages = await openPackages(dir, roots, log, signal)
  // Without the registry the agent would only wait for timeouts, so find out before the slow steps.
  report('install', 'Checking access to the npm registry')
  const problem = await packages.registryProblem()
  if (problem) {
    blocked.set(project.path, problem)
    throw new Error(problem)
  }
  const broken = await packages.install((detail) => report('install', detail))
  if (broken) throw new Error(broken)

  const checks = roots.flatMap((r) => selectChecks(r.path, r.manifest))
  const key = `${project.path} ${repo.base}`
  if (!baselines.has(key)) {
    const runs: CheckRun[] = []
    for (const [i, check] of checks.entries()) {
      report('baseline', `${checkLabel(check)} (${i + 1} of ${checks.length})`)
      runs.push(await packages.check(check))
    }
    baselines.set(key, { runs, generated: await repo.undoGenerated() })
  }
  const { runs: baseline, generated } = baselines.get(key)!
  await repo.undoGenerated() // the install alone can change files too

  const agent = openAgent({
    dir, commonDir: await repo.commonDir(), caches: await packages.caches(), log, signal,
    commands: [...packages.commands.values()].map((c) => c.join(' ')),
  })
  let prompt = firstPrompt(scope, before.audit, baseline, packages.commands, note)
  let tree = (await repo.git(['rev-parse', 'HEAD^{tree}'])).trim()
  let summary: AgentSummary = { codeChanges: [], reviewerNotes: [], notDone: [] }
  let stopped = ''
  /** What the lockfiles say about the work so far. */
  const measure = (after: Snapshot): Pick<FixReport, 'fixed' | 'remaining' | 'alsoChanged' | 'upgrade'> & { improved: boolean } => {
    const all = compare(before, after, summary)
    const result = { ...all, remaining: remainingIn(scope, all.remaining, all.fixed.map((f) => f.name)) }
    const done = (list: { name: string }[]) => (only ? list.some((p) => p.name === only) : list.length > 0)
    if (goal === 'safe') return { ...result, upgrade: null, improved: done(result.fixed) }
    const upgrade = compareUpgrade(before, after, summary, scope, note)
    const listed = new Set(upgrade.upgraded.flatMap((u) => u.workspaces.map((w) => `${posix.join(u.root, w)} ${u.name}`)))
    return { ...result, alsoChanged: result.alsoChanged.filter((c) => !listed.has(`${c.workspace} ${c.name}`)), upgrade, improved: done(upgrade.upgraded) }
  }
  let verified: { after: Snapshot; install: string | null; runs: CheckRun[] } | null = null

  for (let round = 1; round <= MAX_ROUNDS; round++) {
    report('agent', round === 1 ? 'Claude Code is reading the project' : 'Claude Code is repairing problems', round)
    try {
      summary = await agent.work(prompt, (detail) => report('agent', detail, round))
    } catch (error) {
      if (error instanceof AgentBlocked) blocked.set(project.path, error.message)
      // An earlier round may have been verified, and its work is still staged.
      if (signal?.aborted || !verified || verified.install || !measure(verified.after).improved) throw error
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
    const now = measure(after)
    const remaining = now.remaining.filter((r) => isUnfinished(scope, r) && !isSkipped(summary, r))
    const behind = now.upgrade?.behind.filter((b) => !b.explained) ?? []
    if (!install && !regressions.length && !remaining.length && !behind.length) break
    prompt = nextPrompt(goal, { install, regressions, remaining, behind }, note)
  }

  const result = verified && measure(verified.after)
  if (!verified || !result?.improved) {
    const reasons = summary.notDone.map((n) => `${n.package}: ${n.reason}`).join('; ')
    return {
      status: 'nothing', reason: 'no-improvement', warnings: verified?.after.audit.warnings ?? warnings,
      message: `${goal === 'safe' ? 'No vulnerability was removed' : 'No dependency was upgraded'}. ${reasons || 'The agent gave no reason, see the log.'}`,
      remaining: result?.remaining ?? remainingOf(before.audit, summary),
    }
  }

  const { after, install, runs } = verified
  const newWarnings = after.audit.warnings.filter((w) => !warnings.includes(w))
  const { fixed, remaining, alsoChanged, upgrade } = result
  const fix: FixReport = {
    package: only,
    fixed, remaining, alsoChanged, upgrade, summary,
    checks: runs.map(({ root, name, state }, i) => ({ root, name, before: baseline[i]!.state, after: state })),
    draftReasons: [
      ...(stopped ? [stopped] : []),
      ...(install ? ['The install with a frozen lockfile fails, so no check could run.'] : []),
      ...(install ? [] : runs.flatMap((c, i) => (baseline[i]!.state === 'passed' && c.state !== 'passed'
        ? [`The check "${checkLabel(c)}" passed before the update; now: ${c.state}.`] : []))),
      ...(newWarnings.length ? ['The audit after the update is less complete than the one before it, see "Not fully audited".'] : []),
    ],
    reviewFirst: [
      ...(skipBreaking ? breakingSteps(before, after).map((step) => `Step that may break, although such updates were to be skipped: ${step}`) : []),
      ...await findReviewFirst(await repo.changedFiles(), repo.versions),
    ],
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

/** One pull request to make: for all packages of a project, or for one of them. */
export interface FixTask { project: Project; package: string | null }

/** Runs the tasks strictly one after another, because e2e tests use fixed ports. A failure does not stop the rest.
 *  A package that an earlier pull request of this run already brought to its goal gets no other one. */
export async function fixProjects(
  tasks: FixTask[], options: Omit<FixOptions, 'package' | 'baselines'> & { onOutcome?: (outcome: FixOutcome) => void } = {},
): Promise<FixOutcome[]> {
  const outcomes: FixOutcome[] = []
  const baselines = new Map<string, Baseline>()
  const { blocked = new Map<string, string>() } = options
  const included = new Map<string, { url: string; by: string }>()
  for (const { project, package: only } of tasks) {
    const other = only && included.get(`${project.path} ${only}`)
    const outcome: FixOutcome = other ? { project, goal: options.goal ?? 'safe', package: only, log: null, leftover: null, status: 'included', ...other }
      : await fixProject(project, { ...options, package: only, baselines, blocked })
    if (only && outcome.status === 'opened') {
      const { upgrade, fixed, remaining } = outcome.report
      const unfinished = new Set((upgrade?.behind ?? remaining).map((p) => p.name))
      for (const { name } of upgrade?.upgraded ?? fixed) if (!unfinished.has(name)) included.set(`${project.path} ${name}`, { url: outcome.url, by: only })
    }
    outcomes.push(outcome)
    options.onOutcome?.(outcome)
  }
  return outcomes
}

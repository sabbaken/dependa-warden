import type { Outcomes } from '../html.ts'
import { targetNames, type Settings } from '../fix/scope.ts'
import type { FixOutcome, FixProgress, Goal } from '../fix/types.ts'
import type { ProjectRun } from '../run.ts'
import { short } from '../store.ts'
import type { App } from './app.ts'
import { count, duration, outcomeView, leftOut, skipReason, STEPS, type View } from './outcome.ts'
import { cut, pad, width, wrap, type Line } from './text.ts'

export type Updates = ReturnType<typeof startUpdates>

/** One row and, unless it is skipped, one pull request: a project with one goal, for all packages or for one. */
interface Job { goal: Goal; run: ProjectRun; package: string | null; skipped: View | null }
const keyOf = (goal: Goal, project: string, only: string | null) => JSON.stringify([goal, project, only])
const labelOf = (project: string, only: string | null) => (only ? `${project} › ${only}` : project)

function jobsOf(run: ProjectRun, goal: Goal, { separate, skipBreaking }: Settings): Job[] {
  const skipped = skipReason(run, goal, skipBreaking)
  if (skipped || !separate || !run.ok) return [{ goal, run, package: null, skipped }]
  // Nothing else would mention the packages that get no pull request.
  const rest = leftOut(run, goal, skipBreaking)
  return [
    ...targetNames(run.result, { goal, package: null, skipBreaking }).map((name): Job => ({ goal, run, package: name, skipped: null })),
    ...(rest ? [{ goal, run, package: null, skipped: rest }] : []),
  ]
}
const HEADINGS: Record<Goal, string> = { safe: 'Vulnerable dependencies', latest: 'Latest versions' }

/** Updates the projects in which the audit found something to do, one after another: all projects for the first goal, then for the next.
 *  `onOutcome` gets all outcomes so far after each project. `notes` are what the user tells Claude Code. */
export function startUpdates(
  app: App, runs: ProjectRun[], goals: Goal[], signal: AbortSignal, notes: Readonly<Record<Goal, string>>, settings: Readonly<Record<Goal, Settings>>,
  onOutcome: (outcomes: Outcomes) => void,
) {
  const jobs = goals.flatMap((goal) => runs.flatMap((run) => jobsOf(run, goal, settings[goal])))
  const queue = jobs.filter((job) => !job.skipped)
  const outcomes = new Map<string, { outcome: FixOutcome; took: number | undefined }>()
  /** Shared by the goals: a project that cannot be updated for one fails at once for the other. */
  const blocked = new Map<string, string>()
  let now: FixProgress | null = null
  let goal = goals[0]!
  let since = 0
  /** The pull request of the project in progress may already be on GitHub, so a stop does not undo it. */
  let publishing = false
  let over = false
  let crash = ''
  /** Why the stopped project's worktree is still there. */
  let uncleaned = ''

  async function run() {
    try {
      for (goal of goals) {
        const tasks = queue.filter((job) => job.goal === goal).map((job) => ({ project: job.run.project, package: job.package }))
        if (!tasks.length) continue
        await app.host.fixProjects(tasks, {
          goal, skipBreaking: settings[goal].skipBreaking, signal, note: notes[goal], blocked,
          onProgress(progress) {
            if (now?.project.name !== progress.project.name || now.package !== progress.package) since = Date.now()
            publishing = progress.step === 'publish' || (progress.step === 'cleanup' && publishing)
            now = progress
            app.changed()
          },
          onOutcome(outcome) {
            outcomes.set(keyOf(goal, outcome.project.name, outcome.package), { outcome, took: now ? Date.now() - since : undefined })
            app.remember(outcome)
            now = null
            onOutcome(Map.groupBy([...outcomes.values()].map((o) => o.outcome), (o) => o.project.name))
            app.changed()
          },
        })
      }
    } catch (error) {
      if (!signal.aborted) crash = (error as Error).message
      else if (error !== signal.reason) {
        uncleaned = `Stopped, but ${(error as Error).message}`
        app.keep(`${now && labelOf(now.project.name, now.package)}: ${uncleaned}`)
      }
    }
    over = true
  }

  const isCurrent = (job: Job) => now?.project.name === job.run.project.name && now.package === job.package && goal === job.goal && !job.skipped

  function view(job: Job, spin: string): View {
    if (job.skipped) return job.skipped
    const done = outcomes.get(keyOf(job.goal, job.run.project.name, job.package))
    if (done) {
      const view = outcomeView(done.outcome)
      const { leftover } = done.outcome
      return leftover ? { ...view, lines: [...view.lines, `Could not remove its copy in ${short(leftover)}`] } : view
    }
    if (!now || !isCurrent(job)) {
      return over ? { mark: ['·', 'yellow'], word: 'NOT STARTED', lines: [] } : { mark: ['·', 'dim'], word: 'waiting', lines: [] }
    }
    if (crash) return { mark: ['✗', 'red'], word: 'FAILED', lines: [`Unexpected error: ${crash}`] }
    if (over) return { mark: ['✗', 'yellow'], word: 'STOPPED', lines: [uncleaned || 'Its unfinished work was discarded.'] }
    return { mark: [spin, 'cyan'], word: signal.aborted ? 'stopping…' : 'updating', lines: [`${now.round && now.round > 1 ? `Round ${now.round}: ` : ''}${STEPS[now.step]}`] }
  }

  return {
    done: run(),
    /** The project in progress. */
    current: () => (over || !now ? null : { name: labelOf(now.project.name, now.package), publishing }),
    urls: () => [...new Set([...outcomes.values()].flatMap(({ outcome: o }) => (o.status === 'opened' || o.status === 'existing' ? [o.url] : [])))],

    /** One line about all projects. */
    summary(): string {
      if (!over) {
        const name = now && labelOf(now.project.name, now.package)
        const place = now ? `${name} (${outcomes.size + 1} of ${queue.length})` : `${outcomes.size} of ${queue.length} finished`
        if (!signal.aborted) return `Updating ${place}`
        return now && publishing ? `Stopping… finishing the pull request of ${name}` : `Stopping… cleaning up${now ? ` ${name}` : ''}`
      }
      const all = [...outcomes.values()].map((o) => o.outcome)
      const opened = all.filter((o) => o.status === 'opened')
      const notReady = opened.filter((o) => o.report.draftReasons.length || o.draft).length
      const failed = all.filter((o) => o.status === 'failed').length + (crash ? 1 : 0)
      const existing = all.filter((o) => o.status === 'existing').length
      const included = all.filter((o) => o.status === 'included').length
      const fine = jobs.filter((job) => view(job, '').word === 'nothing to update').length
      const rest = jobs.length - opened.length - failed - existing - included - fine
      return `${signal.aborted ? 'Stopped' : 'Finished'}: ${[
        `${count(opened.length, 'pull request')} opened${notReady ? ` (${notReady} not ready)` : ''}`,
        ...(existing ? [`${existing} already open`] : []), ...(included ? [`${included} included in another`] : []), ...(failed ? [`${failed} failed`] : []),
        ...(rest ? [`${rest} not updated`] : []), ...(fine ? [`${fine} with nothing to update`] : []),
      ].join(', ')}`
    },

    /** All projects, and which of the rows belong to the one in progress. */
    rows(columns: number, spin: string): { lines: Line[]; focus: [first: number, last: number] | null } {
      const lines: Line[] = []
      let focus: [number, number] | null = null
      const longest = Math.min(Math.max(...jobs.map((job) => width(labelOf(job.run.project.name, job.package)))), Math.max(4, columns - 30))
      for (const [i, job] of jobs.entries()) {
        const name = labelOf(job.run.project.name, job.package)
        if (goals.length > 1 && job.goal !== jobs[i - 1]?.goal) lines.push(...(i ? [[]] : []), ['  ', [cut(HEADINGS[job.goal], columns - 3), 'bold']])
        const { mark, word, url, lines: about } = view(job, spin)
        const running = !over && isCurrent(job)
        const took = running ? Date.now() - since : outcomes.get(keyOf(job.goal, job.run.project.name, job.package))?.took
        const state = `${word}${took === undefined ? '' : `, ${duration(took)}`}`
        const first = lines.length
        const fits = longest + width(state) + 7 <= columns
        lines.push(['  ', mark, ' ', [fits ? pad(name, longest) : cut(name, columns - 5), 'bold'], ...(fits ? ['  ', [state, mark[1]] as const] : [])])
        const add = (text: string) => lines.push(...wrap(text, columns - 5).map((row): Line => ['    ', row]))
        if (!fits) add(state)
        if (url) add(url)
        if (!running) about.forEach(add)
        else {
          // Always two rows, so that the rows below do not jump.
          lines.push(['    ', cut(about[0]!, columns - 5)], ['    ', [cut(now!.detail === about[0] ? '' : now!.detail, columns - 5), 'dim']])
          focus = [first, lines.length - 1]
        }
      }
      return { lines, focus }
    },
  }
}

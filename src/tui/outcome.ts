import { isFixWaiting } from '../audit.ts'
import { checkLabel } from '../fix/checks.ts'
import { targetNames } from '../fix/scope.ts'
import type { FixOutcome, Goal, Step } from '../fix/types.ts'
import { waitingIn } from '../report.ts'
import type { ProjectRun } from '../run.ts'
import { short } from '../store.ts'
import type { Style } from './text.ts'

/** What the screen says about one project. */
export interface View { mark: readonly [symbol: string, style: Style]; word: string; url?: string; lines: string[] }

export const STEPS: Record<Step, string> = {
  preflight: 'Checking git, GitHub and Claude', worktree: 'Making a separate copy', audit: 'Auditing the copy',
  install: 'Installing the dependencies', baseline: 'Running checks before the update', agent: 'Claude Code is updating packages',
  verify: 'Checking the result', publish: 'Opening the pull request', cleanup: 'Cleaning up',
}

export const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`

export function duration(ms: number): string {
  const seconds = Math.floor(ms / 1000)
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  return minutes < 60 ? `${minutes}m ${seconds % 60}s` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`
}

const unchecked = (warnings: string[]) =>
  (warnings.length ? [`${count(new Set(warnings).size, 'warning')}: not everything was checked.`] : [])

const SHOWN = 6
const some = (names: string[], separator = ', ') =>
  `${names.slice(0, SHOWN).join(separator)}${names.length > SHOWN ? `${separator}and ${names.length - SHOWN} more` : ''}`

/** Versions that the upgrade leaves out, because the package manager would refuse them now. */
function tooNew({ result }: ProjectRun & { ok: true }, goal: Goal): string[] {
  const names = goal === 'latest' ? [...new Set(waitingIn(result).map((o) => `${o.name} ${o.waiting.version}`))] : []
  return names.length ? [`Too new to install yet: ${some(names)}.`] : []
}

/** The findings that are not updated for this goal, and why: they may break and are skipped, or have no safe version that can be installed now. */
export function leftOut(run: ProjectRun & { ok: true }, goal: Goal, skipBreaking: boolean): View | null {
  const { result } = run
  const names = (skip: boolean) => targetNames(result, { goal, package: null, skipBreaking: skip })
  const wanted = names(skipBreaking)
  const risky = names(false).filter((name) => !wanted.includes(name))
  const hopeless = goal === 'safe' ? [...new Set(result.vulnerabilities.filter((v) => !v.fix && !v.waiting).map((v) => v.name))] : []
  const early = goal === 'safe' ? [...new Set(result.vulnerabilities.filter(isFixWaiting).map((v) => `${v.name} ${v.waiting!.version}`))] : []
  if (!risky.length && !hopeless.length && !early.length) return null
  return {
    mark: goal === 'safe' ? ['!', 'red'] : ['!', 'yellow'],
    word: `NOT UPDATED: ${risky.length ? 'may break' : hopeless.length ? 'no safe version yet' : 'fix too new to install yet'}`,
    lines: [
      ...(risky.length ? [`Skipped, may break: ${some(risky)}.`] : []),
      ...(hopeless.length ? [`Still vulnerable, no safe version yet: ${some(hopeless)}.`] : []),
      ...(early.length ? [`Still vulnerable, the fix is too new to install yet: ${some(early)}.`] : []), ...tooNew(run, goal), ...unchecked(result.warnings),
    ],
  }
}

/** Why the project is not updated for this goal after its audit; null if there is something to update. */
export function skipReason(run: ProjectRun, goal: Goal, skipBreaking = false): View | null {
  if (!run.ok) return { mark: ['✗', 'red'], word: 'NOT UPDATED: audit failed', lines: [] }
  if (targetNames(run.result, { goal, package: null, skipBreaking }).length) return null
  const { warnings } = run.result
  return leftOut(run, goal, skipBreaking) ?? (warnings.length
    ? { mark: ['?', 'yellow'], word: 'NOT UPDATED: audit incomplete', lines: [`No ${goal === 'safe' ? 'vulnerabilities' : 'newer versions'} found so far.`, ...tooNew(run, goal), ...unchecked(warnings)] }
    : { mark: ['✓', 'green'], word: 'nothing to update', lines: tooNew(run, goal) })
}

export function outcomeView(outcome: FixOutcome): View {
  const log = outcome.log ? [`Log: ${short(outcome.log)}`] : []
  switch (outcome.status) {
    case 'opened': {
      const { fixed, upgrade, remaining, draftReasons, warnings, checks } = outcome.report
      const useless = checks.filter((c) => c.before !== 'passed').map(checkLabel)
      const names = [...new Set(upgrade ? upgrade.upgraded.map((u) => `${u.name} ${u.from} → ${u.to}`)
        : fixed.map((f) => `${f.name} ${f.from} → ${f.to.join(', ') || 'removed'}`))]
      const ready = !outcome.draft && !draftReasons.length
      return {
        mark: ready ? ['✓', 'green'] : ['!', 'yellow'],
        word: ready ? 'pull request opened' : outcome.draft ? 'DRAFT pull request opened' : 'pull request opened, NOT READY',
        url: outcome.url,
        lines: [
          ...draftReasons.map((reason) => `Not ready: ${reason}`),
          `Updated: ${some(names, '; ')}`,
          ...(upgrade?.behind.length ? [`Not at the latest version: ${count(upgrade.behind.length, 'package')}, see the pull request.`] : []),
          ...(remaining.length ? [`Still vulnerable: ${count(remaining.length, 'package')}, see the pull request.`] : []),
          ...(useless.length ? [`Did not pass before the update either, so not verified: ${useless.join(', ')}.`, ...log] : []),
          ...unchecked(warnings),
        ],
      }
    }
    case 'existing':
      return { mark: ['!', 'yellow'], word: 'NOT UPDATED: earlier pull request is open', url: outcome.url, lines: ['Merge or close it first, then update again.'] }
    case 'included':
      return { mark: ['✓', 'green'], word: `included in the pull request of ${outcome.by}`, url: outcome.url, lines: [] }
    case 'nothing': {
      const { reason, message, remaining, warnings } = outcome
      const nothing = reason === 'no-vulnerabilities' || reason === 'up-to-date'
      return {
        mark: warnings.length ? ['?', 'yellow'] : nothing ? ['✓', 'green'] : ['!', 'red'],
        word: nothing && !warnings.length ? 'nothing to update' : 'NOT UPDATED',
        lines: [
          // The audit before looked at the user's folder, the update at the branch on GitHub.
          reason === 'no-vulnerabilities' && !outcome.package ? 'No known vulnerabilities on the default branch on GitHub; your folder differs from it.' : message,
          ...(remaining.length ? [`Still vulnerable: ${count(remaining.length, 'package')}.`] : []), ...unchecked(warnings),
          ...(reason === 'no-improvement' ? log : []),
        ],
      }
    }
    case 'failed':
      return {
        mark: ['✗', 'red'], word: 'FAILED',
        lines: [`${STEPS[outcome.step]}: ${outcome.error}`, ...(outcome.worktree ? [`Unfinished work is kept in ${short(outcome.worktree)}`] : []), ...log],
      }
  }
}

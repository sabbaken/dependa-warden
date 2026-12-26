import { checkLabel } from '../fix/checks.ts'
import type { FixOutcome, Step } from '../fix/types.ts'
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

/** Why the project is not updated after its audit; null if there is something to update. */
export function skipReason(run: ProjectRun): View | null {
  if (!run.ok) return { mark: ['✗', 'red'], word: 'NOT UPDATED: audit failed', lines: [] }
  const { vulnerabilities, warnings } = run.result
  if (vulnerabilities.some((v) => v.fix)) return null
  if (vulnerabilities.length) {
    return { mark: ['!', 'red'], word: 'NOT UPDATED: no safe version yet', lines: [`Still vulnerable: ${count(vulnerabilities.length, 'package')}.`, ...unchecked(warnings)] }
  }
  return warnings.length ? { mark: ['?', 'yellow'], word: 'NOT UPDATED: audit incomplete', lines: ['No vulnerabilities found so far.', ...unchecked(warnings)] }
    : { mark: ['✓', 'green'], word: 'nothing to update', lines: [] }
}

const SHOWN = 6

export function outcomeView(outcome: FixOutcome): View {
  const log = outcome.log ? [`Log: ${short(outcome.log)}`] : []
  switch (outcome.status) {
    case 'opened': {
      const { fixed, remaining, draftReasons, warnings, checks } = outcome.report
      const useless = checks.filter((c) => c.before !== 'passed').map(checkLabel)
      const names = [...new Set(fixed.map((f) => `${f.name} ${f.from} → ${f.to.join(', ') || 'removed'}`))]
      const ready = !outcome.draft && !draftReasons.length
      return {
        mark: ready ? ['✓', 'green'] : ['!', 'yellow'],
        word: ready ? 'pull request opened' : outcome.draft ? 'DRAFT pull request opened' : 'pull request opened, NOT READY',
        url: outcome.url,
        lines: [
          ...draftReasons.map((reason) => `Not ready: ${reason}`),
          `Updated: ${names.slice(0, SHOWN).join('; ')}${names.length > SHOWN ? `; and ${names.length - SHOWN} more` : ''}`,
          ...(remaining.length ? [`Still vulnerable: ${count(remaining.length, 'package')}, see the pull request.`] : []),
          ...(useless.length ? [`Did not pass before the update either, so not verified: ${useless.join(', ')}.`, ...log] : []),
          ...unchecked(warnings),
        ],
      }
    }
    case 'existing':
      return { mark: ['!', 'yellow'], word: 'NOT UPDATED: earlier pull request is open', url: outcome.url, lines: ['Merge or close it first, then update again.'] }
    case 'nothing': {
      const { reason, message, remaining, warnings } = outcome
      const nothing = reason === 'no-vulnerabilities'
      return {
        mark: warnings.length ? ['?', 'yellow'] : nothing ? ['✓', 'green'] : ['!', 'red'],
        word: nothing && !warnings.length ? 'nothing to update' : 'NOT UPDATED',
        lines: [
          // The audit before looked at the user's folder, the update at the branch on GitHub.
          nothing ? 'No known vulnerabilities on the default branch on GitHub; your folder differs from it.' : message,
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

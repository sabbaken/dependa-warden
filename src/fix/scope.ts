import { bumpOf, isUpgradable, type AuditResult } from '../audit.ts'
import type { Goal, RemainingPackage } from './types.ts'

/** What the user chose for one goal. */
export interface Settings {
  /** One pull request for each package instead of one for all. */
  separate: boolean
  /** Leave packages whose new version may contain breaking changes. */
  skipBreaking: boolean
}

/** What one pull request is about. */
export interface Scope {
  goal: Goal
  /** The only package to update; null for all. */
  package: string | null
  skipBreaking: boolean
}

export const mayBreak = (from: string, to: string) => bumpOf(from, to) === 'major'
export const SKIPPED = 'Skipped on request: the new version may contain breaking changes.'

const isWanted = (scope: Scope, name: string, from: string, to: string) =>
  (!scope.package || name === scope.package) && !(scope.skipBreaking && mayBreak(from, to))

/** The findings of an audit that this scope has to update. */
export const vulnerableTargets = ({ vulnerabilities }: AuditResult, scope: Scope) =>
  vulnerabilities.filter((v) => v.fix && isWanted(scope, v.name, v.version, v.fix))
export const outdatedTargets = ({ outdated }: AuditResult, scope: Scope) =>
  outdated.filter((o) => isUpgradable(o) && isWanted(scope, o.name, o.current, o.latest))

/** Names of the packages to update, each once. */
export const targetNames = (audit: AuditResult, scope: Scope) =>
  [...new Set((scope.goal === 'safe' ? vulnerableTargets(audit, scope) : outdatedTargets(audit, scope)).map((p) => p.name))]

/** Whether the agent has to try again to remove a vulnerability that is still there. */
export function isUnfinished(scope: Scope, { name, version, fix, introduced }: RemainingPackage): boolean {
  if (!fix) return false
  return introduced ? !(scope.skipBreaking && mayBreak(version, fix)) : scope.goal === 'safe' && isWanted(scope, name, version, fix)
}

/** The vulnerabilities that concern this pull request, with the user's setting as the reason where it is one. `touched` are other packages that it updates. */
export const remainingIn = (scope: Scope, remaining: RemainingPackage[], touched: string[] = []) => remaining
  .filter((r) => !scope.package || r.name === scope.package || r.introduced || touched.includes(r.name))
  .map((r) => (scope.goal === 'safe' && scope.skipBreaking && r.fix && !r.introduced && mayBreak(r.version, r.fix) ? { ...r, why: SKIPPED } : r))

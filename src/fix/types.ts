import type { Bump, Severity, Vulnerability } from '../audit.ts'
import type { Project } from '../store.ts'

/** What an update is for: "safe" removes vulnerabilities with the smallest change, "latest" moves direct dependencies to their newest versions. */
export type Goal = 'safe' | 'latest'

/** In the order they happen; "agent" and "verify" can repeat. */
export type Step = 'preflight' | 'worktree' | 'audit' | 'install' | 'baseline' | 'agent' | 'verify' | 'publish' | 'cleanup'

export interface FixProgress {
  project: Project
  /** The only package of this pull request; null for all. */
  package: string | null
  step: Step
  /** 1 to MAX_ROUNDS during "agent" and "verify". */
  round?: number
  /** What is happening now, in one short line. Untrusted text. */
  detail: string
}

export type CheckState = 'passed' | 'failed' | 'timed out' | 'not run'
export interface CheckResult {
  /** Folder with the lockfile, "." for the repository root. */
  root: string
  name: string
  before: CheckState
  after: CheckState
}

export interface FixedPackage {
  root: string
  name: string
  from: string
  /** Versions that replace it; empty if the package is gone. */
  to: string[]
  severity: Severity
  advisories: Vulnerability['advisories']
  direct: boolean
  dev: boolean
}

export interface RemainingPackage {
  root: string
  name: string
  version: string
  severity: Severity
  advisories: Vulnerability['advisories']
  /** A safe version that exists but was not reached; null if there is none. */
  fix: string | null
  /** A safe version that is too new to install yet. */
  waiting?: Vulnerability['waiting']
  why: string
  /** True if the update itself brought it in. */
  introduced: boolean
}

/** A direct dependency that is newer after the update. */
export interface UpgradedPackage {
  root: string
  name: string
  from: string
  to: string
  latest: string
  bump: Bump
  dev: boolean
  /** Inside `root`. */
  workspaces: string[]
}

/** A direct dependency that is still older than the latest version. */
export interface BehindPackage {
  root: string
  name: string
  version: string
  latest: string
  why: string
  /** True if the agent gave a reason. */
  explained: boolean
}

export interface AgentSummary {
  codeChanges: { file: string; change: string; reason: string }[]
  reviewerNotes: string[]
  notDone: { package: string; reason: string }[]
}

/** Everything the pull request says. Texts in it are untrusted. */
export interface FixReport {
  /** The package that the pull request is for; null if it is for all. */
  package: string | null
  /** Only for the goal "latest"; null for "safe". */
  upgrade: { upgraded: UpgradedPackage[]; behind: BehindPackage[] } | null
  fixed: FixedPackage[]
  remaining: RemainingPackage[]
  /** Other direct dependencies whose version changed on the way. */
  alsoChanged: { workspace: string; name: string; from: string | null; to: string | null }[]
  checks: CheckResult[]
  summary: AgentSummary
  /** Why the pull request is a draft; empty if it is ready for review. */
  draftReasons: string[]
  /** Changes a reviewer should look at first: tests, lint rules, CI, scripts. */
  reviewFirst: string[]
  /** What made the audit incomplete. */
  warnings: string[]
}

export type FixOutcome = { project: Project; goal: Goal; /** The only package of this pull request; null for all. */ package: string | null; /** Path of the full log; null if it could not be created. */ log: string | null; /** The worktree, if it had to be removed but could not be. */ leftover: string | null } & (
  | { status: 'opened'; url: string; draft: boolean; report: FixReport }
  | { status: 'existing'; url: string }
  /** Not run: the pull request of the package `by` updates this one too. */
  | { status: 'included'; url: string; by: string }
  | {
      status: 'nothing'
      /** "no-improvement": the agent ran, but no vulnerability went away, or nothing was upgraded. "skipped": all of it may break, and the user skips that. */
      reason: 'no-vulnerabilities' | 'no-safe-versions' | 'up-to-date' | 'skipped' | 'no-improvement'
      message: string
      remaining: RemainingPackage[]
      warnings: string[]
    }
  | {
      status: 'failed'
      step: Step
      error: string
      /** Kept because it holds work; null if it was removed or never made. */
      worktree: string | null
      branch: string | null
    }
)

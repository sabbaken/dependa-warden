import type { Severity, Vulnerability } from '../audit.ts'
import type { Project } from '../store.ts'

/** In the order they happen; "agent" and "verify" can repeat. */
export type Step = 'preflight' | 'worktree' | 'audit' | 'install' | 'baseline' | 'agent' | 'verify' | 'publish' | 'cleanup'

export interface FixProgress {
  project: Project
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
  why: string
  /** True if the update itself brought it in. */
  introduced: boolean
}

export interface AgentSummary {
  codeChanges: { file: string; change: string; reason: string }[]
  reviewerNotes: string[]
  notDone: { package: string; reason: string }[]
}

/** Everything the pull request says. Texts in it are untrusted. */
export interface FixReport {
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

export type FixOutcome = { project: Project; /** Path of the full log; null if it could not be created. */ log: string | null; /** The worktree, if it had to be removed but could not be. */ leftover: string | null } & (
  | { status: 'opened'; url: string; draft: boolean; report: FixReport }
  | { status: 'existing'; url: string }
  | {
      status: 'nothing'
      /** "no-improvement": the agent ran, but no vulnerability went away. */
      reason: 'no-vulnerabilities' | 'no-safe-versions' | 'no-improvement'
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

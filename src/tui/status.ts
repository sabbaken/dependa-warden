import { readFile } from 'node:fs/promises'
import type { AuditResult } from '../audit.ts'
import { projectStatus, summarize, unsafeTools, type Status } from '../report.ts'
import type { ProjectRun } from '../run.ts'
import { lastFailure, latestReport, type Project } from '../store.ts'
import type { Style } from './text.ts'

/** Every state has its own symbol and its own word, so color is never the only sign. */
export const MARKS: Record<Status | 'unreadable' | 'none', readonly [symbol: string, style: Style]> = {
  clean: ['✓', 'green'], outdated: ['↑', 'yellow'], vulnerable: ['!', 'red'], incomplete: ['?', 'yellow'],
  failed: ['✗', 'red'], unreadable: ['?', 'yellow'], none: ['·', 'dim'],
}

export interface LastAudit { state: keyof typeof MARKS; text: string; date?: string }

const outdatedCount = (result: AuditResult) => result.outdated.filter((o) => o.latest !== o.current).length
const deprecatedCount = (result: AuditResult) => result.outdated.filter((o) => o.deprecated).length

function describe(result: AuditResult): LastAudit {
  if (Number.isNaN(Date.parse(result.date))) throw new Error('no date')
  const state = projectStatus({ project: result.project, ok: true, result, report: '' })
  const outdated = outdatedCount(result)
  const text = {
    failed: 'failed', clean: 'clean', incomplete: 'incomplete', vulnerable: `${result.vulnerabilities.length + unsafeTools(result).length} vulnerable`,
    outdated: outdated ? `${outdated} outdated` : deprecatedCount(result) ? `${deprecatedCount(result)} deprecated` : 'tools outdated',
  }[state]
  return { state, text, date: result.date }
}

/** What the last audit of the project says. Anything that cannot be read is "unreadable", never clean. */
export async function lastAudit(project: Project): Promise<LastAudit> {
  try {
    const failure = await lastFailure(project)
    if (failure) return { state: 'failed', text: 'audit failed', date: failure.date }
    const report = await latestReport(project.name)
    if (!report) return { state: 'none', text: 'not audited yet' }
    const result = JSON.parse(await readFile(report.replace(/\.md$/, '.json'), 'utf8')) as AuditResult
    // Another project may have had this name before.
    return result.project.path === project.path ? describe(result) : { state: 'none', text: 'not audited yet' }
  } catch {
    return { state: 'unreadable', text: 'report unreadable' }
  }
}

export function ago(date: string, now = Date.now()): string {
  const minutes = Math.floor((now - Date.parse(date)) / 60_000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes}m ago`
  if (minutes < 60 * 24) return `${Math.floor(minutes / 60)}h ago`
  return minutes < 60 * 24 * 30 ? `${Math.floor(minutes / 60 / 24)}d ago` : date.slice(0, 10)
}

/** The findings of a finished project, or why there are none. */
export function details(run: ProjectRun): string {
  if (!run.ok) return run.error || 'unknown error'
  const { vulnerabilities, outdated, waiting, tools } = summarize(run.result)
  const deprecated = deprecatedCount(run.result)
  const warnings = new Set(run.result.warnings).size
  return [
    `vulnerable: ${vulnerabilities}`, `outdated: ${outdated}${waiting && `, ${waiting}`}`,
    ...(deprecated ? [`deprecated: ${deprecated}`] : []),
    ...(tools ? [tools] : []),
    ...(warnings ? [`${warnings} warning(s), not everything was checked`] : []),
  ].join('; ')
}

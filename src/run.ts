import type { AuditResult } from './audit.ts'
import { updateIndex } from './contents.ts'
import { renderPage, type Outcomes } from './html.ts'
import { auditLatest } from './latest.ts'
import { savePage, saveFailure, saveReport, type Project } from './store.ts'

export type ProjectRun =
  | { project: Project; ok: true; result: AuditResult; /** Path of the Markdown report. */ report: string }
  | { project: Project; ok: false; error: string }

export interface AuditRun {
  date: string
  /** In the order the projects were given. */
  projects: ProjectRun[]
  /** Path of the HTML page for all projects; null if it could not be written, see pageError. */
  page: string | null
  pageError?: string
}

/** Audits the newest default branch of the projects, saves all reports and prints nothing. `onProgress` is called as each project finishes.
 *  Aborting rejects the run: git is stopped and nothing more is reported or saved, though registry requests already sent finish on their own. */
export async function runAudit(
  projects: Project[], onProgress: (run: ProjectRun) => void = () => {}, auditProject = auditLatest, signal?: AbortSignal,
): Promise<AuditRun> {
  const date = new Date().toISOString()
  const runs = await Promise.all(
    projects.map(async (project) => {
      let run: ProjectRun
      try {
        const result = await auditProject(project, signal)
        signal?.throwIfAborted()
        run = { project, ok: true, result, report: await saveReport(result) }
      } catch (error) {
        signal?.throwIfAborted()
        run = { project, ok: false, error: (error as Error).message }
        // The failure is in the run and on its page even if it cannot be saved here.
        await saveFailure({ project, date: new Date().toISOString(), error: run.error }).catch(() => {})
      }
      signal?.throwIfAborted()
      onProgress(run)
      return run
    }),
  )
  signal?.throwIfAborted()
  try {
    return { date, projects: runs, page: await writePage(date, await renderPage(date, runs)) }
  } catch (error) {
    return { date, projects: runs, page: null, pageError: (error as Error).message }
  }
}

async function writePage(date: string, html: string): Promise<string> {
  const page = await savePage(date, html)
  // The report itself is saved. The next start writes the contents page again, and warns if that fails.
  await updateIndex().catch(() => {})
  return page
}

/** Writes the page of the run again, with what the update has done so far. */
export async function updatePage({ date, projects }: AuditRun, outcomes: Outcomes): Promise<string> {
  return writePage(date, await renderPage(date, projects, outcomes))
}

import { execFile } from 'node:child_process'
import { mkdir, readFile, readdir, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, join, resolve, sep } from 'node:path'
import { promisify } from 'node:util'
import type { AuditResult } from './audit.ts'
import { renderReport } from './report.ts'

export interface Project { name: string; path: string }

export const HOME = process.env.DEPENDA_WARDEN_HOME ?? join(homedir(), '.dependa-warden')
const FILE = join(HOME, 'projects.json')

/** The path for display, with the home folder as "~". */
export const short = (path: string) => (path === homedir() || path.startsWith(homedir() + sep) ? `~${path.slice(homedir().length)}` : path)

export async function loadProjects(): Promise<Project[]> {
  try {
    const projects = JSON.parse(await readFile(FILE, 'utf8')) as Project[]
    if (!Array.isArray(projects) || !projects.every((p) => typeof p?.name === 'string' && typeof p.path === 'string')) {
      throw new Error('not a list of projects')
    }
    return projects
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw new Error(`cannot read ${FILE}: ${(error as Error).message}`)
  }
}

async function saveProjects(projects: Project[]) {
  await mkdir(HOME, { recursive: true })
  await writeFile(`${FILE}.tmp`, `${JSON.stringify(projects, null, 2)}\n`)
  await rename(`${FILE}.tmp`, FILE)
}

export async function addProject(input: string): Promise<{ project: Project; added: boolean }> {
  const path = await realpath(resolve(input.trim().replace(/^~(?=\/|$)/, homedir()))).catch(() => {
    throw new Error(`folder not found: ${input}`)
  })
  if (!(await stat(path)).isDirectory()) throw new Error(`not a folder: ${path}`)
  await promisify(execFile)('git', ['rev-parse', '--is-inside-work-tree'], { cwd: path }).catch(() => {
    throw new Error(`not a git repository: ${path}`)
  })
  const projects = await loadProjects()
  const existing = projects.find((p) => p.path === path)
  if (existing) return { project: existing, added: false }
  let name = basename(path)
  for (let n = 2; projects.some((p) => p.name === name); n++) name = `${basename(path)}-${n}`
  const project = { name, path }
  await saveProjects([...projects, project].sort((a, b) => a.name.localeCompare(b.name)))
  return { project, added: true }
}

export async function removeProjects(names: string[]) {
  await saveProjects((await loadProjects()).filter((p) => !names.includes(p.name)))
}

export const stamp = (date: string) => date.replace(/[:.]/g, '-')
/** The date at the start of a file name made with `stamp`. */
export const stampDate = (name: string) => name.slice(0, 24).replace(/T(\d\d)-(\d\d)-(\d\d)-/, 'T$1:$2:$3.')

/** Writes a Markdown report for agents, and JSON for tools. Returns the Markdown path. */
export async function saveReport(result: AuditResult): Promise<string> {
  const dir = join(HOME, 'reports', result.project.name)
  await mkdir(dir, { recursive: true })
  const base = join(dir, `${stamp(result.date)}-audit`)
  await writeFile(`${base}.json`, `${JSON.stringify(result, null, 2)}\n`)
  await writeFile(`${base}.md`, renderReport(result))
  return `${base}.md`
}

export const reportDir = (name: string) => join(HOME, 'reports', name)

async function latestFile(name: string, ...endings: string[]): Promise<string | null> {
  const dir = join(HOME, 'reports', name)
  const files = await readdir(dir).catch(() => [])
  const last = files.filter((f) => endings.some((end) => f.endsWith(end))).sort().at(-1)
  return last ? join(dir, last) : null
}

export const latestReport = (name: string) => latestFile(name, '-audit.md')

/** An audit that gave no report. */
export interface Failure { project: Project; date: string; error: string }

/** Remembers a failed audit, so that an older report is not taken for the current state. */
export async function saveFailure(failure: Failure) {
  const dir = join(HOME, 'reports', failure.project.name)
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, `${stamp(failure.date)}-failed.json`), `${JSON.stringify(failure, null, 2)}\n`)
}

/** The failure of the last audit; null if that audit gave a report or there was none. */
export async function lastFailure({ name, path }: Project): Promise<Failure | null> {
  const file = await latestFile(name, '-audit.md', '-failed.json')
  if (!file?.endsWith('-failed.json')) return null
  const failure = JSON.parse(await readFile(file, 'utf8')) as Failure
  // Another project may have had this name before.
  return failure.project.path === path ? failure : null
}

async function writeReportFile(name: string, html: string): Promise<string> {
  const file = join(HOME, 'reports', name)
  await mkdir(join(HOME, 'reports'), { recursive: true })
  // Two runs may write at the same time.
  const draft = `${file}.${process.pid}.tmp`
  await writeFile(draft, html)
  await rename(draft, file)
  return file
}

/** Writes the HTML page of a whole run beside the project folders, over an earlier page of the same run. Returns its path. */
export const savePage = (date: string, html: string) => writeReportFile(`${stamp(date)}-audit.html`, html)

/** The contents page. Its name never changes, so it can be bookmarked. */
export const saveIndex = (html: string) => writeReportFile('index.html', html)

/** Names of the HTML pages of all runs, the newest first. */
export async function listPages(): Promise<string[]> {
  const entries = await readdir(join(HOME, 'reports'), { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return []
    throw error
  })
  return entries.filter((e) => e.isFile() && PAGE.test(e.name)).map((e) => e.name).sort().reverse()
}

export async function latestPage(): Promise<string | null> {
  const [last] = await listPages().catch(() => [])
  return last ? join(HOME, 'reports', last) : null
}

export const KEEP_DAYS = 7
const PAGE = /^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z-audit\.html$/
const REPORT = /^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z-(audit\.(html|md|json)|failed\.json)$/

/** Deletes audit reports, pages and failures older than KEEP_DAYS, by the date in their names. Leaves all other files. */
export async function removeOldReports(now = Date.now()) {
  const root = join(HOME, 'reports')
  const oldest = stamp(new Date(now - KEEP_DAYS * 24 * 60 * 60 * 1000).toISOString())
  const list = (dir: string) => readdir(dir, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return []
    throw error
  })
  const clean = async (dir: string, entries: Awaited<ReturnType<typeof list>>) => {
    for (const e of entries) if (e.isFile() && REPORT.test(e.name) && e.name < oldest) await rm(join(dir, e.name), { force: true })
  }
  const entries = await list(root)
  await clean(root, entries)
  // Links are not followed: isDirectory is false for them.
  for (const e of entries) if (e.isDirectory()) await clean(join(root, e.name), await list(join(root, e.name)))
}

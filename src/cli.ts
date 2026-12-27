#!/usr/bin/env node
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parseArgs, styleText } from 'node:util'
import { updateIndex } from './contents.ts'
import { describeRoots, detect } from './detect.ts'
import { openFile } from './open.ts'
import { describeSource, summarize, unsafeTools } from './report.ts'
import { runAudit, type ProjectRun } from './run.ts'
import { addProject, HOME, KEEP_DAYS, lastFailure, latestPage, latestReport, loadProjects, removeOldReports, removeProjects, short, type Project } from './store.ts'

const HELP = `dependa-warden: audit dependencies across your Node.js projects

  dependa-warden                      choose projects and an action in a full-screen interface
  dependa-warden add <folder...>      add projects
  dependa-warden remove <name...>     forget projects (their files are not touched)
  dependa-warden list                 show projects
  dependa-warden audit <name...>      audit some projects
  dependa-warden audit --all          audit every project
  dependa-warden report               open the latest HTML report in the browser
  dependa-warden report <name>        print a project's latest Markdown report
  dependa-warden --version            print the version

In the interface you can also update vulnerable dependencies to safe versions,
and upgrade outdated direct dependencies to the latest ones, with a note for the
agent if you like. Claude Code does it in a separate copy, and you get one pull
request per project and kind of update, or one per package. You can skip versions
that may break. It is never merged for you.

An audit gets the latest default branch from the remote "origin" and checks that,
not the files in your folder. Your folder and branches are not changed.
It writes one HTML page for all its projects and opens it in the browser;
--no-open only prints its path. The arrow at the top left of a report leads to
${short(join(HOME, 'reports', 'index.html'))}, a list of all reports that you can bookmark.
Reports older than ${KEEP_DAYS} days are deleted at every start.
`

async function add(folders: string[]) {
  for (const folder of folders) {
    try {
      const { project, added } = await addProject(folder)
      const { roots } = await detect(project.path)
      console.log(`${added ? 'Added' : 'Already added'}: ${project.name} (${describeRoots(roots)})`)
    } catch (error) {
      fail(`${folder}: ${(error as Error).message}`)
    }
  }
}

function fail(message: string) {
  console.error(styleText('red', message))
  process.exitCode = 1
}

function printRun(run: ProjectRun) {
  const { name } = run.project
  if (!run.ok) return fail(`\n${name}\n  audit failed: ${run.error}`)
  const { vulnerabilities, outdated, waiting, tools } = summarize(run.result)
  const warnings = new Set(run.result.warnings).size
  console.log(
    [
      `\n${styleText('bold', name)}`,
      ...(run.result.source ? [`  audited:    ${describeSource(run.result)}`] : []),
      `  vulnerable: ${styleText(run.result.vulnerabilities.length ? 'red' : warnings ? 'yellow' : 'green', vulnerabilities)}`,
      `  outdated:   ${outdated}${waiting && `, ${waiting}`}`,
      ...(tools ? [styleText(unsafeTools(run.result).length ? 'red' : 'yellow', `  tools:      ${tools}`)] : []),
      ...(warnings ? [styleText('yellow', `  ${warnings} warning(s): audit is incomplete, see the report`)] : []),
      `  report:     ${short(run.report)}`,
    ].join('\n'),
  )
}

async function runAudits(projects: Project[], open: boolean) {
  console.log(`Auditing ${projects.length} project(s)...`)
  const { page, pageError } = await runAudit(projects, printRun)
  if (!page) return fail(`\nHTML report not written: ${pageError}`)
  await showPage(page, open)
}

async function showPage(page: string, open: boolean) {
  console.log(`\nHTML report: ${short(page)}`)
  if (open && !(await openFile(page))) console.log('Could not open the browser; open the file yourself.')
}

async function pick(names: string[]): Promise<Project[]> {
  const projects = await loadProjects()
  return names.map((name) => {
    const project = projects.find((x) => x.name === name)
    if (!project) throw new Error(`unknown project "${name}"; run "dependa-warden list"`)
    return project
  })
}

async function main([command, ...args]: string[]) {
  if (command === '--version' || command === '-v') {
    const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8')) as { version: string }
    return console.log(manifest.version)
  }
  // Before the interface opens, because nothing may be printed while it is open.
  await removeOldReports().catch((error: Error) => console.error(styleText('yellow', `Warning: old reports not deleted: ${error.message}`)))
  // Drops the deleted reports from the contents page.
  await updateIndex().catch((error: Error) => console.error(styleText('yellow', `Warning: list of reports not updated: ${error.message}`)))
  switch (command) {
    case undefined:
      if (!process.stdin.isTTY || !process.stdout.isTTY) return console.log(HELP)
      // Loaded only here, so that the other commands start without the interface.
      return (await import('./tui/main.ts')).startTui()
    case 'add':
      if (!args.length) throw new Error('usage: dependa-warden add <folder...>')
      return add(args)
    case 'remove':
      if (!args.length) throw new Error('usage: dependa-warden remove <name...>')
      await pick(args)
      return removeProjects(args)
    case 'list':
      for (const x of await loadProjects()) console.log(`${x.name}  ${short(x.path)}`)
      return
    case 'audit': {
      const { values, positionals } = parseArgs({
        args, allowPositionals: true, options: { all: { type: 'boolean' }, 'no-open': { type: 'boolean' } },
      })
      const projects = values.all ? await loadProjects() : await pick([...new Set(positionals)])
      if (!projects.length) throw new Error('usage: dependa-warden audit <name...> | --all [--no-open]')
      return runAudits(projects, process.stdout.isTTY && !values['no-open'])
    }
    case 'report': {
      const [project] = await pick(args.slice(0, 1))
      if (!project) {
        const page = await latestPage()
        if (!page) throw new Error('no HTML reports yet; run "dependa-warden audit"')
        return showPage(page, true)
      }
      const file = await latestReport(project.name)
      const failure = await lastFailure(project)
      const failed = failure && `the last audit of ${project.name} failed (${failure.date}): ${failure.error}`
      if (!file) throw new Error(failed ?? `no reports for ${project.name} yet`)
      if (failed) console.error(styleText('yellow', `Warning: ${failed}\nThis report is from an earlier audit.\n`))
      return console.log(await readFile(file, 'utf8'))
    }
    case 'help': case '--help': case '-h':
      return console.log(HELP)
    default:
      throw new Error(`unknown command "${command}"\n\n${HELP}`)
  }
}

main(process.argv.slice(2)).catch((error: Error) => fail(error.message))

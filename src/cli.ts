#!/usr/bin/env node
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { parseArgs, styleText } from 'node:util'
import * as p from '@clack/prompts'
import { detect } from './detect.ts'
import { openFile } from './open.ts'
import { summarize } from './report.ts'
import { runAudit, type ProjectRun } from './run.ts'
import { addProject, latestPage, latestReport, loadProjects, removeProjects, type Project } from './store.ts'

const HELP = `upgrader: audit dependencies across your Node.js projects

  upgrader                      choose an action and projects interactively
  upgrader add <folder...>      add projects
  upgrader remove <name...>     forget projects (their files are not touched)
  upgrader list                 show projects
  upgrader audit <name...>      audit some projects
  upgrader audit --all          audit every project
  upgrader report               open the latest HTML report in the browser
  upgrader report <name>        print a project's latest Markdown report

An audit writes one HTML page for all its projects and opens it in the browser;
--no-open only prints its path.
`

const short = (path: string) => path.replace(homedir(), '~')

async function add(folders: string[]) {
  for (const folder of folders) {
    try {
      const { project, added } = await addProject(folder)
      const { roots } = await detect(project.path)
      const found = roots.map((r) => `${r.pm}, ${r.manifests.size} package.json${r.path === '.' ? '' : ` in ${r.path}`}`).join('; ')
      console.log(`${added ? 'Added' : 'Already added'}: ${project.name} (${found || 'no supported lockfile, audit will fail'})`)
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
  const { vulnerabilities, outdated } = summarize(run.result)
  const warnings = new Set(run.result.warnings).size
  console.log(
    [
      `\n${styleText('bold', name)}`,
      `  vulnerable: ${styleText(run.result.vulnerabilities.length ? 'red' : warnings ? 'yellow' : 'green', vulnerabilities)}`,
      `  outdated:   ${outdated}`,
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
    if (!project) throw new Error(`unknown project "${name}"; run "upgrader list"`)
    return project
  })
}

/** Ends the program quietly when the user presses Esc or Ctrl+C. */
function answered<T>(value: T): Exclude<T, symbol> {
  if (p.isCancel(value)) {
    p.cancel('Cancelled')
    process.exit(0)
  }
  return value as Exclude<T, symbol>
}

async function interactive() {
  p.intro('upgrader')
  const projects = await loadProjects()
  const action = projects.length
    ? answered(
        await p.select({
          message: 'What do you want to do?',
          options: [
            { value: 'audit', label: 'Audit', hint: 'vulnerabilities and outdated packages, changes nothing' },
            { value: 'add', label: 'Add a project' },
            { value: 'remove', label: 'Remove projects from the list' },
          ],
        }),
      )
    : 'add'
  if (action === 'add') {
    const folder = answered(await p.text({ message: 'Project folder', placeholder: '~/projects/my-app', validate: (v) => (v?.trim() ? undefined : 'Enter a folder') }))
    return add([folder])
  }
  const names = answered(
    await p.multiselect({
      message: 'Which projects? (space to select, a for all, enter to confirm)',
      options: projects.map((x) => ({ value: x.name, label: x.name, hint: short(x.path) })),
    }),
  )
  if (action === 'remove') return removeProjects(names)
  return runAudits(await pick(names), true)
}

async function main([command, ...args]: string[]) {
  switch (command) {
    case undefined:
      if (!process.stdin.isTTY) return console.log(HELP)
      return interactive()
    case 'add':
      if (!args.length) throw new Error('usage: upgrader add <folder...>')
      return add(args)
    case 'remove':
      if (!args.length) throw new Error('usage: upgrader remove <name...>')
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
      if (!projects.length) throw new Error('usage: upgrader audit <name...> | --all [--no-open]')
      return runAudits(projects, process.stdout.isTTY && !values['no-open'])
    }
    case 'report': {
      const [project] = await pick(args.slice(0, 1))
      if (!project) {
        const page = await latestPage()
        if (!page) throw new Error('no HTML reports yet; run "upgrader audit"')
        return showPage(page, true)
      }
      const file = await latestReport(project.name)
      if (!file) throw new Error(`no reports for ${project.name} yet`)
      return console.log(await readFile(file, 'utf8'))
    }
    case 'help': case '--help': case '-h':
      return console.log(HELP)
    default:
      throw new Error(`unknown command "${command}"\n\n${HELP}`)
  }
}

main(process.argv.slice(2)).catch((error: Error) => fail(error.message))

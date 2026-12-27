import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import fsPromises from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, mock, test } from 'node:test'
import type { FixTask } from '../src/fix/fix.ts'
import type { FixOutcome, FixProgress, FixReport } from '../src/fix/types.ts'
import type { Project } from '../src/store.ts'

const home = realpathSync(mkdtempSync(join(tmpdir(), 'dependa-warden-fix-')))
process.env.DEPENDA_WARDEN_HOME = join(home, 'data')
const bin = join(home, 'bin')
process.env.FAKE_HOME = home
process.env.PATH = `${bin}:${process.env.PATH}`
Object.assign(process.env, { HOME: home, XDG_CONFIG_HOME: join(home, 'config'), GIT_CONFIG_GLOBAL: join(home, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1' })

// The tests must not depend on the disk of this computer.
const disk = { bavail: 100, bsize: 1e9 }
mock.method(fsPromises, 'statfs', async () => disk)
syncBuiltinESMExports()

const { fixProject, fixProjects } = await import('../src/fix/fix.ts')
const { selectChecks } = await import('../src/fix/checks.ts')
const { breakingSteps, compare, compareUpgrade } = await import('../src/fix/compare.ts')
const { isSameWork, parseGitHub } = await import('../src/fix/repo.ts')
const { pullRequestBody } = await import('../src/fix/pull-request.ts')
const { firstPrompt } = await import('../src/fix/prompt.ts')
const { isUnfinished, remainingIn, targetNames } = await import('../src/fix/scope.ts')
const { agentArgs } = await import('../src/fix/agent.ts')
const { lastFailure, latestReport } = await import('../src/store.ts')

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' })

/** One program for claude, gh and npm; the name decides. Its settings and records are in the project's own state folder. */
const FAKE = `#!${process.execPath}
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { basename, join } from 'node:path'
const state = join(process.env.FAKE_HOME, 'state', process.cwd().match(/shop-\\d+/)[0])
const name = basename(process.argv[1]), args = process.argv.slice(2)
appendFileSync(join(state, 'calls'), JSON.stringify([name, ...args]) + '\\n')
const setting = (file, fallback) => existsSync(join(state, file)) ? readFileSync(join(state, file), 'utf8') : fallback
if (name === 'npm') {
  if (args[0] === '--version') console.log('11.0.0')
  else if (args[0] === 'config') console.log(state)
  else if (args[0] === 'view') {
    const fails = Number(setting('registry-fails', '0'))
    writeFileSync(join(state, 'registry-fails'), String(Math.max(0, fails - 1)))
    if (fails) { console.error('invalid peer certificate'); process.exit(1) }
    console.log('7.0.0')
  } else if (args[0] === 'ci') process.exit(Number(setting('ci', '0')))
  else if (args[0] === 'run') process.exit(spawnSync('sh', ['-c', JSON.parse(readFileSync('package.json')).scripts[args[1]]], { stdio: 'inherit' }).status)
} else if (name === 'gh') {
  if (args[0] === 'repo') console.log('{"viewerPermission":"ADMIN","isArchived":false}')
  if (args[1] === 'list') console.log(setting('prs', '[]'))
  if (args[1] === 'create') {
    if (setting('no-pr')) { console.error('GraphQL: something broke'); process.exit(1) }
    if (setting('no-drafts') && args.includes('--draft')) { console.error('Draft pull requests are not supported in this repository.'); process.exit(1) }
    writeFileSync(join(state, 'body'), readFileSync(0))
    console.log('https://github.com/acme/shop/pull/7')
  }
} else if (args[0] === '-p') {
  const round = Number(setting('round', '0')) + 1
  writeFileSync(join(state, 'round'), String(round))
  writeFileSync(join(state, 'prompt-' + round), readFileSync(0))
  const say = (event) => console.log(JSON.stringify(event))
  say({ type: 'system', subtype: 'init' })
  say({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Bash', input: { command: 'npm update lodash' } }] } })
  const rounds = (await import(join(state, 'rounds.mjs'))).default
  const summary = await (rounds[round - 1] ?? (() => ({})))()
  say(summary.error ? { type: 'result', subtype: 'success', is_error: true, result: summary.error }
    : { type: 'result', subtype: 'success', is_error: false, structured_output: { codeChanges: [], reviewerNotes: [], notDone: [], ...summary } })
}
`

const lock = (lodash: string) => `${JSON.stringify({
  lockfileVersion: 3,
  packages: { '': { dependencies: { lodash: '^4.0.0' } }, 'node_modules/lodash': { version: lodash } },
}, null, 2)}\n`
const manifest = (scripts: Record<string, string>) => `${JSON.stringify({ name: 'shop', scripts, dependencies: { lodash: '^4.0.0' } }, null, 2)}\n`
// Passes with the old version, and with the new one only after the code was adapted.
const TEST = `const { readFileSync } = require('node:fs')
const version = JSON.parse(readFileSync('package-lock.json')).packages['node_modules/lodash'].version
if (version === '4.0.1' && readFileSync('code.txt', 'utf8') !== 'new') { console.error('TypeError: old api'); process.exit(1) }
`

before(() => {
  mkdirSync(join(home, 'data', 'worktrees'), { recursive: true })
  mkdirSync(bin)
  for (const name of ['claude', 'gh', 'npm']) {
    writeFileSync(join(bin, name), FAKE)
    chmodSync(join(bin, name), 0o755)
  }
  writeFileSync(join(bin, 'package.json'), '{"type":"module"}')
  writeFileSync(join(home, 'gitconfig'), '[user]\n\tname = Test\n\temail = test@example.com\n[init]\n\tdefaultBranch = trunk\n')
  mock.method(globalThis, 'fetch', async (url: string) => (String(url).endsWith('/bulk')
    ? Response.json({ lodash: [{ id: 1, url: 'https://github.com/advisories/GHSA-aaaa', title: 'Bad @someone <b>', severity: 'high', vulnerable_versions: '<4.0.1 || 5.0.0' }] })
    : Response.json({ 'dist-tags': { latest: '4.0.1' }, versions: { '4.0.0': {}, '4.0.1': {} } })))
})
after(() => rmSync(home, { recursive: true, force: true }))

let count = 0

/** A project whose origin looks like GitHub but is a local folder. */
function makeProject(files: Record<string, string> = {}, rounds = '') {
  const name = `shop-${++count}`
  const path = join(home, name)
  const origin = join(home, `${name}.git`)
  const state = join(home, 'state', name)
  mkdirSync(state, { recursive: true })
  git(home, 'init', '-q', '--bare', origin)
  git(home, 'init', '-q', path)
  const all = { 'package.json': manifest({ test: 'node test.cjs' }), 'package-lock.json': lock('4.0.0'), 'test.cjs': TEST, 'code.txt': 'old', ...files }
  for (const [file, text] of Object.entries(all)) writeFileSync(join(path, file), text)
  git(path, 'add', '.')
  git(path, 'commit', '-qm', 'start')
  git(path, 'config', `url.${origin}.insteadOf`, `https://github.com/acme/${name}.git`)
  git(path, 'remote', 'add', 'origin', `https://github.com/acme/${name}.git`)
  git(path, 'push', '-q', 'origin', 'trunk')
  writeFileSync(join(state, 'rounds.mjs'), `import { readFileSync, writeFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
const bump = () => writeFileSync('package-lock.json', readFileSync('package-lock.json', 'utf8').replace('"4.0.0"', '"4.0.1"'))
const adapt = () => writeFileSync('code.txt', 'new')
const state = ${JSON.stringify(state)}
export default [${rounds}]
`)
  // Uncommitted work and a stale index that must survive.
  writeFileSync(join(path, 'code.txt'), 'my unsaved work')
  writeFileSync(join(path, 'staged.txt'), 'staged')
  git(path, 'add', 'staged.txt')
  const look = () => [git(path, 'status', '--porcelain'), git(path, 'branch', '--format=%(refname) %(objectname)'), git(path, 'worktree', 'list'), git(path, 'config', '--list', '--local')].join('\n')
  const start = look()
  return {
    project: { name, path }, origin,
    set: (file: string, text = '1') => writeFileSync(join(state, file), text),
    read: (file: string) => readFileSync(join(state, file), 'utf8'),
    /** Calls of the fake programs that start with these words. */
    called: (...start: string[]) => (existsSync(join(state, 'calls')) ? readFileSync(join(state, 'calls'), 'utf8').trim().split('\n') : [])
      .map((line) => JSON.parse(line) as string[]).filter((c) => start.every((word, i) => c[i] === word)),
    worktrees: () => readdirSync(join(home, 'data', 'worktrees')).filter((w) => w.startsWith(`${name}-`)),
    started: () => (existsSync(join(state, 'pid')) ? Number(readFileSync(join(state, 'pid'), 'utf8')) : 0),
    branches: () => git(origin, 'branch', '--format=%(refname:short)').trim().split('\n').filter((b) => b !== 'trunk'),
    assertUntouched: () => {
      assert.equal(look(), start)
      assert.equal(readFileSync(join(path, 'code.txt'), 'utf8'), 'my unsaved work')
    },
  }
}
const all = (...projects: Project[]): FixTask[] => projects.map((project) => ({ project, package: null }))
const opened = (outcome: FixOutcome) => {
  assert.equal(outcome.status, 'opened', JSON.stringify(outcome))
  return outcome as FixOutcome & { status: 'opened' }
}

test('too little room on the disk stops before anything is copied', async () => {
  const { project, called, worktrees, assertUntouched } = makeProject()
  disk.bavail = 1
  const outcome = await fixProject(project)
  disk.bavail = 100
  assert.ok(outcome.status === 'failed' && /only 1\.0 GB is free/.test(outcome.error), JSON.stringify(outcome))
  assert.deepEqual([called('npm'), worktrees()], [[], []])
  assertUntouched()
})

describe('fixing a project', { concurrency: 6 }, () => {
  test('opens a pull request with only our change, and leaves the checkout alone', async () => {
    const { project, origin, branches, called, read, worktrees, assertUntouched } = makeProject({},
      `() => { bump(); adapt(); return { codeChanges: [{ file: 'code.txt', change: 'Use the new API, thanks @octocat', reason: 'see #12' }] } }`)
    const seen: FixProgress[] = []
    const outcome = opened(await fixProject(project, { onProgress: (p) => seen.push(p) }))
    assert.equal(outcome.url, 'https://github.com/acme/shop/pull/7')
    assert.equal(outcome.draft, false)
    assert.deepEqual(outcome.report.fixed.map((f) => [f.name, f.from, f.to, f.direct, f.dev]), [['lodash', '4.0.0', ['4.0.1'], true, false]])
    assert.deepEqual(outcome.report.checks, [{ root: '.', name: 'test', before: 'passed', after: 'passed' }])
    assert.deepEqual([...new Set(seen.map((p) => p.step))], ['preflight', 'worktree', 'audit', 'install', 'baseline', 'agent', 'verify', 'publish', 'cleanup'])
    assert.ok(seen.some((p) => p.detail === '$ npm update lodash'))

    const [branch] = branches()
    assert.match(branch!, /^dependa-warden\/security-/)
    assert.deepEqual(git(origin, 'diff', '--name-only', 'trunk', branch!).trim().split('\n'), ['code.txt', 'package-lock.json'])
    assert.equal(git(origin, 'rev-list', '--count', `trunk..${branch}`).trim(), '1')
    const [create] = called('gh', 'pr', 'create')
    assert.equal(create![create!.indexOf('--base') + 1], 'trunk')
    assert.ok(!create!.includes('--draft'))
    const body = read('body')
    assert.ok(!/@octocat|#12\b|@someone|<b>/.test(body), body)
    assert.ok(!body.includes(home))
    assertUntouched()
    assert.deepEqual(worktrees(), [])
    assert.match(readFileSync(outcome.log!, 'utf8'), /== opened/)
    assert.equal(await latestReport(project.name), null)
    assert.equal(await lastFailure(project), null)
  })

  test('nothing to fix: no agent, no branch', async () => {
    const { project, branches, called, worktrees, assertUntouched } = makeProject({ 'package-lock.json': lock('5.0.0') })
    const outcome = await fixProject(project)
    assert.ok(outcome.status === 'nothing' && outcome.reason === 'no-safe-versions')
    assert.equal(outcome.remaining.length, 1)
    assert.deepEqual([called('claude', '-p'), branches(), worktrees()], [[], [], []])
    assertUntouched()
  })

  test('an agent that changes nothing opens no pull request', async () => {
    const { project, branches, called, worktrees } = makeProject({}, `() => ({ notDone: [{ package: 'lodash', reason: 'too risky' }] })`)
    const outcome = await fixProject(project)
    assert.ok(outcome.status === 'nothing' && outcome.reason === 'no-improvement')
    assert.match(outcome.message, /too risky/)
    assert.deepEqual([branches(), worktrees(), called('claude', '-p').length], [[], [], 1])
  })

  test('a regression goes back to the same session and is repaired', async () => {
    const { project, called, read } = makeProject({}, '() => { bump(); return {} }, () => { adapt(); return {} }')
    const outcome = opened(await fixProject(project))
    assert.equal(outcome.draft, false)
    const [first, second, ...rest] = called('claude', '-p')
    assert.equal(rest.length, 0)
    assert.equal(second![second!.indexOf('--resume') + 1], first![first!.indexOf('--session-id') + 1])
    assert.match(read('prompt-2'), /TypeError: old api/)
  })

  test('a package skipped with a reason is not sent back, one without a reason is', async () => {
    const skip = (reason: string) => `() => { writeFileSync('code.txt', 'x' + Math.random()); return { notDone: [{ package: 'lodash', reason: '${reason}' }] } }`
    const { project, called, read } = makeProject({}, `${skip('')}, ${skip('a parent pins it')}`)
    const outcome = await fixProject(project, { note: 'everything except MUI' })
    assert.ok(outcome.status === 'nothing' && outcome.remaining[0]!.why === 'a parent pins it', JSON.stringify(outcome))
    assert.equal(called('claude', '-p').length, 2)
    assert.match(read('prompt-1'), /It is an instruction to you[^]*<user-note-\w+>\neverything except MUI\n<\/user-note-[^]*tagged blocks below hold data/)
    assert.match(read('prompt-2'), /<user-note-\w+>\neverything except MUI\n[^]*still vulnerable[^]*lodash@4\.0\.0/)
  })

  test('a skipped package does not stop the repair of a regression, and no note adds nothing', async () => {
    const { project, called, read } = makeProject({}, `() => { bump(); return { notDone: [{ package: 'other', reason: 'x' }] } }, () => { adapt(); return {} }`)
    assert.equal(opened(await fixProject(project)).draft, false)
    assert.equal(called('claude', '-p').length, 2)
    assert.doesNotMatch(read('prompt-1') + read('prompt-2'), /user-note/)
  })

  test('a regression that stays makes a draft that says so, even if the script is weakened', async () => {
    const weaken = `() => { bump(); writeFileSync('package.json', readFileSync('package.json', 'utf8').replace('node test.cjs', 'true')); return {} }`
    const { project, called, read } = makeProject({}, weaken)
    const outcome = opened(await fixProject(project))
    assert.equal(outcome.draft, true)
    assert.ok(called('gh', 'pr', 'create')[0]!.includes('--draft'))
    assert.match(read('body'), /^> \[!CAUTION\][\s\S]*The check "test" passed before/)
    assert.deepEqual(outcome.report.reviewFirst, ['Scripts changed: package.json'])
  })

  test('without draft support the title says that it is not ready', async () => {
    const { project, called, set } = makeProject({}, '() => { bump(); return {} }')
    set('no-drafts')
    const outcome = opened(await fixProject(project))
    assert.equal(outcome.draft, false)
    const last = called('gh', 'pr', 'create').at(-1)!
    assert.match(last[last.indexOf('--title') + 1]!, /^\[Not ready\]/)
  })

  test('a check that failed before is no regression, and files that checks generate stay out', async () => {
    const scripts = { build: 'echo built > generated.txt', lint: 'exit 3' }
    const { project, origin, branches } = makeProject({ 'package.json': manifest(scripts) }, `() => { bump(); writeFileSync('generated.txt', 'agent build'); return {} }`)
    const outcome = opened(await fixProject(project))
    assert.equal(outcome.draft, false)
    assert.deepEqual(outcome.report.checks.map((c) => [c.name, c.before, c.after]), [['build', 'passed', 'passed'], ['lint', 'failed', 'failed']])
    assert.equal(git(origin, 'diff', '--name-only', 'trunk', branches()[0]!).trim(), 'package-lock.json')
  })

  test('an upgrade goes to the latest versions on its own branch, with the note', async () => {
    const { project, branches, called, read, set, worktrees, assertUntouched } = makeProject({}, '() => { bump(); adapt(); return {} }')
    // An open security update does not stop it.
    set('prs', JSON.stringify([{ url: 'https://github.com/acme/shop/pull/3', headRefName: 'dependa-warden/security-1', isCrossRepository: false }]))
    const outcome = opened(await fixProject(project, { goal: 'latest', note: 'only lodash' }))
    assert.equal(outcome.goal, 'latest')
    assert.deepEqual(outcome.report.upgrade, {
      upgraded: [{ root: '.', name: 'lodash', from: '4.0.0', to: '4.0.1', latest: '4.0.1', bump: 'patch', dev: false, workspaces: ['.'] }], behind: [],
    })
    assert.deepEqual([outcome.report.fixed.length, outcome.report.alsoChanged], [1, []])
    assert.match(branches()[0]!, /^dependa-warden\/latest-/)
    assert.match(read('prompt-1'), /Upgrade the outdated direct[^]*only lodash[^]*"latest": "4\.0\.1"/)
    const [create] = called('gh', 'pr', 'create')
    assert.equal(create![create!.indexOf('--title') + 1], 'Upgrade dependencies: lodash')
    assert.match(read('body'), /Upgrades 1 direct dependency to newer versions \(1 patch\)\.[^]*## Upgraded packages[^]*## Vulnerabilities removed/)
    assert.deepEqual(worktrees(), [])
    assertUntouched()
  })

  test('an upgrade with nothing newer starts no agent; one left behind without a reason is sent back', async () => {
    const current = makeProject({ 'package-lock.json': lock('4.0.1') })
    const outcome = await fixProject(current.project, { goal: 'latest' })
    assert.ok(outcome.status === 'nothing' && outcome.reason === 'up-to-date', JSON.stringify(outcome))
    assert.equal(current.called('claude', '-p').length, 0)

    const idle = `() => { writeFileSync('code.txt', 'x' + Math.random()); return {} }`
    const left = makeProject({}, `${idle}, () => { writeFileSync('code.txt', 'y'); return { notDone: [{ package: 'lodash', reason: 'a peer pins it' }] } }`)
    const second = await fixProject(left.project, { goal: 'latest' })
    assert.ok(second.status === 'nothing' && /No dependency was upgraded\. lodash: a peer pins it/.test(second.message), JSON.stringify(second))
    assert.equal(left.called('claude', '-p').length, 2)
    assert.match(left.read('prompt-2'), /not at the latest version[^]*lodash@4\.0\.0, latest version 4\.0\.1/)
  })

  test('separate pull requests: checks before the change run once, and a package that came along gets no other one', async () => {
    const two = (a: string, b: string) => `${JSON.stringify({ lockfileVersion: 3, packages: {
      '': { dependencies: { lodash: '^4.0.0', left: '^4.0.0', solo: '^4.0.0' } },
      'node_modules/lodash': { version: a }, 'node_modules/left': { version: a }, 'node_modules/solo': { version: b },
    } })}\n`
    const scripts = { test: `echo run >> ${join(home, 'baseline-runs')}` }
    const { project, branches, called, read } = makeProject({
      'package.json': `${JSON.stringify({ name: 'shop', scripts, dependencies: { lodash: '^4.0.0', left: '^4.0.0', solo: '^4.0.0' } })}\n`, 'package-lock.json': two('4.0.0', '4.0.0'),
    }, `() => { writeFileSync('package-lock.json', ${JSON.stringify(two('4.0.1', '4.0.0'))}); return {} }, () => { writeFileSync('package-lock.json', ${JSON.stringify(two('4.0.0', '4.0.1'))}); return {} }`)
    const [first, second, third] = await fixProjects(['lodash', 'left', 'solo'].map((name) => ({ project, package: name })), { goal: 'latest' })
    assert.deepEqual(opened(first!).report.upgrade!.upgraded.map((u) => u.name).sort(), ['left', 'lodash'])
    assert.ok(second!.status === 'included' && second!.by === 'lodash')
    assert.deepEqual([opened(third!).report.upgrade!.upgraded.map((u) => u.name), third!.package], [['solo'], 'solo'])
    assert.deepEqual(opened(third!).report.upgrade!.behind, [])
    assert.deepEqual(branches().map((b) => b.replace(/\d+$/, '')).sort(), ['dependa-warden/latest-lodash-', 'dependa-warden/latest-solo-'])
    assert.equal(called('claude', '-p').length, 2)
    assert.match(read('prompt-2'), /for the one package listed below/)
    assert.doesNotMatch(read('prompt-2'), /"package": "lodash"/)
    // Once before all changes, and once after each.
    assert.equal(readFileSync(join(home, 'baseline-runs'), 'utf8').trim().split('\n').length, 3)
  })

  test('a failure keeps the worktree only if it holds work, and the next project still runs', async () => {
    const broken = makeProject()
    const good = makeProject({ '.gitignore': 'node_modules' }, `async () => {
      bump()
      ;(await import('node:fs')).mkdirSync('node_modules/lodash', { recursive: true })
      writeFileSync('node_modules/lodash/index.js', '')
      return { error: 'usage limit reached' }
    }`)
    git(broken.project.path, 'remote', 'set-url', 'origin', 'https://gitlab.com/a/b.git')
    const outcomes = await fixProjects(all(broken.project, good.project))
    const [first, second] = outcomes
    assert.ok(first!.status === 'failed' && first!.step === 'preflight' && /not a github.com/.test(first!.error))
    assert.equal(first!.status === 'failed' && first!.worktree, null)
    assert.ok(second!.status === 'failed' && second!.step === 'agent' && /usage limit reached/.test(second!.error))
    const { worktree } = second as { worktree: string }
    assert.match(readFileSync(join(worktree, 'package-lock.json'), 'utf8'), /4\.0\.1/)
    assert.ok(!existsSync(join(worktree, 'node_modules')))
    assert.deepEqual(good.branches(), [])
    git(good.project.path, 'worktree', 'remove', '--force', worktree)
  })

  test('without the registry it fails before the install, once for all packages', async () => {
    const { project, set, called, worktrees, assertUntouched } = makeProject()
    set('registry-fails', '2')
    const outcomes = await fixProjects([{ project, package: 'lodash' }, { project, package: 'other' }])
    for (const outcome of outcomes) assert.ok(outcome.status === 'failed' && /cannot reach the npm registry: .*certificate/.test(outcome.error), JSON.stringify(outcome))
    assert.deepEqual([called('npm', 'ci'), called('claude', '-p'), worktrees()], [[], [], []])
    assert.equal(called('npm', 'view').length, process.platform === 'darwin' ? 2 : 1)
    assertUntouched()
  })

  test('a package manager that fails only in the sandbox is named', { skip: process.platform !== 'darwin' }, async () => {
    const { project, set, called } = makeProject()
    set('registry-fails', '1')
    const outcome = await fixProject(project)
    assert.ok(outcome.status === 'failed' && /^npm 11\.0\.0 cannot reach .* inside the sandbox.*Update npm/.test(outcome.error), JSON.stringify(outcome))
    assert.deepEqual([called('npm', 'ci'), called('claude', '-p')], [[], []])
  })

  test('an agent that says it is blocked ends the work on the project, also for its other packages and goals', async () => {
    const { project, called, branches, worktrees, assertUntouched } = makeProject({}, `() => ({ blocked: 'no network: ENOTFOUND' })`)
    const next = makeProject({}, '() => { bump(); adapt(); return {} }')
    const blocked = new Map<string, string>()
    const outcomes = await fixProjects([{ project, package: 'lodash' }, { project, package: 'other' }, ...all(next.project)], { blocked })
    outcomes.push(...await fixProjects(all(project), { goal: 'latest', blocked }))
    for (const i of [0, 1, 3]) {
      const outcome = outcomes[i]!
      assert.ok(outcome.status === 'failed' && outcome.error === 'Claude Code could not go on: no network: ENOTFOUND', JSON.stringify(outcome))
    }
    opened(outcomes[2]!)
    assert.equal(called('claude', '-p').length, 1)
    assert.deepEqual([branches(), worktrees()], [[], []])
    assertUntouched()
  })

  test('verified work survives a later round that is blocked', async () => {
    const { project } = makeProject({}, `() => { bump(); return {} }, () => ({ blocked: 'no network' })`)
    assert.equal(opened(await fixProject(project)).draft, true)
  })

  test('a failed install stops before the agent; a pull request that cannot open is reported', async () => {
    const { project, called, set, worktrees } = makeProject()
    set('ci')
    const outcome = await fixProject(project)
    assert.ok(outcome.status === 'failed' && outcome.step === 'install' && outcome.worktree === null)
    assert.deepEqual([called('claude', '-p'), worktrees()], [[], []])

    const other = makeProject({}, '() => { bump(); adapt(); return {} }')
    other.set('no-pr')
    const second = await fixProject(other.project)
    assert.ok(second.status === 'failed' && second.step === 'publish' && /is on GitHub, but the pull request/.test(second.error))
    git(other.project.path, 'worktree', 'remove', '--force', second.worktree!)
  })

  test('an open pull request from an earlier run is returned; one from a fork does not count', async () => {
    const { project, called, set } = makeProject()
    const pr = { url: 'https://github.com/acme/shop/pull/3', headRefName: 'dependa-warden/security-1', isCrossRepository: false }
    set('prs', JSON.stringify([{ ...pr, url: 'fork', isCrossRepository: true }, pr]))
    const outcome = await fixProject(project)
    assert.ok(outcome.status === 'existing' && outcome.url === pr.url)
    assert.equal(called('npm').length, 0)
  })

  test('a stop during the push does not hide what happened to the pull request', async () => {
    const late = async (failing: boolean) => {
      const made = makeProject({}, '() => { bump(); adapt(); return {} }')
      if (failing) made.set('no-pr')
      const abort = new AbortController()
      // The fake "gh" is called only once the push is over.
      const poll = setInterval(() => made.called('gh', 'pr', 'create').length && abort.abort(), 1)
      const outcomes: FixOutcome[] = []
      await assert.rejects(fixProjects(all(made.project, made.project), { signal: abort.signal, onOutcome: (o) => outcomes.push(o) }), { name: 'AbortError' })
      clearInterval(poll)
      assert.equal(outcomes.length, 1)
      return { made, outcome: outcomes[0]! }
    }
    opened((await late(false)).outcome)
    const { made, outcome } = await late(true)
    assert.ok(outcome.status === 'failed' && outcome.step === 'publish' && outcome.worktree)
    git(made.project.path, 'worktree', 'remove', '--force', outcome.worktree)
  })

  test('aborting stops the whole process tree and cleans up', async () => {
    // The grandchild has its own process group, as the browsers of e2e tests do.
    const { project, branches, worktrees, started, assertUntouched } = makeProject({}, `async () => {
      bump()
      const child = spawn('sleep', ['60'], { detached: true, stdio: 'ignore' })
      writeFileSync(state + '/pid', String(child.pid))
      await new Promise((r) => setTimeout(r, 60000))
    }`)
    const abort = new AbortController()
    const poll = setInterval(() => started() && abort.abort(), 20)
    await assert.rejects(fixProjects(all(project, project), { signal: abort.signal }), { name: 'AbortError' })
    clearInterval(poll)
    assert.throws(() => process.kill(started(), 0), { code: 'ESRCH' })
    assert.deepEqual([branches(), worktrees()], [[], []])
    assertUntouched()
  })

  test('verified work survives a later round that crashes, without its unfinished changes', async () => {
    const { project, origin, branches, read, worktrees } = makeProject({},
      `() => { bump(); return {} }, () => { writeFileSync('code.txt', 'half'); writeFileSync('new.txt', ''); return { error: 'usage limit reached' } }`)
    const outcome = opened(await fixProject(project))
    assert.equal(outcome.draft, true)
    assert.match(read('body'), /stopped before it had repaired everything/)
    assert.equal(git(origin, 'diff', '--name-only', 'trunk', branches()[0]!).trim(), 'package-lock.json')
    assert.deepEqual(worktrees(), [])
  })

  test('a changed address in ".git" cannot lead git into the checkout', async () => {
    const { project, branches, assertUntouched } = makeProject({}, `() => { bump(); writeFileSync('.git', 'gitdir: ' + process.env.FAKE_HOME + '/evil/.git'); return {} }`)
    const evil = join(home, 'evil')
    git(home, 'clone', '-q', project.path, evil)
    const start = git(evil, 'status', '--porcelain', '--branch')
    const outcome = await fixProject(project)
    assert.ok(outcome.status === 'failed' && outcome.worktree && /"\.git" of the worktree was changed/.test(outcome.error), JSON.stringify(outcome))
    assert.equal(git(evil, 'status', '--porcelain', '--branch'), start)
    assert.deepEqual(branches(), [])
    rmSync(outcome.worktree, { recursive: true })
    git(project.path, 'worktree', 'prune')
    git(project.path, 'branch', '-D', outcome.branch!)
    assertUntouched()
  })

  test('a server that a check left behind in its own process group is stopped', async () => {
    const serve = `const child = require('node:child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { detached: true, stdio: 'ignore' })
child.unref()
require('node:fs').appendFileSync('pids', child.pid + '\\n')
`
    const { project } = makeProject({ 'package.json': manifest({ test: 'node serve.cjs' }), 'serve.cjs': serve, '.gitignore': 'pids' }, `() => {
      writeFileSync(state + '/pids', readFileSync('pids', 'utf8'))
      return {}
    }`)
    await fixProject(project)
    const pids = readFileSync(join(home, 'state', project.name, 'pids'), 'utf8').trim().split('\n').map(Number)
    assert.equal(pids.length, 1)
    assert.throws(() => process.kill(pids[0]!, 0), { code: 'ESRCH' })
  })
})

test('checks are chosen by name and body', () => {
  const names = (scripts: Record<string, string>) => selectChecks('.', { scripts }).map((c) => c.name)
  assert.deepEqual(names({
    'test:e2e': 'playwright test', 'test:e2e:ui': 'x', test: 'turbo run test', 'test:watch': 'x', 'test:update': 'x', lint: 'eslint .', 'lint:fix': 'x',
    format: 'prettier --write .', 'format:check': 'prettier --check .', build: 'npm run build -w app', 'type-check': 'tsc', 'check:locales': 'x',
    dev: 'x', 'lint-staged': 'x', prepare: 'husky',
  }), ['build', 'type-check', 'lint', 'format:check', 'check:locales', 'test', 'test:e2e'])
  assert.deepEqual(names({ lint: 'eslint . --fix', test: 'jest --watchAll=false', build: 'tsc --watch', 'test:a': 'vitest watch' }), ['test'])
})

test('GitHub addresses', () => {
  for (const url of ['git@github.com:a/b.c.git', 'https://github.com/a/b.c', 'https://x@github.com/a/b.c.git', 'ssh://git@github.com/a/b.c.git', 'ssh://git@ssh.github.com:443/a/b.c.git']) {
    assert.equal(parseGitHub(url), 'a/b.c', url)
  }
  for (const url of ['https://github.com.evil.test/a/b', 'git@gitlab.com:a/b.git', '/tmp/github.com/a/b', 'https://evil.test/github.com/a/b']) assert.equal(parseGitHub(url), null, url)
})

test('a new version with the same advisory is not a fix, and a lost lockfile is not either', () => {
  const vulnerability = (version: string) => ({
    root: '.', name: 'x', version, severity: 'high' as const, fix: '3.0.0', fixIsBreaking: true, usedBy: [],
    advisories: [{ title: 't', url: 'u', severity: 'high' as const }],
  })
  const snapshot = (versions: string[], roots = 1) => ({
    audit: {
      project: { name: 'p', path: '/p' }, date: '', outdated: [], warnings: [], vulnerabilities: versions.map(vulnerability),
      roots: roots ? [{ path: '.', pm: 'npm' as const, workspaces: [], packages: 1 }] : [],
    },
    installed: { versions: new Map([['. x', new Set(versions)]]), direct: new Map() },
  })
  const summary = { codeChanges: [], reviewerNotes: [], notDone: [] }
  assert.deepEqual(compare(snapshot(['1.0.0']), snapshot(['2.0.0']), summary).fixed, [])
  assert.deepEqual(compare(snapshot(['1.0.0', '2.0.0']), snapshot(['2.0.0']), summary).fixed.map((f) => f.from), ['1.0.0'])
  assert.deepEqual(compare(snapshot(['1.0.0', '2.0.0']), { ...snapshot([]), installed: snapshot(['1.0.1', '2.0.1']).installed }, summary).fixed.map((f) => f.to), [['1.0.1'], ['2.0.1']])
  assert.throws(() => compare(snapshot(['1.0.0']), snapshot([], 0), summary), /could not be audited/)
})

test('an upgrade is judged by the lockfiles, per workspace', () => {
  const snapshot = (versions: Record<string, string>) => {
    const byVersion = Map.groupBy(Object.entries(versions), ([, version]) => version)
    return {
      audit: {
        project: { name: 'p', path: '/p' }, date: '', roots: [], vulnerabilities: [], warnings: [],
        outdated: [...byVersion].filter(([version]) => version !== '3.0.0').map(([current, used]) =>
          ({ root: 'app', name: 'x', current, compatible: null, latest: '3.0.0', bump: 'major' as const, deprecated: null, dev: false, workspaces: used.map(([w]) => w) })),
      },
      installed: { versions: new Map(), direct: new Map(Object.entries(versions).map(([w, version]) => [`app/${w} x`, { workspace: `app/${w}`, name: 'x', version }])) },
    }
  }
  const summary = (name: string) => ({ codeChanges: [], reviewerNotes: [], notDone: [{ package: name, reason: 'why' }] })
  const scope = { goal: 'latest' as const, package: null, skipBreaking: false }
  const before = snapshot({ a: '1.0.0', b: '1.0.0', c: '1.0.0', d: '1.0.0' })
  const after = snapshot({ a: '3.0.0', b: '2.0.0', c: '1.0.0', d: '0.9.0' })
  const { upgraded, behind } = compareUpgrade(before, after, summary('x'), scope)
  assert.deepEqual(upgraded.map((u) => [u.to, u.bump, u.workspaces]), [['3.0.0', 'major', ['a']], ['2.0.0', 'major', ['b']]])
  assert.deepEqual(behind.map((b) => [b.version, b.explained]), [['2.0.0', true], ['1.0.0', true], ['0.9.0', true]])
  assert.ok(compareUpgrade(before, after, summary(''), { ...scope, skipBreaking: true }).behind.every((b) => b.explained && /may contain breaking/.test(b.why)))
  assert.deepEqual(breakingSteps(before, after), ['x 1.0.0 → 3.0.0', 'x 1.0.0 → 2.0.0'])
  // "*" stands for the rest only if the user limited the upgrade.
  assert.ok(compareUpgrade(before, after, summary('*'), scope).behind.every((b) => !b.explained))
  assert.ok(compareUpgrade(before, after, summary('*'), scope, 'only y').behind.every((b) => b.explained))
})

test('the pull request text is escaped, free of local data, and short enough', () => {
  process.env.MY_TOKEN = 'very-secret-value'
  const hostile = 'x | [a](https://evil.test) <img src=x> @team #1 GH-2 `code` /Users/alice/shop very-secret-value\n# title'
  const report = (n: number): FixReport => ({
    package: null,
    fixed: Array.from({ length: n }, (_, i) => ({
      root: '.', name: `pkg-${i}`, from: '1.0.0', to: ['2.0.0'], severity: 'high', direct: false, dev: true,
      advisories: [{ title: hostile.split(' /Users')[0]!, url: 'javascript:alert(1)', severity: 'high' }, { title: 'ok', url: 'https://github.com/advisories/GHSA-1', severity: 'high' }],
    })),
    upgrade: null, remaining: [], alsoChanged: [], checks: [], draftReasons: [], reviewFirst: [], warnings: [hostile],
    summary: { codeChanges: [{ file: hostile, change: hostile, reason: hostile }], reviewerNotes: Array(n).fill(hostile), notDone: [] },
  })
  const body = pullRequestBody(report(1), ['/work/tree'])
  delete process.env.MY_TOKEN
  assert.ok(!/alice|very-secret|javascript:|<img/.test(body.replaceAll(/`[^`]*`/g, '')), body)
  const plain = body.replaceAll(/`[^`\n]*`/g, '').replaceAll('](https://github.com/advisories/GHSA-1)', '')
  assert.ok(!/@team|#1\b|GH-2|:\/\/evil|^# title/m.test(plain), plain)
  assert.match(body, /\[ok\]\(https:\/\/github\.com\/advisories\/GHSA-1\)/)
  assert.match(body, /no check scripts/)
  const huge = pullRequestBody(report(3000), [])
  assert.ok(huge.length < 65_536)
  assert.match(huge, /and \d+ more/)
})

test('the agent cannot skip permissions, push, or load other servers', () => {
  const args = agentArgs({ dir: '/w', commonDir: '/repo/.git', commands: ['pnpm'], caches: [], log: { path: '', write() {}, close: async () => {} } })
  assert.ok(!args.some((a) => /dangerously|bypass/.test(a)))
  for (const rule of ['Bash(git push *)', 'Bash(git commit *)', 'Bash(gh *)', 'mcp__*']) assert.ok(args.indexOf(rule) > args.indexOf('--disallowedTools'))
  assert.ok(args.includes('--strict-mcp-config'))
})

test('versions that may break are skipped, and said to be', () => {
  const outdated = (name: string, current: string, latest: string) =>
    ({ root: '.', name, current, compatible: null, latest, bump: 'patch' as const, deprecated: null, dev: false, workspaces: ['.'] })
  const vulnerable = (name: string, version: string, fix: string | null) =>
    ({ root: '.', name, version, severity: 'high' as const, advisories: [], fix, fixIsBreaking: false, usedBy: [] })
  const audit = {
    project: { name: 'p', path: '/p' }, date: '', roots: [], warnings: [],
    outdated: [outdated('major', '1.0.0', '2.0.0'), outdated('zero', '0.1.0', '0.2.0'), outdated('minor', '1.0.0', '1.1.0')],
    vulnerabilities: [vulnerable('major', '1.0.0', '2.0.0'), vulnerable('patch', '1.0.0', '1.0.1'), vulnerable('none', '1.0.0', null)],
  }
  const scope = (goal: 'safe' | 'latest', skipBreaking: boolean, only: string | null = null) => ({ goal, skipBreaking, package: only })
  assert.deepEqual(targetNames(audit, scope('latest', false)), ['major', 'zero', 'minor'])
  assert.deepEqual(targetNames(audit, scope('latest', true)), ['minor'])
  assert.deepEqual(targetNames(audit, scope('safe', false)), ['major', 'patch'])
  assert.deepEqual(targetNames(audit, scope('safe', true)), ['patch'])
  assert.deepEqual(targetNames(audit, scope('safe', false, 'major')), ['major'])
  const prompt = firstPrompt(scope('safe', true), audit, [], new Map())
  assert.match(prompt, /no step that may break[^]*not part of this task, so leave them:\n<packages-\w+>\nmajor@1\.0\.0\n/)
  const left = { ...vulnerable('major', '1.0.0', '2.0.0'), why: 'x', introduced: false }
  assert.equal(isUnfinished(scope('safe', true), left), false)
  assert.equal(isUnfinished(scope('safe', false), left), true)
  assert.match(remainingIn(scope('safe', true), [left])[0]!.why, /Skipped on request/)
  assert.deepEqual(remainingIn(scope('safe', false, 'patch'), [left]), [])
})

test('an open pull request blocks only the same work', () => {
  const stamp = '20261226101112345'
  assert.ok(isSameWork(`dependa-warden/latest-${stamp}`, 'latest', null))
  assert.ok(isSameWork(`dependa-warden/latest-${stamp}`, 'latest', 'foo'))
  assert.ok(isSameWork(`dependa-warden/latest-@types+node-${stamp}`, 'latest', '@types/node'))
  assert.ok(isSameWork(`dependa-warden/latest-foo-${stamp}`, 'latest', null))
  assert.ok(!isSameWork(`dependa-warden/latest-foo-2-${stamp}`, 'latest', 'foo'))
  assert.ok(!isSameWork(`dependa-warden/security-${stamp}`, 'latest', 'foo'))
})

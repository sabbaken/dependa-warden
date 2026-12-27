import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, mock, test } from 'node:test'

const home = realpathSync(mkdtempSync(join(tmpdir(), 'dependa-warden-latest-')))
process.env.DEPENDA_WARDEN_HOME = join(home, 'data')
Object.assign(process.env, { HOME: home, XDG_CONFIG_HOME: join(home, 'config'), GIT_CONFIG_GLOBAL: join(home, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1' })
writeFileSync(join(home, 'gitconfig'), '[user]\n\tname = Test\n\temail = test@example.com\n[init]\n\tdefaultBranch = trunk\n')
after(() => rmSync(home, { recursive: true, force: true }))
const { auditLatest } = await import('../src/latest.ts')

mock.method(globalThis, 'fetch', async (url: string) => (String(url).endsWith('/bulk')
  ? Response.json({}) : Response.json({ 'dist-tags': { latest: '9.0.0' }, versions: { '9.0.0': {} } })))

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' })
function write(dir: string, version: string) {
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'package.json'), '{"dependencies":{"lodash":"*"}}')
  writeFileSync(join(dir, 'package-lock.json'), JSON.stringify({
    lockfileVersion: 3, packages: { '': { dependencies: { lodash: '*' } }, 'node_modules/lodash': { version } },
  }))
}
function commit(repo: string, version: string, ...folders: string[]) {
  for (const folder of folders) write(join(repo, folder), version)
  git(repo, 'add', '.')
  git(repo, 'commit', '-qm', version)
}

/** The user's checkout is on a feature branch with unsaved changes, and somebody has pushed to the default branch since. */
function behind(name: string, ...folders: string[]) {
  const [origin, other, mine] = ['git', 'other', 'mine'].map((kind) => join(home, `${name}-${kind}`)) as [string, string, string]
  git(home, 'init', '-q', '--bare', origin)
  git(home, 'clone', '-q', origin, other)
  commit(other, '1.0.0', ...folders)
  git(other, 'push', '-q', 'origin', 'trunk')
  git(home, 'clone', '-q', origin, mine)
  git(mine, 'checkout', '-qb', 'feature')
  commit(mine, '2.0.0', ...folders)
  for (const folder of folders) write(join(mine, folder), '3.0.0')
  commit(other, '4.0.0', ...folders)
  git(other, 'push', '-q', 'origin', 'trunk')
  return { origin, mine, newest: git(other, 'rev-parse', 'HEAD').trim() }
}
const state = (repo: string) => [git(repo, 'status', '--porcelain', '-b'), git(repo, 'for-each-ref'), git(repo, 'diff')].join('\n')

test('the newest commit of the default branch is audited, and the checkout is not changed', async () => {
  const { mine, newest } = behind('one', '.')
  const before = state(mine)
  const result = await auditLatest({ name: 'one', path: mine })
  assert.deepEqual(result.outdated.map((o) => o.current), ['4.0.0'])
  assert.deepEqual(result.source, { branch: 'trunk', commit: newest })
  assert.equal(result.project.path, mine)
  assert.equal(state(mine), before)
})

test('projects in folders of one repository are audited at the same time', async () => {
  const { mine } = behind('mono', 'a', 'b')
  const results = await Promise.all(['a', 'b'].map((name) => auditLatest({ name, path: join(mine, name) })))
  for (const { roots, outdated } of results) {
    assert.deepEqual(roots.map((r) => r.path), ['.'])
    assert.deepEqual(outdated.map((o) => o.current), ['4.0.0'])
  }
})

test('without the newest version the audit fails', async () => {
  const { mine, origin } = behind('offline', '.')
  rmSync(origin, { recursive: true })
  await assert.rejects(auditLatest({ name: 'offline', path: mine }), /cannot get the latest version from "origin"/)
  git(mine, 'remote', 'remove', 'origin')
  await assert.rejects(auditLatest({ name: 'offline', path: mine }), /cannot get the latest version from "origin"/)
  await assert.rejects(auditLatest({ name: 'gone', path: join(home, 'gone') }), /folder not found/)
})

test('a stopped audit rejects with the reason of the stop', async () => {
  const { mine } = behind('stopped', '.')
  const abort = new AbortController()
  const run = auditLatest({ name: 'stopped', path: mine }, abort.signal)
  abort.abort()
  await assert.rejects(run, { name: 'AbortError' })
})

import assert from 'node:assert/strict'
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { brewPrefix, newerVersion, selfUpdate } from '../src/self-update.ts'

test('only a copy installed by Homebrew can update itself', () => {
  assert.equal(brewPrefix('/opt/homebrew/Cellar/dependa-warden/1.0.0/libexec/src/self-update.ts'), '/opt/homebrew')
  assert.equal(brewPrefix('/Users/me/dependa-warden/src/self-update.ts'), null)
})

test('the version comes from the formula and must be newer', async () => {
  const template = await readFile(new URL('../packaging/dependa-warden.rb', import.meta.url), 'utf8')
  const formula = (version: string) => template.replace('@URL@', `https://github.com/sabbaken/dependa-warden/archive/refs/tags/v${version}.tar.gz`)
  assert.equal(newerVersion(formula('1.10.0'), '1.9.0'), '1.10.0')
  assert.equal(newerVersion(formula('1.9.0'), '1.9.0'), null)
  assert.equal(newerVersion(formula('1.8.0'), '1.9.0'), null)
  assert.equal(newerVersion(formula('1.x'), '1.0.0'), null)
  assert.equal(newerVersion('404: Not Found', '1.0.0'), null)
})

/** A Homebrew folder with a fake brew, whose "upgrade" runs the given shell line. */
async function fakeBrew(t: TestContext, upgrade: string) {
  const prefix = await mkdtemp(join(tmpdir(), 'dependa-warden-brew-'))
  t.after(() => rm(prefix, { recursive: true }))
  const bin = join(prefix, 'opt/dependa-warden/bin')
  await mkdir(join(prefix, 'bin'))
  await mkdir(bin, { recursive: true })
  const script = async (path: string, text: string) => {
    await writeFile(path, `#!/bin/sh\ncd "${prefix}"\n${text}\n`)
    await chmod(path, 0o755)
  }
  await writeFile(join(prefix, 'version'), '1.0.0\n')
  await script(join(prefix, 'bin/brew'), `echo "$*" >> log\n[ "$1" = update ] && exit 1\n${upgrade}`)
  await script(join(bin, 'dependa-warden'), '[ "$1" = --version ] && exec cat version\necho opened >> log\nexit 7')
  return { prefix, log: async () => (await readFile(join(prefix, 'log'), 'utf8')).trim().split('\n') }
}
const COMMANDS = ['update', 'upgrade --formula sabbaken/tap/dependa-warden']

test('an update opens the new version and passes its exit code on', async (t) => {
  const { prefix, log } = await fakeBrew(t, 'echo 1.1.0 > version')
  assert.equal(selfUpdate('1.1.0', prefix), 7)
  assert.deepEqual(await log(), [...COMMANDS, 'opened'])
})

test('if Homebrew did not update, nothing is opened', async (t) => {
  for (const upgrade of ['exit 0', 'exit 1', 'kill -INT $$']) {
    const { prefix, log } = await fakeBrew(t, upgrade)
    assert.equal(selfUpdate('1.1.0', prefix), 1)
    assert.deepEqual(await log(), COMMANDS)
  }
})

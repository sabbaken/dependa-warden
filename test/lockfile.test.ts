import assert from 'node:assert/strict'
import { test } from 'node:test'
import { compareVersions, traceUsage } from '../src/audit.ts'
import { parseNpmLock } from '../src/lockfile/npm.ts'
import { parsePnpmLock } from '../src/lockfile/pnpm.ts'
import type { LockGraph } from '../src/lockfile/types.ts'
import { parseYarnLock } from '../src/lockfile/yarn.ts'

/** Every workspace's reachable packages, as "workspace: a > b@version (dev)". */
const paths = (graph: LockGraph) =>
  traceUsage(graph).flatMap(({ workspace, parents, pathTo }) =>
    [...parents].map(([id, { dev }]) => `${workspace}: ${pathTo(id).join(' > ')}@${graph.nodes.get(id)!.version}${dev ? ' (dev)' : ''}`),
  ).sort()

test('pnpm: extra first document, peers, aliases and workspace links', () => {
  const graph = parsePnpmLock(`---
lockfileVersion: '9.0'
importers:
  .:
    packageManagerDependencies:
      pnpm: {specifier: 12.0.0, version: 12.0.0}
---
lockfileVersion: '9.0'
importers:
  apps/web:
    dependencies:
      a: {specifier: ^1.0.0, version: 1.0.0(b@2.0.0)}
      ui: {specifier: 'workspace:*', version: link:../../packages/ui}
    devDependencies:
      alias: {specifier: 'npm:@s/real@^3.0.0', version: '@s/real@3.0.0'}
snapshots:
  a@1.0.0(b@2.0.0):
    dependencies: {b: 2.0.0}
  b@2.0.0: {}
  '@s/real@3.0.0': {}
`)
  assert.deepEqual(paths(graph), ['apps/web: @s/real@3.0.0 (dev)', 'apps/web: a > b@2.0.0', 'apps/web: a@1.0.0'])
  assert.deepEqual(graph.warnings, [])
})

test('npm: nested versions win over hoisted ones, workspace links are skipped', () => {
  const graph = parseNpmLock(JSON.stringify({
    lockfileVersion: 3,
    packages: {
      '': { dependencies: { b: '^2.0.0' } },
      'apps/web': { name: 'web', dependencies: { a: '^1.0.0', ui: '*' } },
      'packages/ui': { name: 'ui' },
      'node_modules/ui': { link: true, resolved: 'packages/ui' },
      'node_modules/a': { version: '1.0.0', dependencies: { b: '^1.0.0' } },
      'node_modules/a/node_modules/b': { version: '1.0.0' },
      'node_modules/b': { version: '2.0.0' },
    },
  }))
  assert.deepEqual(paths(graph), ['.: b@2.0.0', 'apps/web: a > b@1.0.0', 'apps/web: a@1.0.0'])
  assert.deepEqual(graph.warnings, [])
})

test('yarn 1: merged ranges, scoped names and missing packages', () => {
  const lock = `# yarn lockfile v1

"@s/a@^1.0.0", "@s/a@^1.1.0":
  version "1.2.0"
  resolved "https://example.test/a.tgz"
  dependencies:
    b "^2.0.0"

b@^2.0.0:
  version "2.0.0"
`
  const graph = parseYarnLock(lock, new Map([['.', { dependencies: { '@s/a': '^1.1.0', gone: '^1.0.0' } }]]))
  assert.deepEqual(paths(graph), ['.: @s/a > b@2.0.0', '.: @s/a@1.2.0'])
  assert.deepEqual(graph.warnings, ['.: gone@^1.0.0 is missing from the lockfile'])
})

test('unsupported lockfiles fail instead of looking clean', () => {
  assert.throws(() => parsePnpmLock("lockfileVersion: '6.0'\n"), /not supported/)
  assert.throws(() => parseNpmLock('{"lockfileVersion":1,"dependencies":{}}'), /not supported/)
  assert.throws(() => parseYarnLock('__metadata:\n  version: 8\n', new Map()), /not supported/)
})

test('version comparison: 0.x minor is major, prereleases are ignored', () => {
  const packument = (latest: string, ...versions: string[]) => ({
    'dist-tags': { latest }, versions: Object.fromEntries([latest, ...versions].map((v) => [v, {}])),
  })
  assert.equal(compareVersions('0.1.0', packument('0.2.0', '0.1.5'))?.bump, 'major')
  assert.equal(compareVersions('0.1.0', packument('0.2.0', '0.1.5'))?.compatible, '0.1.5')
  assert.equal(compareVersions('1.0.0', packument('1.1.0', '1.2.0-beta.1'))?.compatible, '1.1.0')
  assert.equal(compareVersions('2.0.0', packument('1.9.0'))?.bump, null)
})

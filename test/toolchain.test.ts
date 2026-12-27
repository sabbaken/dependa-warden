import assert from 'node:assert/strict'
import { mock, test } from 'node:test'
import type { Manifest } from '../src/lockfile/types.ts'
import { projectStatus } from '../src/report.ts'
import { checkTools, findDeclarations, imageVersion, type Tool } from '../src/toolchain.ts'

const packument = (latest: string, ...versions: string[]) => ({ 'dist-tags': { latest, 'latest-10': '10.9.0' }, versions: Object.fromEntries(versions.map((v) => [v, {}])) })
const release = (version: string, lts: string | false = false, security = false) => ({ version, lts, security })
let online = true
mock.method(globalThis, 'fetch', async (url: string) => {
  if (String(url).includes('nodejs')) {
    if (!online) return new Response('', { status: 404 })
    if (String(url).includes('schedule')) return Response.json({ v20: { end: '2020-01-01' }, v24: { end: '2999-01-01' }, v26: { end: '2999-01-01' }, v27: { end: '2999-01-01' } })
    return Response.json([
      release('v28.0.0-alpha.1'), release('v27.1.0'), release('v26.3.0', 'Lithium'), release('v26.2.0', 'Lithium', true), release('v26.1.0'),
      release('v24.9.0', 'Krypton'), release('v24.8.0', 'Krypton'), release('v20.5.0', 'Iron'),
    ])
  }
  if (String(url).endsWith('/bulk')) return Response.json({ pnpm: [{ id: 1, url: 'u', title: 't', severity: 'high', vulnerable_versions: '<10.0.0' }] })
  return Response.json(packument('11.0.0', '9.0.0', '10.8.0', '10.9.0', '11.0.0'))
})
const checkAll = async (name: Tool['name'], ...declared: string[]) => {
  const warnings: string[] = []
  const tools = await checkTools(declared.map((d) => ({ name, declared: d, place: 'x' })), ['pnpm'], warnings)
  return { warnings, of: (d: string) => tools.find((t) => t.name === name && t.declared === d)!, tools }
}

test('without the list of releases Node.js is not checked, and the next audit asks again', async () => {
  online = false
  const { of, warnings } = await checkAll('node', '26.3.0')
  online = true
  assert.equal(of('26.3.0').state, 'unchecked')
  assert.match(warnings.join(), /Node\.js: version not checked/)
})

test('a Node.js version is judged by the newest release that it allows', async () => {
  const { of, warnings, tools } = await checkAll('node', '26.1.0', 'v26.2.0', '^26.1.0', '26', '24', '^20', 'lts/*', 'lts/krypton', 'latest', '${{ x }}')
  const states = { '26.1.0': 'vulnerable', 'v26.2.0': 'outdated', '^26.1.0': 'current', 26: 'current', 24: 'outdated', '^20': 'eol', 'lts/*': 'current', 'lts/krypton': 'outdated', latest: 'current', '${{ x }}': 'unchecked' }
  for (const [declared, state] of Object.entries(states)) assert.equal(of(declared).state, state, declared)
  assert.deepEqual([of('24').version, of('24').latest, of('24').bump], ['24.9.0', '26.3.0', 'major'])
  assert.equal(of('latest').latest, '27.1.0')
  assert.equal(of('^20').endOfLife, '2020-01-01')
  assert.equal(tools[0]!.state, 'eol')
  assert.equal(warnings.length, 1)
})

test('package managers are compared with the registry, and a missing version is said to be missing', async () => {
  const { of, tools } = await checkAll('pnpm', '9.0.0', '10.8.0', 'latest-10', '11.0.0')
  assert.deepEqual(['9.0.0', '10.8.0', 'latest-10', '11.0.0'].map((d) => of(d).state), ['vulnerable', 'outdated', 'outdated', 'current'])
  assert.deepEqual([of('10.8.0').compatible, of('latest-10').version], ['10.9.0', '10.9.0'])
  assert.equal(tools.find((t) => t.name === 'node')?.state, 'unset')
})

test('versions are found in all files that set them', async () => {
  const files: Record<string, string> = {
    '.nvmrc': '# comment\nv26.1.0\n', 'api/.node-version': '24', '.tool-versions': 'nodejs 24.1.0\npnpm 10.1.0\n', 'mise.toml': '[tools]\nnode = "24.2.0"\n',
    Dockerfile: 'ARG V=26.3.0\nFROM --platform=linux/amd64 node:${V}-alpine AS a\n# FROM node:1\nFROM a\nRUN npm i -g pnpm@10.2.0 && npm install left@1\nRUN corepack prepare pnpm@10.3.0 --activate\n',
    '.github/workflows/ci.yml': `jobs:
  a:
    strategy: { matrix: { node: [20, 24] } }
    container: node:26.4.0
    steps:
      - uses: actions/setup-node@v7
        with: { node-version: "\${{ matrix.node }}" }
      - uses: actions/setup-node@v7
        with: { node-version-file: .nvmrc }
      - uses: pnpm/action-setup@v6
        with: { version: 10.4.0 }
`,
    '.github/workflows/broken.yml': 'a: [',
  }
  const manifest = { packageManager: 'pnpm@10.5.0+sha512.abc', engines: { node: '>=24', vscode: '1' }, volta: { node: '24.3.0' }, devEngines: { runtime: { name: 'node', version: '^24' } } }
  const warnings: string[] = []
  const found = await findDeclarations(Object.keys(files), new Map([['.', manifest as Manifest], ['odd', { engines: ['node'] } as Manifest]]), async (f) => files[f]!, warnings)
  const of = (name: string) => found.filter((d) => d.name === name).map((d) => d.declared).sort()
  assert.deepEqual(of('node'), ['20', '24', '24', '24.1.0', '24.2.0', '24.3.0', '26.3.0', '26.4.0', '>=24', '^24', 'v26.1.0'])
  assert.deepEqual(of('pnpm'), ['10.1.0', '10.2.0', '10.3.0', '10.4.0', '10.5.0+sha512.abc'])
  assert.match(warnings.join(), /broken\.yml/)
  assert.equal(warnings.length, 1)
})

test('image tags become versions', () => {
  const tags = { 'node:26-bookworm-slim': '26', 'docker.io/library/node:26.1.0': '26.1.0', node: 'latest', 'node:alpine3.22': 'latest', 'node:lts-slim': 'lts/*', 'node:krypton': 'lts/krypton',
    'gcr.io/distroless/nodejs24-debian12': '24', 'node:26.1.0@sha256:abc': '26.1.0', 'node:26@sha256:abc': '26 (fixed by digest)', 'postgres:17': null, 'node-exporter:1': null }
  for (const [image, version] of Object.entries(tags)) assert.equal(imageVersion(image), version, image)
})

test('an old Node.js makes a project outdated, an unsafe one vulnerable', () => {
  const project = { name: 'a', path: '/a' }
  const tool: Tool = { name: 'node', state: 'eol', declared: '20', places: [], version: '20.5.0', compatible: null, latest: '26.3.0', bump: 'major', endOfLife: '2020-01-01' }
  const status = (tools: Tool[]) => projectStatus({ project, ok: true, report: '', result: { project, date: '', roots: [], vulnerabilities: [], outdated: [], warnings: [], tools } })
  assert.equal(status([tool]), 'vulnerable')
  assert.equal(status([{ ...tool, state: 'vulnerable', endOfLife: null }]), 'vulnerable')
  assert.equal(status([{ ...tool, state: 'outdated', endOfLife: null }]), 'outdated')
  assert.equal(status([{ ...tool, state: 'current' }]), 'clean')
})

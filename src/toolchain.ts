import { posix } from 'node:path'
import semver from 'semver'
import { parse } from 'yaml'
import { compareVersions, type Bump } from './audit.ts'
import type { PackageManager, Source } from './detect.ts'
import type { Manifest } from './lockfile/types.ts'
import { fetchAdvisories, fetchNodeReleases, fetchNodeSchedule, fetchPackument, type NodeRelease, type NodeSchedule, type Packument } from './registry.ts'

/** The worst first. "unset": the project does not say which version it uses. "unchecked": it does, but nothing is known about it. */
export const TOOL_STATES = ['eol', 'vulnerable', 'unchecked', 'outdated', 'unset', 'current'] as const
export type ToolState = (typeof TOOL_STATES)[number]
type ToolName = 'node' | PackageManager

/** One version of Node.js or of a package manager that the project asks for. */
export interface Tool {
  name: ToolName
  state: ToolState
  /** As written in the project, such as "^26.1.0"; null if it is not set anywhere. */
  declared: string | null
  /** Files that ask for it. */
  places: string[]
  /** The newest release that `declared` allows; null if unknown. */
  version: string | null
  /** Newest version without breaking changes, if newer than `version`. */
  compatible: string | null
  /** For Node.js the newest LTS release, or the newest of the same line if that is newer. */
  latest: string | null
  bump: Bump | null
  /** The day when support of this Node.js line ended; null if it has not ended. */
  endOfLife: string | null
}

export interface Declaration { name: ToolName; declared: string; place: string }

const isExact = (version: string) => semver.valid(version) !== null
const text = (value: unknown) => (typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '')
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const record = (value: unknown) => (isRecord(value) ? value : {})
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : value === undefined || value === null ? [] : [value])

type Found = [name: string, declared: string][]
const NAMES: Record<string, ToolName> = { node: 'node', nodejs: 'node', pnpm: 'pnpm', npm: 'npm', yarn: 'yarn' }

function inManifest(manifest: Manifest): [field: string, found: Found][] {
  const { packageManager, engines, volta, devEngines } = manifest as Record<string, unknown>
  const [, manager = '', version = ''] = text(packageManager).match(/^([^@]+)@(.+)$/) ?? []
  const versions = (value: unknown): Found => Object.entries(record(value)).map(([name, v]) => [name, text(v)])
  const dev = [record(devEngines).runtime, record(devEngines).packageManager].flatMap(list).map(record)
  return [
    ['packageManager', [[manager, version]]],
    ['engines', versions(engines)],
    ['devEngines', dev.map((d) => [text(d.name), text(d.version)])],
    ['volta', versions(volta)],
  ]
}

/** The Node.js version in the name of a container image; null if it is not a Node.js image. */
export function imageVersion(image: string): string | null {
  const [ref = '', digest] = image.split('@')
  const [, base = '', tag = 'latest'] = ref.match(/^(?:.*\/)?([^/:]+)(?::([^/]+))?$/) ?? []
  const distroless = base.match(/^nodejs(\d+)/)?.[1]
  if (base !== 'node' && !distroless) return null
  const first = distroless ?? tag.split('-')[0]!
  const version = tag.includes('$') ? tag
    : /^v?\d/.test(first) ? first
    : first === 'lts' ? 'lts/*'
    : /^(latest|current|slim|alpine|stretch|buster|bullseye|bookworm|trixie)/.test(first) ? 'latest' : `lts/${first}`
  // A digest keeps an old image although its tag has moved on.
  return digest && !isExact(version) ? `${version} (fixed by digest)` : version
}

function inDockerfile(content: string): Found {
  const values = new Map<string, string>()
  const found: Found = []
  const lines = content.replace(/^\s*#.*$/gm, '').replace(/\\\r?\n/g, ' ').split('\n')
  for (const raw of lines) {
    const line = raw.replace(/\$(?:\{(\w+)(?::?-([^}]*))?\}|(\w+))/g, (all, a, fallback, b) => values.get(a ?? b) ?? fallback ?? all).trim()
    const [, name, value] = line.match(/^(?:ARG|ENV)\s+(\w+)[=\s]\s*["']?([^"'\s]+)/i) ?? []
    if (name && value) values.set(name, value)
    const image = line.match(/^FROM\s+(?:--\S+\s+)*(\S+)/i)?.[1]
    const version = image && imageVersion(image)
    if (version) found.push(['node', version])
    if (!/^RUN\s/i.test(line)) continue
    for (const [, args = ''] of line.matchAll(/(?:corepack\s+(?:prepare|install|use)|npm\s+(?:install|i|add)\s(?=[^&|;]*(?:-g|--global)\b))([^&|;]*)/g)) {
      for (const [, tool = '', wanted = ''] of args.matchAll(/(?:^|[\s"'])(pnpm|npm|yarn)@([^\s"']+)/g)) found.push([tool, wanted])
    }
  }
  return found
}

function inWorkflow(content: string): Found {
  const file = record(parse(content))
  const found: Found = []
  // Composite actions have their steps in "runs".
  for (const job of [...Object.values(record(file.jobs)), file.runs].map(record)) {
    const matrix = record(record(job.strategy).matrix)
    /** One value, or all values of the matrix that it refers to. */
    const values = (value: unknown): string[] => {
      const key = text(value).match(/^\$\{\{\s*matrix\.([\w-]+)\s*\}\}$/)?.[1]
      const all = key ? [...list(matrix[key]), ...list(matrix.include).map((x) => record(x)[key])].map(text).filter(Boolean) : []
      return all.length ? all : [text(value)]
    }
    const container = isRecord(job.container) ? job.container.image : job.container
    for (const image of values(container)) found.push(['node', imageVersion(image) ?? ''])
    for (const step of list(job.steps).map(record)) {
      const inputs = record(step.with)
      if (text(step.uses).startsWith('actions/setup-node@')) found.push(...values(inputs['node-version']).map((v): Found[number] => ['node', v]))
      if (text(step.uses).startsWith('pnpm/action-setup@')) found.push(...values(inputs.version).map((v): Found[number] => ['pnpm', v]))
    }
  }
  return found
}

const firstLine = (content: string) => content.split('\n').map((l) => l.replace(/#.*/, '').trim()).find(Boolean) ?? ''

function readerOf(file: string): ((content: string) => Found) | null {
  const base = posix.basename(file)
  if (base === '.nvmrc' || base === '.node-version') return (content) => [['node', firstLine(content)]]
  if (base === '.tool-versions') return (content) => [...content.matchAll(/^[ \t]*(\w+)[ \t]+([^\s#]+)/gm)].map((m) => [m[1]!, m[2]!])
  if (base === 'mise.toml' || base === '.mise.toml') {
    return (content) => [...content.matchAll(/^\s*"?(\w+)"?\s*=\s*(?:\{[^}\n]*?version\s*=\s*)?["']([^"'\n]+)["']/gm)].map((m) => [m[1]!, m[2]!])
  }
  if (/^(Dockerfile|Containerfile)(\..+)?$|\.(Dockerfile|Containerfile)$/i.test(base)) return inDockerfile
  if (/^\.github\/(workflows\/[^/]+|actions\/.+\/action)\.ya?ml$/.test(file)) return inWorkflow
  return null
}

/** Every place where the project says which Node.js or package manager it wants. */
export async function findDeclarations(files: string[], manifests: Map<string, Manifest>, read: Source['read'], warnings: string[]): Promise<Declaration[]> {
  const found: Declaration[] = []
  const add = (place: string, items: Found) => {
    for (const [key, declared] of items) {
      const name = Object.hasOwn(NAMES, key) ? NAMES[key] : undefined
      if (name && declared) found.push({ name, declared, place })
    }
  }
  for (const [path, manifest] of manifests) {
    for (const [field, items] of inManifest(manifest ?? {})) add(`${posix.join(path, 'package.json')} (${field})`, items)
  }
  await Promise.all(files.map(async (file) => {
    const reader = readerOf(file)
    if (!reader) return
    try {
      add(file, reader(await read(file)))
    } catch (error) {
      warnings.push(`${file}: versions of Node.js and package managers not checked, ${(error as Error).message.split('\n')[0]}`)
    }
  }))
  return found
}

interface Known {
  packument: Packument
  /** The exact version that a name such as "lts/*" stands for. */
  alias: (name: string) => string | null | undefined
  judge: (version: string) => Promise<{ endOfLife: string | null; vulnerable: boolean }>
}

export function nodeKnowledge(releases: NodeRelease[], schedule: NodeSchedule, now = Date.now()): Known {
  const stable = releases.filter((r) => isExact(r.version) && !semver.prerelease(r.version))
    .map((r) => ({ ...r, version: semver.clean(r.version)! })).sort((a, b) => semver.rcompare(a.version, b.version))
  /** The newest release of each LTS line, the newest line first. */
  const lts = stable.filter((r, i) => r.lts && stable.findIndex((o) => semver.major(o.version) === semver.major(r.version)) === i)
  if (!lts.length) throw new Error('the list of releases is empty')
  return {
    packument: { 'dist-tags': { latest: lts[0]!.version }, versions: Object.fromEntries(stable.map((r) => [r.version, {}])) },
    alias(name) {
      if (/^(node|latest|current|stable)$/.test(name)) return stable[0]!.version
      const line = name.toLowerCase().match(/^lts(?:\/(.+))?$/)
      if (!line) return null
      const wanted = line[1] ?? '*'
      return (wanted === '*' ? lts[0] : /^-\d+$/.test(wanted) ? lts[-Number(wanted)] : lts.find((r) => String(r.lts).toLowerCase() === wanted))?.version
    },
    async judge(version) {
      const major = semver.major(version)
      const end = schedule[major ? `v${major}` : `v0.${semver.minor(version)}`]?.end
      if (!end) throw new Error(`the end of support of Node.js ${major} is unknown`)
      return {
        endOfLife: Date.parse(end) <= now ? end : null,
        vulnerable: stable.some((r) => r.security && semver.major(r.version) === major && semver.gt(r.version, version)),
      }
    },
  }
}

async function managerKnowledge(name: PackageManager): Promise<Known> {
  // Yarn 2 and newer are published under another name.
  const [packument, modern] = await Promise.all([fetchPackument(name), name === 'yarn' ? fetchPackument('@yarnpkg/cli-dist') : null])
  const all: Packument = modern ? { 'dist-tags': modern['dist-tags'], versions: { ...packument.versions, ...modern.versions } } : packument
  return {
    packument: all,
    alias: (tag) => (Object.hasOwn(all['dist-tags'], tag) ? all['dist-tags'][tag] : null),
    async judge(version) {
      const advisories = (await fetchAdvisories(new Map([[name, new Set([version])]]))).get(name) ?? []
      return { endOfLife: null, vulnerable: advisories.some((a) => semver.satisfies(version, a.vulnerable_versions, { includePrerelease: true })) }
    },
  }
}

const knowledge = async (name: ToolName) =>
  (name === 'node' ? nodeKnowledge(...await Promise.all([fetchNodeReleases(), fetchNodeSchedule()])) : managerKnowledge(name))

async function check(tool: Tool, known: Known): Promise<Tool> {
  const declared = tool.declared!
  const version = semver.valid(declared)
    ?? known.alias(declared)
    ?? (semver.validRange(declared) === null ? null : semver.maxSatisfying(Object.keys(known.packument.versions), declared))
  if (!version) throw new Error('no release found for it')
  const { endOfLife, vulnerable } = await known.judge(version)
  const own = tool.name === 'node' ? semver.maxSatisfying(Object.keys(known.packument.versions), `${semver.major(version)}.x`) : null
  const newest = known.packument['dist-tags'].latest
  const latest = own && newest && semver.gt(own, newest) ? own : newest
  const step = compareVersions(version, { ...known.packument, 'dist-tags': latest ? { latest } : {} })
  if (!step) throw new Error('the latest version is unknown')
  const state = endOfLife ? 'eol' : vulnerable ? 'vulnerable' : step.bump ? 'outdated' : 'current'
  return { ...tool, state, version, compatible: step.compatible, latest: step.latest, bump: step.bump, endOfLife }
}

export const TOOL_LABELS: Record<ToolName, string> = { node: 'Node.js', pnpm: 'pnpm', npm: 'npm', yarn: 'yarn' }

/** Node.js and the package managers in use, the worst version of each first. */
export async function checkTools(declarations: Declaration[], managers: PackageManager[], warnings: string[]): Promise<Tool[]> {
  const checked = await Promise.all((['node', ...new Set(managers)] as ToolName[]).map(async (name): Promise<Tool[]> => {
    const places = new Map<string, Set<string>>()
    for (const d of declarations.filter((x) => x.name === name)) places.set(d.declared, (places.get(d.declared) ?? new Set()).add(d.place))
    const empty = { name, version: null, compatible: null, latest: null, bump: null, endOfLife: null }
    if (!places.size) return [{ ...empty, state: 'unset', declared: null, places: [] }]
    const tools = [...places].map(([declared, at]): Tool => ({ ...empty, state: 'unchecked', declared, places: [...at].sort() }))
    let known: Known
    try {
      known = await knowledge(name)
    } catch (error) {
      warnings.push(`${TOOL_LABELS[name]}: version not checked, ${(error as Error).message}`)
      return tools
    }
    const rows = await Promise.all(tools.map((tool) => check(tool, known).catch((error: Error) => {
      warnings.push(`${TOOL_LABELS[name]} "${tool.declared}" in ${tool.places.join(', ')}: not checked, ${error.message}`)
      return tool
    })))
    return rows.sort((a, b) => TOOL_STATES.indexOf(a.state) - TOOL_STATES.indexOf(b.state) || a.declared!.localeCompare(b.declared!))
  }))
  return checked.flat()
}

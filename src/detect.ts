import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join, posix } from 'node:path'
import { promisify } from 'node:util'
import { parseNpmLock } from './lockfile/npm.ts'
import { parsePnpmLock } from './lockfile/pnpm.ts'
import type { LockGraph, Manifest } from './lockfile/types.ts'
import { parseYarnLock } from './lockfile/yarn.ts'

const exec = promisify(execFile)

export type PackageManager = 'pnpm' | 'npm' | 'yarn'
const LOCKFILES: Record<string, PackageManager> = {
  'pnpm-lock.yaml': 'pnpm',
  'yarn.lock': 'yarn',
  'package-lock.json': 'npm',
}

/** One installable unit: a folder with a lockfile. A repo usually has one, sometimes several. */
export interface Root {
  path: string
  pm: PackageManager
  lockfile: string
  /** package.json files that belong to this lockfile, keyed by path relative to the root. */
  manifests: Map<string, Manifest>
}

export interface Detected {
  roots: Root[]
  /** All files of the project, and its package.json files by folder. */
  files: string[]
  manifests: Map<string, Manifest>
  warnings: string[]
  /** npm scopes served by a private registry. */
  privateScopes: Set<string>
}

/** Where the files of a project are read from. Paths are relative to the project. */
export interface Source { list(): Promise<string[]>; read(file: string): Promise<string> }

/** The files as they are in the folder now. */
export const folder = (dir: string): Source => ({ list: () => listFiles(dir), read: (file) => readFile(join(dir, file), 'utf8') })

/** Tracked and new files, without anything ignored by git (node_modules, build output). */
async function listFiles(dir: string): Promise<string[]> {
  if (!existsSync(dir)) throw new Error(`folder not found: ${dir}`) // git would only say "spawn git ENOENT"
  const { stdout } = await exec('git', ['ls-files', '-z', '-co', '--exclude-standard'], { cwd: dir, maxBuffer: 256 * 1024 * 1024 })
  return [...new Set(stdout.split('\0'))].filter((f) => f && existsSync(join(dir, f)))
}

export async function detect(dir: string, source = folder(dir)): Promise<Detected> {
  const files = (await source.list()).filter((f) => !f.split('/').includes('node_modules'))
  const warnings: string[] = []
  const byDir = new Map<string, string[]>()
  for (const file of files) {
    const base = posix.basename(file)
    if (base in LOCKFILES) byDir.set(posix.dirname(file), [...(byDir.get(posix.dirname(file)) ?? []), base])
    if (base === 'bun.lock' || base === 'bun.lockb') warnings.push(`${file}: Bun is not supported yet`)
  }

  const manifests = new Map<string, Manifest>()
  for (const file of files.filter((f) => posix.basename(f) === 'package.json')) {
    try {
      manifests.set(posix.dirname(file), JSON.parse(await source.read(file)) as Manifest)
    } catch (error) {
      warnings.push(`${file}: cannot be read (${(error as Error).message})`)
    }
  }

  const roots = new Map<string, Root>()
  for (const [path, locks] of [...byDir].sort(([a], [b]) => a.localeCompare(b))) {
    const declared = manifests.get(path)?.packageManager?.split('@')[0]
    const lockfile = locks.find((l) => LOCKFILES[l] === declared) ?? Object.keys(LOCKFILES).find((l) => locks.includes(l))!
    if (locks.length > 1) warnings.push(`${path}: several lockfiles (${locks.join(', ')}), using ${lockfile}`)
    roots.set(path, { path, pm: LOCKFILES[lockfile]!, lockfile, manifests: new Map() })
  }
  for (const [path, manifest] of manifests) {
    let owner = path
    while (!roots.has(owner) && owner !== '.') owner = posix.dirname(owner)
    const root = roots.get(owner)
    if (root) root.manifests.set(posix.relative(owner, path) || '.', manifest)
    else if (hasDeps(manifest)) warnings.push(`${posix.join(path, 'package.json')}: no lockfile, not audited`)
  }

  const privateScopes = new Set<string>()
  for (const file of files.filter((f) => posix.basename(f) === '.npmrc')) {
    for (const match of (await source.read(file)).matchAll(/^\s*(@[^:\s]+):registry\s*=\s*(\S+)/gm)) {
      if (!match[2]!.includes('registry.npmjs.org')) privateScopes.add(match[1]!)
    }
  }
  return { roots: [...roots.values()], files, manifests, warnings, privateScopes }
}

/** What an audit of the project would cover, in a few words. */
export const describeRoots = (roots: Root[]) =>
  roots.map((r) => `${r.pm}, ${r.manifests.size} package.json${r.path === '.' ? '' : ` in ${r.path}`}`).join('; ') ||
  'no supported lockfile, audit will fail'

const hasDeps = (m: Manifest) =>
  Object.keys({ ...m.dependencies, ...m.devDependencies, ...m.optionalDependencies }).length > 0

export async function readGraph(dir: string, root: Root, source = folder(dir)): Promise<LockGraph> {
  const text = await source.read(posix.join(root.path, root.lockfile))
  const graph = root.pm === 'pnpm' ? parsePnpmLock(text) : root.pm === 'npm' ? parseNpmLock(text) : parseYarnLock(text, root.manifests)
  const covered = new Set(graph.importers.map((i) => i.path))
  for (const [path, manifest] of root.manifests) {
    if (!covered.has(path) && hasDeps(manifest)) graph.warnings.push(`${path}/package.json is not part of ${root.lockfile}, not audited`)
  }
  return graph
}

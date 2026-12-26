import { isLocalSpec, type DirectDep, type LockGraph, type Manifest } from './types.ts'

interface NpmEntry extends Manifest { version?: string; link?: boolean; peerDependencies?: Record<string, string> }

export function parseNpmLock(text: string): LockGraph {
  const lock = JSON.parse(text) as { lockfileVersion?: number; packages?: Record<string, NpmEntry> }
  const packages = lock.packages
  if (!packages) throw new Error(`npm lockfile v${lock.lockfileVersion} is not supported (need v2+; run "npm install" with npm 7+)`)

  /** Node's lookup: the nearest node_modules going up from the dependent. */
  const resolve = (from: string, name: string): string | undefined => {
    let dir = from
    while (true) {
      const candidate = `${dir ? `${dir}/` : ''}node_modules/${name}`
      if (packages[candidate]) return candidate
      if (!dir) return undefined
      dir = dir.includes('/') ? dir.slice(0, dir.lastIndexOf('/')) : ''
    }
  }

  const graph: LockGraph = { nodes: new Map(), importers: [], warnings: [] }
  for (const [path, entry] of Object.entries(packages)) {
    if (entry.link) continue
    if (path.includes('node_modules/')) {
      const deps = Object.keys({ ...entry.dependencies, ...entry.optionalDependencies, ...entry.peerDependencies })
        .map((name) => resolve(path, name))
        .filter((id) => id !== undefined && !packages[id]!.link) as string[]
      const folder = path.slice(path.lastIndexOf('node_modules/') + 'node_modules/'.length)
      graph.nodes.set(path, { name: entry.name ?? folder, version: entry.version ?? '', deps })
      continue
    }
    const deps: DirectDep[] = []
    for (const group of ['dependencies', 'optionalDependencies', 'devDependencies'] as const) {
      for (const [name, spec] of Object.entries(entry[group] ?? {})) {
        const id = resolve(path, name)
        if (id && packages[id]!.link) continue
        if (isLocalSpec(spec)) continue
        if (id) deps.push({ name, spec, dev: group === 'devDependencies', id })
        else if (group !== 'optionalDependencies') graph.warnings.push(`${path || '.'}: ${name} is missing from the lockfile`)
      }
    }
    graph.importers.push({ path: path || '.', deps })
  }
  return graph
}

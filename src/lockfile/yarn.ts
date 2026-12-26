import { isLocalSpec, type DirectDep, type LockGraph, type Manifest } from './types.ts'

const unquote = (s: string) => s.trim().replace(/^"|"$/g, '')

interface YarnEntry { keys: string[]; version: string; deps: [name: string, range: string][] }

function parseEntries(text: string): YarnEntry[] {
  const entries: YarnEntry[] = []
  let entry: YarnEntry | undefined
  let inDeps = false
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim() || line.startsWith('#')) continue
    const indent = line.length - line.trimStart().length
    if (indent === 0) {
      entry = { keys: line.replace(/:$/, '').split(',').map(unquote), version: '', deps: [] }
      entries.push(entry)
      inDeps = false
    } else if (indent === 2) {
      inDeps = /^(dependencies|optionalDependencies):$/.test(line.trim())
      const version = /^version (.+)$/.exec(line.trim())
      if (version) entry!.version = unquote(version[1]!)
    } else if (inDeps) {
      const dep = /^("[^"]+"|\S+) (.+)$/.exec(line.trim())
      if (dep) entry!.deps.push([unquote(dep[1]!), unquote(dep[2]!)])
    }
  }
  return entries
}

/** yarn.lock does not list workspaces, so their manifests are passed in separately. */
export function parseYarnLock(text: string, manifests: Map<string, Manifest>): LockGraph {
  if (/^__metadata:/m.test(text)) throw new Error('Yarn 2+ lockfiles are not supported yet (only Yarn 1)')
  const graph: LockGraph = { nodes: new Map(), importers: [], warnings: [] }
  const entries = parseEntries(text)
  const byKey = new Map<string, string>()
  const byName = new Map<string, string[]>()
  const ids = entries.map((entry) => {
    const key = entry.keys[0]!
    const at = key.indexOf('@', 1)
    const alias = /^npm:(.+)@[^@]*$/.exec(key.slice(at + 1))
    const id = key
    for (const k of entry.keys) byKey.set(k, id)
    const name = key.slice(0, at)
    byName.set(name, [...(byName.get(name) ?? []), id])
    graph.nodes.set(id, { name: alias?.[1] ?? name, version: entry.version, deps: [] })
    return id
  })
  const resolve = (name: string, range: string) => {
    const exact = byKey.get(`${name}@${range}`)
    if (exact) return exact
    // "resolutions" can replace the requested range; that is only unambiguous with a single candidate.
    const candidates = byName.get(name) ?? []
    return candidates.length === 1 ? candidates[0] : undefined
  }
  entries.forEach((entry, i) => {
    graph.nodes.get(ids[i]!)!.deps = entry.deps.map(([n, r]) => resolve(n, r)).filter((id) => id !== undefined)
  })
  const local = new Set([...manifests.values()].map((m) => m.name))
  for (const [path, manifest] of manifests) {
    const deps: DirectDep[] = []
    for (const group of ['dependencies', 'optionalDependencies', 'devDependencies'] as const) {
      for (const [name, spec] of Object.entries(manifest[group] ?? {})) {
        if (isLocalSpec(spec)) continue
        const id = resolve(name, spec)
        if (id) deps.push({ name, spec, dev: group === 'devDependencies', id })
        else if (!local.has(name)) graph.warnings.push(`${path}: ${name}@${spec} is missing from the lockfile`)
      }
    }
    graph.importers.push({ path, deps })
  }
  return graph
}

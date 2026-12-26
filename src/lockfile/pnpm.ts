import { parseAllDocuments } from 'yaml'
import { isLocalSpec, type DirectDep, type LockGraph } from './types.ts'

interface PnpmDep { specifier: string; version: string }
interface PnpmLock {
  lockfileVersion?: string
  importers?: Record<string, Record<string, Record<string, PnpmDep>>>
  snapshots?: Record<string, { dependencies?: Record<string, string>; optionalDependencies?: Record<string, string> }>
}

/** "@scope/name@1.2.3(peer@1.0.0)" -> name and version. */
function splitId(id: string) {
  const base = id.split('(')[0]!
  const at = base.indexOf('@', 1)
  return { name: base.slice(0, at), version: base.slice(at + 1) }
}

export function parsePnpmLock(text: string): LockGraph {
  // Newer pnpm puts its own dependencies in a separate first document; the project is the last one.
  const doc = parseAllDocuments(text).at(-1)
  if (!doc || !('toJS' in doc)) throw new Error('pnpm-lock.yaml is empty')
  if (doc.errors.length) throw new Error(`pnpm-lock.yaml is not valid: ${doc.errors[0]!.message}`)
  const lock = doc.toJS({ maxAliasCount: -1 }) as PnpmLock
  if (!String(lock.lockfileVersion).startsWith('9')) {
    throw new Error(`pnpm lockfile v${lock.lockfileVersion} is not supported (need v9; run "pnpm install" with pnpm 9+)`)
  }
  const snapshots = lock.snapshots ?? {}
  // An aliased dependency stores the full "real-name@version" id instead of a bare version.
  const resolve = (name: string, version: string) =>
    version in snapshots ? version : `${name}@${version}` in snapshots ? `${name}@${version}` : undefined

  const graph: LockGraph = { nodes: new Map(), importers: [], warnings: [] }
  for (const [id, snap] of Object.entries(snapshots)) {
    const deps = Object.entries({ ...snap?.dependencies, ...snap?.optionalDependencies })
      .map(([name, version]) => resolve(name, version))
      .filter((dep) => dep !== undefined)
    graph.nodes.set(id, { ...splitId(id), deps })
  }
  for (const [path, groups] of Object.entries(lock.importers ?? {})) {
    const deps: DirectDep[] = []
    for (const group of ['dependencies', 'optionalDependencies', 'devDependencies']) {
      for (const [name, dep] of Object.entries(groups?.[group] ?? {})) {
        if (isLocalSpec(dep.version)) continue
        const id = resolve(name, dep.version)
        if (id) deps.push({ name, spec: dep.specifier, dev: group === 'devDependencies', id })
        else graph.warnings.push(`${path}: ${name} is missing from the lockfile`)
      }
    }
    graph.importers.push({ path, deps })
  }
  return graph
}

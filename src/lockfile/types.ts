export interface LockNode {
  name: string
  version: string
  deps: string[]
}

export interface DirectDep {
  name: string
  /** Range as written in package.json. */
  spec: string
  dev: boolean
  /** Key in LockGraph.nodes. */
  id: string
}

export interface Importer {
  /** Workspace folder relative to the lockfile folder, "." for the root. */
  path: string
  deps: DirectDep[]
}

export interface LockGraph {
  nodes: Map<string, LockNode>
  importers: Importer[]
  warnings: string[]
}

export interface Manifest {
  name?: string
  packageManager?: string
  scripts?: Record<string, string>
  dependencies?: Record<string, string>
  devDependencies?: Record<string, string>
  optionalDependencies?: Record<string, string>
}

/** Dependencies that live in the repo or outside the npm registry. */
export const isLocalSpec = (spec: string) => /^(workspace|link|file|portal|git|git\+\w+|github|https?):/.test(spec)

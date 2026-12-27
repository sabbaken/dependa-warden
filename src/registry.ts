import type { Severity } from './audit.ts'

const REGISTRY = 'https://registry.npmjs.org'

export interface Advisory { id: number; url: string; title: string; severity: Severity; vulnerable_versions: string }
export interface Packument {
  'dist-tags': Record<string, string>
  versions: Record<string, { deprecated?: string | boolean }>
  /** The last change of any kind, so no version is newer. */
  modified?: string
}

async function request<T>(path: string, init: RequestInit = {}, base = REGISTRY): Promise<T> {
  const server = base === REGISTRY ? 'npm registry' : new URL(base).host
  for (let attempt = 0; ; attempt++) {
    let failure: string
    try {
      const res = await fetch(base + path, { ...init, signal: AbortSignal.timeout(20_000) })
      if (res.ok) return (await res.json()) as T
      failure = `${server} answered ${res.status} for ${path}`
      if (res.status !== 429 && res.status < 500) throw new Error(failure, { cause: 'permanent' })
    } catch (error) {
      if ((error as Error).cause === 'permanent') throw error
      failure = `${server}: request failed for ${path}: ${(error as Error).message}`
    }
    if (attempt === 2) throw new Error(failure)
    await new Promise((r) => setTimeout(r, 500 * 2 ** attempt))
  }
}

/** Known vulnerabilities for exact versions; the same endpoint "npm audit" uses. */
export async function fetchAdvisories(versions: Map<string, Set<string>>): Promise<Map<string, Advisory[]>> {
  const names = [...versions.keys()]
  const chunks: string[][] = []
  for (let i = 0; i < names.length; i += 500) chunks.push(names.slice(i, i + 500))
  const answers = await Promise.all(
    chunks.map((chunk) =>
      request<Record<string, Advisory[]>>('/-/npm/v1/security/advisories/bulk', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(Object.fromEntries(chunk.map((n) => [n, [...versions.get(n)!]]))),
      }),
    ),
  )
  return new Map(answers.flatMap((a) => Object.entries(a)))
}

/** Runs at most `size` tasks at once, across all projects. */
function limiter(size: number) {
  let active = 0
  const queue: (() => void)[] = []
  return async <T>(task: () => Promise<T>): Promise<T> => {
    if (active >= size) await new Promise<void>((resolve) => queue.push(resolve))
    else active++
    try {
      return await task()
    } finally {
      const next = queue.shift()
      if (next) next()
      else active--
    }
  }
}

export interface NodeRelease { version: string; lts: string | false; /** Whether it fixes vulnerabilities. */ security: boolean }
/** Release lines such as "v24" with the day when their support ends. */
export type NodeSchedule = Record<string, { end: string }>

/** Asks once in this process. A failure is not an answer: the next audit asks again. */
function once<T>(ask: () => Promise<T>) {
  let hit: Promise<T> | undefined
  return () => {
    if (!hit) {
      hit = ask()
      hit.catch(() => { hit = undefined })
    }
    return hit
  }
}
export const fetchNodeReleases = once(async () => {
  const releases = await request<NodeRelease[]>('/dist/index.json', {}, 'https://nodejs.org')
  if (!Array.isArray(releases)) throw new Error('nodejs.org gave no list of releases')
  return releases
})
export const fetchNodeSchedule = once(() => request<NodeSchedule>('/nodejs/Release/main/schedule.json', {}, 'https://raw.githubusercontent.com'))

const limit = limiter(16)
/** Asks once for each package in this process. A failure is not an answer: the next audit asks again. */
function oncePerPackage<T>(ask: (path: string) => Promise<T>) {
  const cache = new Map<string, Promise<T>>()
  return (name: string): Promise<T> => {
    let hit = cache.get(name)
    if (!hit) {
      hit = limit(() => ask(`/${name.replace('/', '%2f')}`))
      cache.set(name, hit)
      hit.catch(() => cache.delete(name))
    }
    return hit
  }
}

export const fetchPackument = oncePerPackage((path) =>
  request<Packument>(path, { headers: { accept: 'application/vnd.npm.install-v1+json' } }))
/** When each version was published. Only the full answer has it, which can be many megabytes, so ask only if it matters. */
export const fetchReleaseTimes = oncePerPackage(async (path) =>
  (await request<{ time?: Record<string, string> }>(path, { headers: { accept: 'application/json' } })).time ?? {})

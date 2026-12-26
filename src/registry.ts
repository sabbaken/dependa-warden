import type { Severity } from './audit.ts'

const REGISTRY = 'https://registry.npmjs.org'

export interface Advisory { id: number; url: string; title: string; severity: Severity; vulnerable_versions: string }
export interface Packument {
  'dist-tags': Record<string, string>
  versions: Record<string, { deprecated?: string | boolean }>
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    let failure: string
    try {
      const res = await fetch(REGISTRY + path, { ...init, signal: AbortSignal.timeout(20_000) })
      if (res.ok) return (await res.json()) as T
      failure = `npm registry answered ${res.status} for ${path}`
      if (res.status !== 429 && res.status < 500) throw new Error(failure, { cause: 'permanent' })
    } catch (error) {
      if ((error as Error).cause === 'permanent') throw error
      failure = `npm registry request failed for ${path}: ${(error as Error).message}`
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

const limit = limiter(16)
const cache = new Map<string, Promise<Packument>>()

export function fetchPackument(name: string): Promise<Packument> {
  let hit = cache.get(name)
  if (!hit) {
    hit = limit(() =>
      request<Packument>(`/${name.replace('/', '%2f')}`, { headers: { accept: 'application/vnd.npm.install-v1+json' } }),
    )
    cache.set(name, hit)
    // A failure is not an answer: the next audit in this process asks again.
    hit.catch(() => cache.delete(name))
  }
  return hit
}

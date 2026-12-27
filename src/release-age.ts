import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, posix } from 'node:path'
import semver from 'semver'
import { parse } from 'yaml'
import type { PackageManager, Root, Source } from './detect.ts'

/** How old a release must be before the package manager installs it. */
export interface ReleaseAge {
  minutes: number
  /** The file that says so. */
  from: string
  /** Packages that may be installed at once: names, patterns, or either with versions, such as "nx@21.6.5 || 21.6.6". */
  exclude: string[]
}

type Settings = { age: unknown; exclude: unknown }

const UNITS: Record<string, number> = { ms: 1 / 60_000, s: 1 / 60, m: 1, h: 60, d: 24 * 60, w: 7 * 24 * 60 }
const yaml = (age: string, exclude: string) => (text: string): Settings => {
  const file = (parse(text) ?? {}) as Record<string, unknown>
  return { age: file[age], exclude: file[exclude] }
}
function npmrc(text: string): Settings {
  const values = (key: string) => [...text.matchAll(/^[ \t]*([\w-]+)(?:[ \t]*\[\])?[ \t]*=[ \t]*(.*?)[ \t]*$/gm)]
    .filter((m) => m[1] === key).map((m) => m[2]!.replace(/^(["'])(.*)\1$/, '$2'))
  const exclude = values('min-release-age-exclude')
  return { age: values('min-release-age').at(-1), exclude: exclude.length ? exclude : undefined }
}

interface Kind { file: string; user: () => string; read: (text: string) => Settings; /** Unit of a plain number, in minutes. */ unit: number }
const KINDS: Record<PackageManager, Kind> = {
  pnpm: { file: 'pnpm-workspace.yaml', user: () => join(pnpmFolder(), 'config.yaml'), read: yaml('minimumReleaseAge', 'minimumReleaseAgeExclude'), unit: 1 },
  npm: { file: '.npmrc', user: () => process.env.NPM_CONFIG_USERCONFIG || join(homedir(), '.npmrc'), read: npmrc, unit: UNITS.d! },
  yarn: { file: '.yarnrc.yml', user: () => join(homedir(), '.yarnrc.yml'), read: yaml('npmMinimalAgeGate', 'npmPreapprovedPackages'), unit: 1 },
}

function pnpmFolder(): string {
  const { PNPM_CONFIG_HOME, XDG_CONFIG_HOME, LOCALAPPDATA } = process.env
  if (PNPM_CONFIG_HOME) return PNPM_CONFIG_HOME
  if (XDG_CONFIG_HOME) return join(XDG_CONFIG_HOME, 'pnpm')
  if (process.platform === 'win32') return join(LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local'), 'pnpm', 'config')
  return join(homedir(), process.platform === 'darwin' ? 'Library/Preferences/pnpm' : '.config/pnpm')
}

function toMinutes(value: unknown, unit: number): number {
  const [, amount, suffix] = String(value).trim().match(/^(\d*\.?\d+)(ms|s|m|h|d|w)?$/) ?? []
  if (!amount) throw new Error(`"${value}" is not a minimum release age`)
  return Number(amount) * (suffix ? UNITS[suffix]! : unit)
}

/** The setting of the project, or else the user's own; null if neither has one. Read from the files, because the package manager
 *  itself must not run in the project. Built-in defaults do not count: with them an update is still shown as one. */
export async function readReleaseAge({ path, pm }: Root, files: string[], source: Source, warnings: string[]): Promise<ReleaseAge | null> {
  const { file, user, read, unit } = KINDS[pm]
  const own = posix.join(path, file)
  const load = async (from: string, text: () => Promise<string>) => {
    try {
      const { age, exclude } = read(await text())
      return { from, minutes: age === undefined || age === null ? null : toMinutes(age, unit), exclude: exclude === undefined ? null : [exclude].flat().map(String) }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
      warnings.push(`${from}: minimum release age not read, ${(error as Error).message.split('\n')[0]}`)
      return null
    }
  }
  const found = [
    files.includes(own) ? await load(own, () => source.read(own)) : null,
    await load(user().replace(homedir(), '~'), () => readFile(user(), 'utf8')),
  ].filter((s) => s !== null)
  const age = found.find((s) => s.minutes !== null)
  return age?.minutes ? { minutes: age.minutes, from: age.from, exclude: found.find((s) => s.exclude)?.exclude ?? [] } : null
}

/** Whether the setting does not apply to this version. As in pnpm, the last pattern that matches decides, and "!" turns one around. */
export function isExcluded({ exclude }: ReleaseAge, name: string, version: string): boolean {
  let excluded = exclude.length > 0 && exclude.every((e) => e.startsWith('!'))
  for (const entry of exclude) {
    const [, not, pattern = '', range] = entry.match(/^(!?)(.[^@]*)(?:@(.+))?$/) ?? []
    const names = new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*+/g, '.*').replace(/\?/g, '.')}$`)
    if (names.test(name) && (!range || semver.satisfies(version, range.replace(/^npm:/, ''), { includePrerelease: true }))) excluded = !not
  }
  return excluded
}

import { spawnSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { styleText } from 'node:util'
import semver from 'semver'

const NAME = 'dependa-warden'
const FORMULA = `sabbaken/tap/${NAME}`
/** The formula itself, not the GitHub release: it is what Homebrew would install. */
const URL_OF_FORMULA = `https://raw.githubusercontent.com/sabbaken/homebrew-tap/HEAD/Formula/${NAME}.rb`

/** The Homebrew folder that the file was installed into, or null, for example in a git checkout. */
export function brewPrefix(file = fileURLToPath(import.meta.url)): string | null {
  const at = file.indexOf(`/Cellar/${NAME}/`)
  return at > 0 ? file.slice(0, at) : null
}

/** The version that the formula installs, if it is newer than `current`. */
export function newerVersion(formula: string, current: string): string | null {
  const version = semver.valid(/^\s*url ".*\/v([^/"]+)\.tar\.gz"/m.exec(formula)?.[1])
  return version && semver.gt(version, current) ? version : null
}

/** The version that Homebrew can update this program to; null if there is none, it is unknown, or Homebrew did not install it. */
export async function availableUpdate(): Promise<string | null> {
  if (!brewPrefix()) return null
  try {
    const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8')) as { version: string }
    const res = await fetch(URL_OF_FORMULA, { signal: AbortSignal.timeout(5000) })
    return res.ok ? newerVersion(await res.text(), manifest.version) : null
  } catch {
    return null // offline: ask at the next start
  }
}

/** Updates with Homebrew in the normal terminal, then runs the new version until it ends. Returns the exit code.
 *  It blocks and loads nothing on the way, because Homebrew deletes the files of the running version. */
export function selfUpdate(version: string, prefix = brewPrefix()): number {
  if (!prefix) throw new Error('not installed with Homebrew')
  const brew = join(prefix, 'bin/brew')
  const program = join(prefix, 'opt', NAME, 'bin', NAME)
  // The user has already agreed, and the new formulae are fetched right before the upgrade.
  const env = { ...process.env, HOMEBREW_NO_ASK: '1', HOMEBREW_NO_AUTO_UPDATE: '1', HOMEBREW_NO_ENV_HINTS: '1' }
  const failed = (reason: string) => {
    console.error(styleText('red', `\nDependa Warden was not updated: ${reason}.`))
    console.error(`Try it yourself: brew update && brew upgrade ${FORMULA}`)
    return 1
  }

  console.log(styleText('bold', `Updating Dependa Warden to ${version} with Homebrew...`))
  // It also fails if some other tap is broken, so only the version at the end decides.
  const update = spawnSync(brew, ['update'], { stdio: 'inherit', env })
  if (update.error) return failed(update.error.message)
  if (stopped(update)) return failed('stopped')
  const upgrade = spawnSync(brew, ['upgrade', '--formula', FORMULA], { stdio: 'inherit', env })
  if (stopped(upgrade)) return failed('stopped')

  const installed = spawnSync(program, ['--version'], { encoding: 'utf8' }).stdout?.trim() ?? ''
  // Without this check, a formula that Homebrew holds back would lead to the same question again and again.
  if (!semver.valid(installed) || semver.lt(installed, version)) {
    return failed(upgrade.status ? 'Homebrew failed, see above' : `Homebrew left version ${semver.valid(installed) ?? 'unknown'}`)
  }
  console.log(styleText('green', `\nUpdated to ${installed}.`))
  return spawnSync(program, [], { stdio: 'inherit' }).status ?? 1
}

/** Ctrl+C ends a program with a signal, or with 130 if it handles the signal itself. */
const stopped = ({ signal, status }: { signal: NodeJS.Signals | null; status: number | null }) => signal !== null || status === 130

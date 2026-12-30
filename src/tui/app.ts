import type { fixProjects } from '../fix/fix.ts'
import type { Settings } from '../fix/scope.ts'
import type { FixOutcome, Goal } from '../fix/types.ts'
import type { openFile } from '../open.ts'
import type { runAudit, updatePage } from '../run.ts'
import { HOME, short, type Project } from '../store.ts'
import type { ActionId } from './actions.ts'
import type { Key } from './keys.ts'
import { frame, type Body, type Frame, type Hint, type Notice, type Size } from './layout.ts'
import { newVersionScreen } from './new-version.ts'
import { projectsScreen } from './projects.ts'
import { clean, cut } from './text.ts'

export interface Screen {
  title: string
  hints(): Hint[]
  body(columns: number, rows: number): Body
  press(key: Key): void
  /** A question that waits for an answer; shown right above the hints. */
  question?(): string | null
  /** Stops what is running. If that needs a cleanup, returns a promise that resolves after it. */
  stop?(): Promise<void> | undefined
}

/** Everything outside the interface, so that tests can replace it. */
export interface Host {
  size(): Size
  draw(frame: Frame): void
  /** Ends the program at once; `lines` go to the normal terminal. */
  quit(code: number, lines: string[]): void
  /** A newer version of this program that can be installed. Never rejects. */
  availableUpdate(): Promise<string | null>
  /** Ends the interface like `quit`, installs that version and opens it. */
  selfUpdate(version: string, lines: string[]): void
  fixProjects: typeof fixProjects
  runAudit: typeof runAudit
  updatePage: typeof updatePage
  openFile: typeof openFile
}

/** State shared by the screens, and the current screen. */
export class App {
  readonly host: Host
  projects: Project[] = []
  selected: ReadonlySet<string> = new Set()
  /** Projects whose last audit in this session failed, in case the failure could not be saved. */
  readonly failed = new Set<string>()
  /** What to do with the selected projects. */
  ticked: ReadonlySet<ActionId> = new Set(['audit'])
  /** What the user tells Claude Code for the next update of each kind; empty if nothing. Used once. */
  notes: Record<Goal, string> = { safe: '', latest: '' }
  /** How to do the updates of each kind; kept until the program ends. */
  settings: Record<Goal, Settings> = { safe: { separate: false, skipBreaking: false }, latest: { separate: false, skipBreaking: false } }
  /** True once the program only waits for a cleanup before it ends. */
  leaving = false
  /** A newer version of this program, if there is one. */
  newVersion: string | null = null
  /** What the user must still find after the interface is gone. */
  #results: string[] = []
  #notice: Notice | null = null
  #screen: Screen
  #home: ReturnType<typeof projectsScreen>
  #scheduled = false
  /** True after the first key press. */
  #used = false

  constructor(host: Host) {
    this.host = host
    this.#screen = this.#home = projectsScreen(this)
    void this.#home.load()
    void this.#findUpdate()
  }

  /** Asks about a new version at every start, but does not interrupt a user who is already doing something. */
  async #findUpdate() {
    this.newVersion = await this.host.availableUpdate()
    if (!this.newVersion || this.leaving) return
    if (this.#used) this.notify(this.#home, `Dependa Warden ${this.newVersion} is available. Press u to update.`)
    else this.offerUpdate()
  }

  offerUpdate() {
    if (this.newVersion) this.show(newVersionScreen(this, this.newVersion))
  }

  /** Ends the interface to install the new version. */
  updateSelf() {
    if (this.leaving || !this.newVersion) return
    this.leaving = true
    this.host.selfUpdate(this.newVersion, this.#results)
  }

  chosen = () => this.projects.filter((p) => this.selected.has(p.name))

  show(screen: Screen) {
    this.#screen = screen
    this.#notice = null
    this.changed()
  }

  /** Back to the project list, read again from disk. `focus` moves the cursor to that project. */
  home(focus?: string) {
    this.show(this.#home)
    void this.#home.load(focus)
  }

  /** Shows a message until the next key press; ignored if the user has already left that screen. */
  notify(screen: Screen | 'current', text: string, error = false) {
    if (screen !== 'current' && screen !== this.#screen) return
    this.#notice = { text, error }
    this.changed()
  }

  press(key: Key) {
    this.#used = true
    if (key.ctrl && key.name === 'c') return this.leaving ? this.quitNow(130) : void this.leave()
    this.#notice = null
    this.#screen.press(key)
    this.changed()
  }

  /** Quits, but first stops what is running and waits for its cleanup. */
  async leave(code = 0) {
    if (this.leaving) return
    this.leaving = true
    const cleanup = this.#screen.stop?.()
    if (cleanup) {
      this.changed()
      await cleanup
    }
    this.host.quit(code, this.#results)
  }

  /** Quits without waiting for a cleanup. */
  quitNow(code: number) {
    this.host.quit(code, [...this.#results, `Quit before the cleanup finished: an unfinished copy may be left in ${short(HOME)}/worktrees, and a branch without a pull request on GitHub`])
  }

  /** Prints the text in the normal terminal at the end. */
  keep(text: string) {
    this.#results.push(clean(text))
  }

  remember(outcome: FixOutcome) {
    const name = outcome.project.name + (outcome.package ? ` (${outcome.package})` : '')
    if (outcome.status === 'opened') this.keep(`${outcome.goal === 'safe' ? 'Pull request' : 'Upgrade pull request'} for ${name}: ${outcome.url}`)
    else if (outcome.status === 'failed' && outcome.worktree) {
      this.keep(`The ${outcome.goal === 'safe' ? 'update' : 'upgrade'} of ${name} failed (${cut(outcome.error, 200)}). Unfinished work is kept in ${short(outcome.worktree)}`)
    }
    if (outcome.leftover) this.keep(`Could not remove the copy of ${name} in ${short(outcome.leftover)}`)
  }

  /** Draws soon; many changes at once give one frame. */
  changed() {
    if (this.#scheduled) return
    this.#scheduled = true
    setImmediate(() => {
      this.#scheduled = false
      this.host.draw(this.frame())
    })
  }

  frame(): Frame {
    const screen = this.#screen
    const question = screen.question?.()
    const view = {
      title: screen.title,
      status: this.projects.length ? `${this.chosen().length} of ${this.projects.length} selected` : '',
      notice: question ? { text: question, error: false } : this.#notice,
      hints: screen.hints(),
      body: (columns: number, rows: number) => screen.body(columns, rows),
    }
    const size = this.host.size()
    const drawn = frame(view, size)
    // Only the drawn body knows whether it can scroll, and that changes the hints.
    const hints = screen.hints()
    return hints.length === view.hints.length ? drawn : frame({ ...view, hints }, size)
  }
}

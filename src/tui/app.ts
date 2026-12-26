import type { openFile } from '../open.ts'
import type { runAudit } from '../run.ts'
import type { Project } from '../store.ts'
import type { Key } from './keys.ts'
import { frame, type Body, type Frame, type Hint, type Notice, type Size } from './layout.ts'
import { projectsScreen } from './projects.ts'

export interface Screen {
  title: string
  hints(): Hint[]
  body(columns: number, rows: number): Body
  press(key: Key): void
  /** A question that waits for an answer; shown right above the hints. */
  question?(): string | null
}

/** Everything outside the interface, so that tests can replace it. */
export interface Host {
  size(): Size
  draw(frame: Frame): void
  quit(): void
  runAudit: typeof runAudit
  openFile: typeof openFile
}

/** State shared by the screens, and the current screen. */
export class App {
  readonly host: Host
  projects: Project[] = []
  selected: ReadonlySet<string> = new Set()
  /** Projects whose last audit in this session failed, in case the failure could not be saved. */
  readonly failed = new Set<string>()
  #notice: Notice | null = null
  #screen: Screen
  #home: ReturnType<typeof projectsScreen>
  #scheduled = false

  constructor(host: Host) {
    this.host = host
    this.#screen = this.#home = projectsScreen(this)
    void this.#home.load()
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
    if (key.ctrl && key.name === 'c') return this.host.quit()
    this.#notice = null
    this.#screen.press(key)
    this.changed()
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

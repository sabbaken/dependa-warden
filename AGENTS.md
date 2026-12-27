# dependa-warden

CLI that audits dependencies across several local Node.js / JavaScript / TypeScript repositories. Other ecosystems are out of scope.

- Node runs the TypeScript directly, there is no build step. Use only erasable TypeScript syntax and `.ts` import extensions.
- This project uses the newest Node.js 26 and the newest pnpm 12. Only the major versions are set (`.nvmrc`, `engines`, the Homebrew formula); do not pin exact ones.
- Checks: `pnpm typecheck && pnpm test`.
- An audit is read-only: it reads lockfiles and package.json files and asks git, the npm registry and, for Node.js releases and their end of support, nodejs.org and raw.githubusercontent.com. It never installs or runs anything in the audited project.
- An audit checks the newest commit of the default branch of `origin`, not the user's folder (`latest.ts`): it fetches that commit and reads the files from git, without a checkout and without changing refs. If the fetch fails, the project fails.
- Never show an unchecked thing as clean. Add a warning to the report, or fail that project.
- `toolchain.ts` checks the versions of Node.js and of the package managers in use, wherever the project sets them (package.json, version files, Dockerfiles, GitHub workflows). A range or a tag like `node:26` counts as the newest release that it allows. A version that cannot be read is a warning; one that is not set is only shown as "not set". Updates (`src/fix/`) do not change these versions. One with known vulnerabilities or past its end of life makes a project "vulnerable", like a package does; one that is only old makes it "outdated". In the HTML page the lists "Vulnerabilities" (end of life or vulnerable) and "Outdated" show them too, before the packages; the numbers by level in the tables count only packages.
- Markdown and JSON reports are for agents, one per project. People get one self-contained HTML page per run (`src/html.ts`, `src/page/`): no network, and all data in it is untrusted.
- `reports/index.html` (`contents.ts`, `src/page/index.js`) lists all these pages. It is built from the data inside the pages, after every page written and at every start. The name must not change: people bookmark it. `common.js` is inlined into both kinds of page.
- The logo is `assets/logo.jpeg`. The pages embed `src/page/logo.png`, a 64x64 copy of it without the white corners, also as the tab icon; make it again when the logo changes. README.md shows `assets/logo.png`, a 320x320 copy with transparent corners.
- `node scripts/screenshot.ts` makes the report pictures in README.md (`assets/report-*.png`) from invented projects. Run it when the look of the report changes.
- `dependa-warden` without arguments is a full-screen interface in `src/tui/`, drawn by hand: a screen returns rows of spans, and `layout.ts` keeps the key hints at the bottom. Actions are checkboxes in `actions.ts` that may need another one first; `run.ts` runs the ticked ones. Never write to the terminal while it is open.
- Names, paths and errors are untrusted text: put them on the screen only as spans, which `text.ts` cleans and measures.
- User data (project list, reports) lives in `~/.dependa-warden`. Every start deletes audit reports older than 7 days (`removeOldReports` in `store.ts`), but not the `-fix.log` files. Set `DEPENDA_WARDEN_HOME` to a temporary folder when testing by hand.
- Releases go out through Homebrew (`sabbaken/homebrew-tap`). `pnpm run release` publishes the version in package.json: it tags the pushed commit and writes `packaging/dependa-warden.rb` into the tap. Edit the formula here, never in the tap. It installs `src/` outside `node_modules`, because Node does not run TypeScript from there, and starts it with Homebrew's Node.js without changing PATH.

Updating dependencies (`src/fix/`, entry `fixProjects` in `fix.ts`; the interface runs it after the audit, in `src/tui/update.ts`):
- There are two goals (`Goal` in `types.ts`): "safe" removes vulnerabilities with the smallest change, "latest" upgrades direct dependencies to their newest versions. Each has its own action, note, branch prefix and pull request. In one run all projects are done for "safe" first, then for "latest". Both start from the default branch, so their pull requests can conflict.
- Each goal has two settings (`Settings` in `scope.ts`, both off at first): a separate pull request for each package, and skipping versions that may break. "May break" is a new major version, or a new minor one below 1.0. `scope.ts` decides what belongs to a pull request; the interface and the update both use it. Whatever is left out must be shown with the reason.
- With separate pull requests each package starts again from the default branch in its own worktree; only the checks before the change are shared. A package that an earlier pull request of the run brought along is "included" and gets no other one.
- It audits first, and works in a git worktree under `DEPENDA_WARDEN_HOME/worktrees` on a new branch from the remote default branch, never in the user's own checkout. It needs 2 GB of free disk space.
- After each project the HTML page of the audit is written again (`updatePage` in `run.ts`) with a link to the pull request and green ticks. A tick means fixed in the pull request (`pageUpdate` in `html.ts`); the numbers and the status stay those of the audited commit until the merge.
- The result is a pull request, a draft if a check that passed before now fails or cannot run. The CLI pushes only its own new branch; it never merges.
- Before the install, `registryProblem` in `checks.ts` asks the registry without the macOS certificate service, as in the agent's sandbox: pnpm 12.4.1 hangs there. If that fails, the project fails at once with what to do; never let the agent find out by waiting.
- Claude Code changes the files. It does not commit, push or call GitHub: its permissions and the sandbox settings in `agent.ts` prevent that, never loosen them to `bypassPermissions`.
- The user can add a note per goal for one run (`note.ts` in the interface). For "latest" it also says which packages to upgrade; without it, all outdated ones. The agent gets it as an instruction, apart from the untrusted data.
- The agent can give up on a whole project (`blocked` in its answer, `AgentBlocked` in `agent.ts`) when something outside the task is broken, such as the network. The project then fails with that reason, also for its other packages and goals of the run; work verified in an earlier round still becomes a draft.
- The agent may skip a package if it gives a reason (the note, or no safe way to update). It is not sent back to that package, but the report still lists it as vulnerable or behind with the reason. With a note, one "*" entry may explain all packages that an upgrade left out.
- Trust the audits, installs and checks that the CLI runs before and after, not what the agent says. Checks run with their original commands even if the script was changed.
- Everything in the pull request text is untrusted and public: build it with `text.ts`, which escapes it and removes local paths and secrets.
- Programs run through `process.ts`: no shell with inserted values, no prompts, and an abort or timeout stops the whole process tree.
- Leave the interface with `app.leave()`, never `process.exit`: it stops an update and waits until its worktree is removed.
- Projects run one at a time, because e2e tests use fixed ports; no port remapping or containers.

Decided for the next stages:
- Do not copy `.env` files into the worktree unless the user listed them for that project.

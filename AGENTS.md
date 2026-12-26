# upgrader

CLI that audits dependencies across several local Node.js / JavaScript / TypeScript repositories. Other ecosystems are out of scope.

- Node runs the TypeScript directly, there is no build step. Use only erasable TypeScript syntax and `.ts` import extensions.
- Checks: `pnpm typecheck && pnpm test`.
- An audit is read-only: it reads lockfiles and package.json files and asks git and the npm registry. It never installs or runs anything in the audited project.
- An audit checks the newest commit of the default branch of `origin`, not the user's folder (`latest.ts`): it fetches that commit and reads the files from git, without a checkout and without changing refs. If the fetch fails, the project fails.
- Never show an unchecked thing as clean. Add a warning to the report, or fail that project.
- Markdown and JSON reports are for agents, one per project. People get one self-contained HTML page per run (`src/html.ts`, `src/page/`): no network, and all data in it is untrusted.
- `upgrader` without arguments is a full-screen interface in `src/tui/`, drawn by hand: a screen returns rows of spans, and `layout.ts` keeps the key hints at the bottom. Actions are checkboxes in `actions.ts` that may need another one first; `run.ts` runs the ticked ones. Never write to the terminal while it is open.
- Names, paths and errors are untrusted text: put them on the screen only as spans, which `text.ts` cleans and measures.
- User data (project list, reports) lives in `~/.upgrader`. Every start deletes audit reports older than 7 days (`removeOldReports` in `store.ts`), but not the `-fix.log` files. Set `UPGRADER_HOME` to a temporary folder when testing by hand.

Updating vulnerable dependencies (`src/fix/`, entry `fixProjects` in `fix.ts`; the interface runs it after the audit, in `src/tui/update.ts`):
- It audits first, and works in a git worktree under `UPGRADER_HOME/worktrees` on a new branch from the remote default branch, never in the user's own checkout. It needs 2 GB of free disk space.
- After each project the HTML page of the audit is written again (`updatePage` in `run.ts`) with a link to the pull request and green ticks. A tick means fixed in the pull request (`pageUpdate` in `html.ts`); the numbers and the status stay those of the audited commit until the merge.
- The result is a pull request, a draft if a check that passed before now fails or cannot run. The CLI pushes only its own new branch; it never merges.
- Claude Code changes the files. It does not commit, push or call GitHub: its permissions and the sandbox settings in `agent.ts` prevent that, never loosen them to `bypassPermissions`.
- The user can add a note for one run (`note.ts` in the interface). The agent gets it as an instruction, apart from the untrusted data.
- The agent may skip a package if it gives a reason (the note, or no safe way to update). It is not sent back to that package, but the report still lists it as vulnerable with the reason.
- Trust the audits, installs and checks that the CLI runs before and after, not what the agent says. Checks run with their original commands even if the script was changed.
- Everything in the pull request text is untrusted and public: build it with `text.ts`, which escapes it and removes local paths and secrets.
- Programs run through `process.ts`: no shell with inserted values, no prompts, and an abort or timeout stops the whole process tree.
- Leave the interface with `app.leave()`, never `process.exit`: it stops an update and waits until its worktree is removed.
- Projects run one at a time, because e2e tests use fixed ports; no port remapping or containers.

Decided for the next stages (general upgrades):
- Do not copy `.env` files into the worktree unless the user listed them for that project.

# upgrader

CLI that audits dependencies across several local Node.js / JavaScript / TypeScript repositories. Other ecosystems are out of scope.

- Node runs the TypeScript directly, there is no build step. Use only erasable TypeScript syntax and `.ts` import extensions.
- Checks: `pnpm typecheck && pnpm test`.
- An audit is read-only: it reads lockfiles and package.json files and asks the npm registry. It never installs or runs anything in the audited project.
- Never show an unchecked thing as clean. Add a warning to the report, or fail that project.
- Markdown and JSON reports are for agents, one per project. People get one self-contained HTML page per run (`src/html.ts`, `src/page/`): no network, and all data in it is untrusted.
- User data (project list, reports) lives in `~/.upgrader`. Set `UPGRADER_HOME` to a temporary folder when testing by hand.

Decided for the next stages (fix security, upgrade):
- Work in a git worktree on a new branch, never in the user's own checkout. Do not push or merge.
- Run the project's checks before and after the change. The CLI runs them, not the agent.
- E2e tests run one project at a time; no port remapping or containers.
- Do not copy `.env` files into the worktree unless the user listed them for that project.

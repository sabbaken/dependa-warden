<img src="assets/logo.png" alt="" width="160">

# Dependa Warden

Dependa Warden is a CLI tool that audits dependencies across multiple local Node.js projects. The audit runs without AI and produces an HTML report of vulnerable and outdated dependencies.

If you want automatic updates, Dependa Warden uses Claude Code to fix vulnerable packages with the smallest possible changes or upgrade all outdated direct dependencies. It opens pull requests for you to review.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/report-dark.png">
  <img src="assets/report-light.png" alt="A report on five projects, one for each status: failed, incomplete, vulnerable, outdated and clean">
</picture>

## Install

```sh
brew install sabbaken/tap/dependa-warden
```

Then open it from any folder:

```sh
dependa-warden
```

`dependa-warden --help` lists the other commands. Automatic updates require [Claude Code](https://code.claude.com) and the [GitHub CLI](https://cli.github.com), both signed in.

If pnpm, npm or Yarn has a minimum release age (`minimumReleaseAge`, `min-release-age`, `npmMinimalAgeGate`), versions that are still too new are listed as "waiting" with the date when they can be installed. They do not count as outdated, and updates leave them alone. The same goes for a vulnerable package whose fix is too new: it moves to the "waiting" column, but the project stays vulnerable. Switch off "Hide versions too new to install" above the table to count them too.

When a new version is out, Dependa Warden asks at the start whether to update: press `y`, and it runs Homebrew and opens the new version. You can also do it yourself: `brew update && brew upgrade dependa-warden`.

## Release

1. Raise `version` in `package.json`, commit and push.
2. Run `pnpm run release`.

It runs the checks, creates the tag and the GitHub release, and updates the formula in [homebrew-tap](https://github.com/sabbaken/homebrew-tap).

<img src="assets/logo.png" alt="" width="160">

# Dependa Warden

Audits dependencies across several local Node.js projects, and can update them with Claude Code, one pull request at a time.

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

`dependa-warden --help` lists the other commands. Updating dependencies also needs [Claude Code](https://code.claude.com) and the [GitHub CLI](https://cli.github.com), both signed in; audits work without them.

If pnpm, npm or Yarn has a minimum release age (`minimumReleaseAge`, `min-release-age`, `npmMinimalAgeGate`), versions that are still too new are listed as "waiting" with the date when they can be installed. They do not count as outdated, and updates leave them alone. Switch off "Hide versions too new to install" above the table to count them too.

When a new version is out, Dependa Warden asks at the start whether to update: press `y`, and it runs Homebrew and opens the new version. You can also do it yourself: `brew update && brew upgrade dependa-warden`.

## Release

1. Raise `version` in `package.json`, commit and push.
2. Run `pnpm run release`.

It runs the checks, creates the tag and the GitHub release, and updates the formula in [homebrew-tap](https://github.com/sabbaken/homebrew-tap).

#!/usr/bin/env bash
# Publishes the version in package.json: a tag and a GitHub release here, and the formula in the Homebrew tap.
# Safe to run again for the same commit if it stopped halfway.
set -euo pipefail
cd "$(dirname "$0")/.."

REPO=sabbaken/dependa-warden
TAP=sabbaken/homebrew-tap
VERSION=$(node -p 'require("./package.json").version')
TAG="v$VERSION"
URL="https://github.com/$REPO/archive/refs/tags/$TAG.tar.gz"

die() { echo "release: $*" >&2; exit 1; }

[ -z "$(git status --porcelain)" ] || die "commit your changes first"
git fetch --quiet --tags origin
HEAD=$(git rev-parse HEAD)
[ -n "$(git branch -r --contains "$HEAD")" ] || die "push this commit first"
if git rev-parse -q --verify "refs/tags/$TAG" >/dev/null; then
  [ "$(git rev-parse "$TAG^{commit}")" = "$HEAD" ] || die "$TAG is already another commit; raise the version in package.json"
fi

pnpm install --frozen-lockfile
pnpm typecheck
pnpm test

git rev-parse -q --verify "refs/tags/$TAG" >/dev/null || git tag "$TAG"
git push origin "refs/tags/$TAG"
gh release view "$TAG" --repo "$REPO" >/dev/null 2>&1 ||
  gh release create "$TAG" --repo "$REPO" --verify-tag --generate-notes

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
curl -fsSL --retry 5 --retry-all-errors "$URL" -o "$WORK/source.tar.gz"
SHA=$(shasum -a 256 "$WORK/source.tar.gz" | cut -d ' ' -f 1)

gh repo clone "$TAP" "$WORK/tap" -- --quiet
sed -e "s|@URL@|$URL|" -e "s|@SHA256@|$SHA|" packaging/dependa-warden.rb >"$WORK/tap/Formula/dependa-warden.rb"
git -C "$WORK/tap" add Formula/dependa-warden.rb
if git -C "$WORK/tap" diff --cached --quiet; then
  echo "The tap already has $TAG."
else
  git -C "$WORK/tap" commit --quiet -m "chore: update dependa-warden to $TAG"
  git -C "$WORK/tap" push --quiet
fi
echo "Published $TAG: brew install sabbaken/tap/dependa-warden"

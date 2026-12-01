#!/usr/bin/env bash
# Build the Dopame package with its pinned original Etherpad runtime assets.
set -euo pipefail
repo=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
asset=etherpad_3.3.22-1_amd64.deb
sha=6cd390d346e8ca255f700f2ec99657b148002eff287262c6a553762d175718fd
if [[ $(uname -sm) != 'Linux x86_64' ]]; then
  echo "Build this contest package on Linux x86_64." >&2
  exit 1
fi
stage=$(mktemp -d "${TMPDIR:-/tmp}/etherpad-package.XXXXXX")
trap 'rm -rf -- "$stage"' EXIT # Only this script-owned temporary extraction.
if [[ ${1:-} ]]; then
  archive=$(realpath "$1")
else
  archive="$stage/$asset"
  curl -fsSL --max-time 180 "https://github.com/ether/etherpad/releases/download/v3.3.22/$asset" -o "$archive"
fi
printf '%s  %s\n' "$sha" "$archive" | sha256sum --check -
cd "$repo"
acdev check --platform linux
acdev build
# The pinned release's ar member contains the same tar payload dpkg unpacks.
# Support standard Linux tooling even on a non-Debian build host.
if command -v ar >/dev/null; then
  ar p "$archive" data.tar.gz | tar --no-same-owner -xzpf - -C "$stage"
elif command -v dpkg-deb >/dev/null; then
  dpkg-deb -x "$archive" "$stage"
else
  echo 'Install GNU binutils (ar) and tar, or dpkg-deb, to unpack Etherpad.' >&2
  exit 1
fi
test -f "$stage/opt/etherpad/src/node/server.ts"
test -d "$stage/opt/etherpad/src/static"
for patch in "$repo"/patches/*.patch; do
  patch --batch --forward --fuzz=0 -d "$stage/opt/etherpad" -p1 < "$patch"
done
mkdir -p .acde/backend/vendor
test ! -e .acde/backend/vendor/etherpad
# The contest's 0.1.3 does not include backend.files. Its package maps the
# existing backend/ tree to the app's backend assets, so stage into that tree.
mv -- "$stage/opt/etherpad" .acde/backend/vendor/etherpad
mkdir -m 700 "$stage/precompile-work"
bun "$repo/scripts/precompile-etherpad.ts" "$repo/.acde/backend" "$stage/precompile-work"
test -f .acde/backend/server.js
test -f .acde/backend/acde-listen.js
test -f .acde/backend/vendor/etherpad/src/templates/pad.html
test -f .acde/backend/vendor/etherpad/LICENSE
test -e .acde/backend/vendor/etherpad/node_modules/ep_etherpad-lite/package.json
acdev check .acde --platform linux
printf 'Assembled Etherpad package: %s/.acde\n' "$repo"

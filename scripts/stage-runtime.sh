#!/usr/bin/env bash
# Materialize the pinned runtime as one private Bun file-loader input.
set -euo pipefail
repo=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
asset=etherpad_3.3.22-1_amd64.deb
sha=6cd390d346e8ca255f700f2ec99657b148002eff287262c6a553762d175718fd
if [[ $(uname -sm) != 'Linux x86_64' ]]; then
  echo 'Build this contest package on Linux x86_64.' >&2
  exit 1
fi
cd "$repo"
out="$repo/.release-runtime"
fingerprint=$( {
  printf '%s\n' "$sha"
  sha256sum scripts/stage-runtime.sh scripts/precompile-{etherpad,worker}.ts src/backend/*.ts patches/*.patch
} | sha256sum | cut -d' ' -f1 )
if [[ ! ${1:-} && -s "$out/stamp" && -s "$out/etherpad.payload" && -s "$out/digest.ts" ]]; then
  read -r previous actual < "$out/stamp"
  expected_ts=$(printf "export default '%s';" "$actual")
  if [[ "$previous" = "$fingerprint" && $(cat "$out/digest.ts") = "$expected_ts" ]] &&
      printf '%s  %s\n' "$actual" "$out/etherpad.payload" | sha256sum --check --status -; then
    echo 'Pinned private Etherpad runtime already prepared.'
    exit 0
  fi
fi
stage=$(mktemp -d "${TMPDIR:-/tmp}/etherpad-source-stage.XXXXXX")
trap 'rm -rf -- "$stage"' EXIT # Only our temporary compilation tree and fixture data.
if [[ ${1:-} ]]; then
  archive=$(realpath "$1")
else
  archive="$stage/$asset"
  curl -fsSL --max-time 180 "https://github.com/ether/etherpad/releases/download/v3.3.22/$asset" -o "$archive"
fi
printf '%s  %s\n' "$sha" "$archive" | sha256sum --check -
if command -v ar >/dev/null; then
  ar p "$archive" data.tar.gz | tar --no-same-owner -xzpf - -C "$stage"
elif command -v dpkg-deb >/dev/null; then
  dpkg-deb -x "$archive" "$stage"
else
  echo 'Install GNU binutils (ar) and tar, or dpkg-deb, to unpack Etherpad.' >&2
  exit 1
fi
if [[ ! ${1:-} ]]; then rm -f -- "$archive"; fi # Verified script-owned download.
vendor="$stage/opt/etherpad"
test -f "$vendor/src/node/server.ts"
test -f "$vendor/LICENSE"
test -e "$vendor/node_modules/ep_etherpad-lite/package.json"
for patch in "$repo"/patches/*.patch; do
  patch --batch --forward --fuzz=0 -d "$vendor" -p1 < "$patch"
done
mkdir -m 700 "$stage/precompile-work"
bun "$repo/scripts/precompile-etherpad.ts" "$vendor" "$stage/precompile-work"
# Build reproducibly, including pnpm's relative symbolic links. The runtime
# package contains this one asset; there is no separate unpacked vendor copy.
tar --format=gnu --sort=name --hard-dereference --mtime='@0' --owner=0 --group=0 --numeric-owner \
  -C "$vendor" -cf - . | gzip -n > "$stage/etherpad.payload"
digest=$(sha256sum "$stage/etherpad.payload" | cut -d' ' -f1)
printf "export default '%s';\n" "$digest" > "$stage/digest.ts"
printf '%s %s\n' "$fingerprint" "$digest" > "$stage/stamp"
mkdir -p "$out"
mv -f -- "$stage/etherpad.payload" "$out/etherpad.payload"
mv -f -- "$stage/digest.ts" "$out/digest.ts"
mv -f -- "$stage/stamp" "$out/stamp"
printf 'Prepared private Etherpad asset SHA-256 %s\n' "$digest"

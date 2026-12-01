#!/usr/bin/env bash
# Disposable control experiment for the pinned upstream release, not a Dopame build.
set -euo pipefail

repo=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
engine=${ETHERPAD_PROBE_ENGINE:-node}
version=3.3.22
file="etherpad_${version}-1_amd64.deb"
sha=6cd390d346e8ca255f700f2ec99657b148002eff287262c6a553762d175718fd
scratch=$(mktemp -d "${TMPDIR:-/tmp}/etherpad-upstream.XXXXXX")
echo "Probe files: $scratch"
if [[ ${1-} ]]; then
  cp -- "$1" "$scratch/$file"
else
  curl --fail --silent --show-error --location --max-time 180 \
    "https://github.com/ether/etherpad/releases/download/v$version/$file" -o "$scratch/$file"
fi
printf '%s  %s\n' "$sha" "$scratch/$file" | sha256sum --check -
dpkg-deb -x "$scratch/$file" "$scratch/pkg"
app="$scratch/pkg/opt/etherpad"
mkdir -p "$app/var"
printf '{"plugins":[]}\n' > "$app/var/installed_plugins.json"
port=$(python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1])')
cat > "$scratch/settings.json" <<CONFIG
{"ip":"127.0.0.1","port":$port,"dbType":"dirty","dbSettings":{"filename":"$scratch/pads.db"},
 "requireAuthentication":false,"requireAuthorization":false,"showUpdateCheck":false,"minify":false,
 "trustProxy":false,"suppressErrorsInPadText":true,"loglevel":"INFO"}
CONFIG
cd "$app"
export ETHERPAD_DIR="$app" ETHERPAD_PRODUCTION=true NODE_ENV=production
case "$engine" in
  node) launch=(node --require "$app/src/node_modules/tsx/dist/cjs/index.cjs" src/node/server.ts) ;;
  bun)
    ETHERPAD_ESBUILD_MODULE=$(find "$app/node_modules" -path '*/esbuild/lib/main.js' -print -quit)
    export ETHERPAD_ESBUILD_MODULE
    if [[ ! -f $ETHERPAD_ESBUILD_MODULE ]]; then echo "Missing release esbuild module" >&2; exit 1; fi
    launch=(bun "$repo/scripts/bun-upstream.ts")
    ;;
  *) echo "Unknown probe engine $engine" >&2; exit 1 ;;
esac
"${launch[@]}" --settings "$scratch/settings.json" > "$scratch/upstream.log" 2>&1 &
worker=$!
trap 'kill "$worker" 2>/dev/null || true; wait "$worker" 2>/dev/null || true' EXIT

origin="http://127.0.0.1:$port"
for _ in $(seq 1 60); do
  if curl -fsS --max-time 2 "$origin/health" > "$scratch/health.json" 2>/dev/null; then
    python3 - "$scratch/health.json" "$version" <<'PY'
import json
import sys
with open(sys.argv[1], encoding="utf8") as f:
    payload = json.load(f)
assert payload == {"status": "pass", "releaseId": sys.argv[2]}, payload
PY
    curl -fsS --max-time 8 "$origin/p/migration-smoke" > "$scratch/pad.html"
    grep -q 'Etherpad' "$scratch/pad.html"
    if [[ ${2-} ]]; then "$2" "$origin"; fi
    printf 'Upstream HTTP control OK (%s): %s, test pad rendered (%s bytes)\n' "$engine" "$version" "$(wc -c < "$scratch/pad.html")"
    exit 0
  fi
  if ! kill -0 "$worker" 2>/dev/null; then break; fi
  sleep .25
done
tail -40 "$scratch/upstream.log" >&2
exit 1

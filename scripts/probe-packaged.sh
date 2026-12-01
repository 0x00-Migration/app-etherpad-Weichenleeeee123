#!/usr/bin/env bash
# TCP control of the packaged backend; this does not run the Dopame shell.
set -euo pipefail
repo=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
package=${ETHERPAD_PACKAGE_DIR:-"$repo/.acde"}
scratch=$(mktemp -d "${TMPDIR:-/tmp}/etherpad-packed.XXXXXX")
bun=$(realpath "$(command -v bun)")
export ACDE_APP_DATA="$scratch/data"
export PORT=$(python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1])')
origin="http://127.0.0.1:$PORT"
worker=
succeeded=0
echo "Packaged probe files: $scratch"
stop() {
  if [[ $worker ]]; then
    kill -TERM "$worker" 2>/dev/null || true
    wait "$worker" 2>/dev/null || true
    worker=
  fi
}
cleanup() {
  stop
  if [[ $succeeded = 1 && ${KEEP_ETHERPAD_PROBE_DATA:-0} != 1 ]]; then
    rm -rf -- "$scratch/data" # Only this test's disposable private runtime cache.
  fi
}
trap cleanup EXIT

start() {
  # Use an isolated CWD and a system-only PATH like the installed worker.
  (
    cd "$scratch"
    export PATH=/usr/bin:/bin
    unset NODE_ENV ETHERPAD_DIR ETHERPAD_PRODUCTION
    exec "$bun" "$package/backend/server.js"
  ) >> "$scratch/server.log" 2>&1 &
  worker=$!
  for _ in $(seq 1 100); do
    if curl -fsS --max-time 2 "$origin/health" > "$scratch/health.json" 2>/dev/null; then
      python3 - "$scratch/health.json" <<'PY'
import json
import sys
with open(sys.argv[1], encoding="utf8") as f:
    payload = json.load(f)
assert payload == {"status": "pass", "releaseId": "3.3.22"}, payload
PY
      return
    fi
    if ! kill -0 "$worker" 2>/dev/null; then break; fi
    sleep .25
  done
  tail -60 "$scratch/server.log" >&2
  return 1
}

start
curl -fsS --max-time 8 "$origin/" > "$scratch/index.html"
curl -fsS --max-time 8 "$origin/p/packed-smoke" > "$scratch/pad.html"
grep -q 'Etherpad' "$scratch/index.html"
grep -q 'Etherpad' "$scratch/pad.html"
if [[ ${1-} ]]; then
  "$1" "$origin"
  stop
  start
  curl -fsS --max-time 8 "$origin/p/browser-control/export/txt" |
    grep -q 'Migration checkpoint alpha'
  printf 'PACKED_PERSISTENCE_PASS: pad text survived worker restart.\n'
fi
test -f "$ACDE_APP_DATA/settings.generated.json"
test "$(stat --format='%a' "$ACDE_APP_DATA/settings.generated.json")" = 600
test "$(stat --format='%a' "$ACDE_APP_DATA")" = 700
find "$ACDE_APP_DATA" -maxdepth 1 -name 'pads.rusty.db*' -print | grep -q .
printf 'PACKED_HTTP_CONTROL_PASS: package index, pad, health and private storage.\n'

succeeded=1

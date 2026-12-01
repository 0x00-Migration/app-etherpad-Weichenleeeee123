#!/usr/bin/env bash
# Check local startup failures and fail-closed readiness on a package copy.
set -euo pipefail
repo=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
package=$(realpath "${ETHERPAD_PACKAGE_DIR:-$repo/.acde}")
scratch=$(mktemp -d "${TMPDIR:-/tmp}/etherpad-boot-failure.XXXXXX")
cp -a "$package" "$scratch/package"
vendor="$scratch/package/backend/vendor/etherpad"
mode=${1:-frontend-source}
payload=$(find "$scratch/package/backend" -maxdepth 1 -type f -name '*.payload' -print)
if [[ -n "$payload" && "$mode" != archive-corrupt ]]; then
  vendor="$scratch/vendor"
  mkdir "$vendor"
  tar -xzf "$payload" -C "$vendor"
fi
if [[ "$mode" != archive-corrupt && ! -d "$vendor/dopame-precompiled" ]]; then mode=late-hook; fi
case "$mode" in
  archive-corrupt)
    test -n "$payload"
    printf '\nInjected archive digest failure for control.\n' >> "$payload"
    expected='The private Etherpad runtime archive did not match its SHA-256'
    ;;
  frontend-source)
    printf '\n// Injected browser bootstrap source drift for control.\n' >> "$vendor/src/templates/indexBootstrap.js"
    expected='Stale or damaged precompiled Etherpad browser bundle: index'
    ;;
  frontend-dependency)
    printf '\n// Injected browser module source drift for control.\n' >> "$vendor/src/static/js/ace2_inner.ts"
    expected='Stale or damaged precompiled Etherpad browser bundle: pad'
    ;;
  frontend-output)
    printf '\n// Injected browser bootstrap output drift for control.\n' >> "$vendor/dopame-precompiled/history.js"
    expected='Stale or damaged precompiled Etherpad browser bundle: history'
    ;;
  backend-source)
    printf '\n// Injected mixed server source drift for control.\n' >> "$vendor/src/node/server.ts"
    expected='Stale or missing precompiled Etherpad server module: src/node/server.ts'
    ;;
  backend-output)
    python3 - "$vendor/dopame-precompiled/server.json" <<'PY'
import json, sys
from pathlib import Path
p = Path(sys.argv[1])
data = json.loads(p.read_text())
data["src/node/server.ts"]["code"] += "\n// Injected mixed server output drift for control."
p.write_text(json.dumps(data))
PY
    expected='Stale or missing precompiled Etherpad server module: src/node/server.ts'
    ;;
  late-hook)
    python3 - "$vendor/src/node/hooks/express/specialpages.ts" <<'PY'
import re, sys
from pathlib import Path
p = Path(sys.argv[1])
s, hits = re.subn(
    r"(exports\.expressCreateServer = async \([^\n]+\) => \{)",
    r'\1\n  throw new Error("Injected startup hook failure for local control");',
    p.read_text(),
)
assert hits == 1
p.write_text(s)
PY
    expected='Injected startup hook failure for local control'
    ;;
  *) echo "Unknown failure control: $mode" >&2; exit 2 ;;
esac
if [[ -n "$payload" && "$mode" != archive-corrupt ]]; then
  # Deliberately let the changed archive pass the outer integrity gate only
  # inside this private fixture so the inner bundle-drift controls can run.
  original=$(sha256sum "$payload" | cut -d' ' -f1)
  tar --format=gnu --sort=name --hard-dereference --mtime='@0' --owner=0 --group=0 --numeric-owner \
    -C "$vendor" -cf - . | gzip -n > "$payload"
  mutated=$(sha256sum "$payload" | cut -d' ' -f1)
  python3 - "$scratch/package/backend/server.js" "$original" "$mutated" <<'PYHASH'
import sys
from pathlib import Path
server=Path(sys.argv[1])
body=server.read_text()
assert body.count(sys.argv[2]) == 1
server.write_text(body.replace(sys.argv[2], sys.argv[3]))
PYHASH
  rm -rf -- "$scratch/vendor" # Only the disposable fixture unpack.
fi
export ACDE_APP_DATA="$scratch/data"
export PORT="$(python3 -c 'import socket;s=socket.socket();s.bind(("127.0.0.1",0));print(s.getsockname()[1])')"
origin="http://127.0.0.1:$PORT"
bun "$scratch/package/backend/server.js" > "$scratch/failure.log" 2>&1 &
worker=$!
succeeded=0
cleanup() {
  kill -TERM "$worker" 2>/dev/null || true
  wait "$worker" 2>/dev/null || true
  if [[ $succeeded = 1 && ${KEEP_ETHERPAD_PROBE_DATA:-0} != 1 ]]; then
    rm -rf -- "$scratch/package" "$scratch/data" # Only our deliberately damaged fixture.
  fi
}
trap cleanup EXIT
echo "Boot failure diagnostics: $scratch"
status=
for _ in $(seq 1 160); do
  status=$(curl -s --max-time 2 -w '%{http_code}' -o /dev/null "$origin/__dopame_ready" || true)
  [[ "$status" = 204 || "$status" = 500 ]] && break
  if ! kill -0 "$worker" 2>/dev/null; then break; fi
  sleep .25
done
[[ "$status" = 500 ]] || { tail -50 "$scratch/failure.log" >&2; exit 1; }
grep -Fq "$expected" "$scratch/failure.log"
response=$(curl -sS --max-time 5 -w '\n%{http_code}' "$origin/")
grep -q 'Etherpad could not start' <<< "$response"
[[ "${response##*$'\n'}" = 503 ]]
printf 'BOOT_FAILURE_PASS (%s): startup failure never reported ready; returned a readable 503.\n' "$mode"

succeeded=1

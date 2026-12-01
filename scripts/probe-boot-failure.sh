#!/usr/bin/env bash
# Check failure after upstream installs its own /health, but before app routes.
set -euo pipefail
repo=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
package=$(realpath "${ETHERPAD_PACKAGE_DIR:-$repo/.acde}")
scratch=$(mktemp -d "${TMPDIR:-/tmp}/etherpad-boot-failure.XXXXXX")
cp -a "$package" "$scratch/package"
hook="$scratch/package/backend/vendor/etherpad/src/node/hooks/express/specialpages.ts"
python3 - "$hook" <<'PY'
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
export ACDE_APP_DATA="$scratch/data"
export PORT="$(python3 -c 'import socket;s=socket.socket();s.bind(("127.0.0.1",0));print(s.getsockname()[1])')"
origin="http://127.0.0.1:$PORT"
bun "$scratch/package/backend/server.js" > "$scratch/failure.log" 2>&1 &
worker=$!
trap 'kill -TERM "$worker" 2>/dev/null || true; wait "$worker" 2>/dev/null || true' EXIT
echo "Boot failure diagnostics: $scratch"
status=
for _ in $(seq 1 160); do
  status=$(curl -s --max-time 2 -w '%{http_code}' -o /dev/null "$origin/__dopame_ready" || true)
  [[ "$status" = 204 || "$status" = 500 ]] && break
  if ! kill -0 "$worker" 2>/dev/null; then break; fi
  sleep .25
done
[[ "$status" = 500 ]] || { tail -50 "$scratch/failure.log" >&2; exit 1; }
grep -q 'Injected startup hook failure for local control' "$scratch/failure.log"
response=$(curl -sS --max-time 5 -w '\n%{http_code}' "$origin/")
grep -q 'Etherpad could not start' <<< "$response"
[[ "${response##*$'\n'}" = 503 ]]
echo 'BOOT_FAILURE_PASS: failed upstream hook never reported ready; returned a readable 503.'

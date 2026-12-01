#!/usr/bin/env bash
# Isolated end-to-end archive extraction, restart and HTTP routing control.
set -euo pipefail
repo=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
package=$(realpath "${ETHERPAD_PACKAGE_DIR:-$repo/.acde}")
asset=$(find "$package/backend" -maxdepth 1 -type f -name '*.payload' -print)
[[ -f "$asset" && -z $(find "$package/web" -type f -name '*.payload' -print -quit) ]]
name="$(basename "$asset")"
scratch=$(mktemp -d "${TMPDIR:-/tmp}/etherpad-private-runtime.XXXXXX")
export ACDE_APP_DATA="$scratch/data"
export PORT="$(python3 -c 'import socket;s=socket.socket();s.bind(("127.0.0.1",0));print(s.getsockname()[1])')"
origin="http://127.0.0.1:$PORT"
worker=
succeeded=0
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
    rm -rf -- "$scratch/data"
  fi
}
trap cleanup EXIT
start() {
  env -u DOPAME_BUILD_BUNDLES bun "$package/backend/server.js" >> "$scratch/worker.log" 2>&1 &
  worker=$!
}
wait_ready() {
  local status
  for _ in $(seq 1 160); do
    status=$(curl -s --max-time 2 -w '%{http_code}' -o /dev/null "$origin/__dopame_ready" || true)
    [[ "$status" = 204 ]] && return 0
    if [[ "$status" = 500 ]] || ! kill -0 "$worker" 2>/dev/null; then break; fi
    sleep .25
  done
  tail -60 "$scratch/worker.log" >&2
  return 1
}
# Old digest identities are ignored and never overwritten. Data from a
# failed pre-initialize extraction can contain any subset of the archive.
stale="$ACDE_APP_DATA/cache/etherpad-3.3.22-dopame-stale"
mkdir -p "$stale"
printf 'older digest\n' > "$stale/.dopame-extracted"
echo "Private archive diagnostics: $scratch"
start
preparing=
for _ in $(seq 1 1200); do
  preparing=$(find "$ACDE_APP_DATA/cache" -maxdepth 1 -type d -name '.etherpad-preparing-*' -print -quit)
  if [[ -n "$preparing" ]]; then
    # Terminate only the disposable worker that this probe launched, while
    # extraction is in progress and before Etherpad can open the database.
    kill -KILL "$worker"
    wait "$worker" 2>/dev/null || true
    worker=
    break
  fi
  sleep .01
done
test -n "$preparing"
test -d "$preparing"
test ! -f "$preparing/.dopame-extracted"
test ! -e "$ACDE_APP_DATA/pads.rusty.db"

begin=$(date +%s%3N)
start
wait_ready
end=$(date +%s%3N)
curl -fsS "$origin/" -o "$scratch/home.html"
grep -q 'id="padname"' "$scratch/home.html"
grep -qx 'older digest' "$stale/.dopame-extracted"
test -d "$preparing"
published=$(find "$ACDE_APP_DATA/cache" -mindepth 1 -maxdepth 1 -type d -name 'etherpad-*-dopame-*' ! -path "$stale" -print)
[[ -f "$published/.dopame-extracted" ]]
test -e "$published/node_modules/ep_etherpad-lite/package.json"
test -z "$(find "$published" -type f -name esbuild -perm /111 -print -quit)"
marker="$(stat -c '%i:%Y' "$published/.dopame-extracted")"

# Verify the actual backend HTTP handler does not serve the archive,
# including the backend-looking URL. This is not a shell-broker test.
for path in "/$name" "/backend/$name" "/app/etherpad/backend/$name" "/static/$name" "/.release-runtime/etherpad.payload"; do
  status=$(curl -sS --max-time 5 --max-filesize 1048576 -w '%{http_code}' -o /dev/null "$origin$path")
  [[ "$status" = 404 || "$status" = 403 ]]
done

stop
start
wait_ready
test "$(stat -c '%i:%Y' "$published/.dopame-extracted")" = "$marker"
test "$(find "$ACDE_APP_DATA/cache" -mindepth 1 -maxdepth 1 -type d -name 'etherpad-*-dopame-*' ! -path "$stale" -printf '.' | wc -c)" = 1
succeeded=1
printf 'PRIVATE_RUNTIME_PASS: interrupted cold extraction recovered in %s ms; stale cache ignored, archive HTTP routes denied, warm cache reused.\n' "$((end-begin))"

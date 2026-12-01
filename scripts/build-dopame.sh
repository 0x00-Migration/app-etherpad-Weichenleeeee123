#!/usr/bin/env bash
# Convenience wrapper; the organizer's install/check/build sequence also works.
set -euo pipefail
repo=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
cd "$repo"
./scripts/stage-runtime.sh "$@"
acdev check --platform linux
acdev build
acdev check .acde --platform linux
test "$(find .acde/backend -maxdepth 1 -type f -name '*.payload' -printf '.' | wc -c)" = 1

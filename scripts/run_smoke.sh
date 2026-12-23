#!/usr/bin/env bash
# Runs scripts/emulator_smoke.py and passes only if it exits 0 AND prints its final
# "EMULATOR SMOKE TEST PASSED" line. A truncated or stubbed smoke script exits 0 without
# testing anything (G33/G39 branches did this); this makes that a failure instead of a green run.
set -uo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
log="$(mktemp)"
python3 -u "$here/emulator_smoke.py" "$@" 2>&1 | tee "$log"
status=${PIPESTATUS[0]}
if [ "$status" -ne 0 ]; then
  rm -f "$log"
  exit "$status"
fi
if ! grep -qx 'EMULATOR SMOKE TEST PASSED' "$log"; then
  echo "::error::emulator_smoke.py exited 0 without printing 'EMULATOR SMOKE TEST PASSED' (truncated or stubbed script?)"
  rm -f "$log"
  exit 1
fi
rm -f "$log"

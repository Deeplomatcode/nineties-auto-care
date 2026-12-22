#!/usr/bin/env bash
# Fails if dist/ contains either exact local-stack value — localhost:3001 (the local backend's
# own URL) or hpk_v1.local (the local stack's fixed publishable key) — in any built .js or .html
# file. This is the exact mistake Checkpoint I shipped: a deployed build silently fell back to
# the local backend's URL, so "Try the live demo" (and every sign-in) hung forever against a
# server that was never reachable from a visitor's browser.
#
# Matches the two literal values, not the bare word "localhost": vite.config.ts always defines
# __BACKEND_URL__/__BACKEND_PUBLISHABLE_KEY__ for every target (local included), so there is no
# dead "else use localhost" branch left in the source for this check to trip on — a match here
# means the real local values actually made it into a non-local build.
set -euo pipefail

cd "$(dirname "$0")/.."

if [ ! -d dist ]; then
  echo "dist/ does not exist. Build first." >&2
  exit 1
fi

# dist/ is always scanned. .amplify/static (the packaged copy that gets uploaded) is scanned too
# when it exists, so a rebuilt or replaced bundle cannot slip a local value through.
DIRS=(dist)
if [ -d .amplify/static ]; then
  DIRS+=(.amplify/static)
fi

FOUND=0
for dir in "${DIRS[@]}"; do
  for pattern in 'localhost:3001' 'hpk_v1\.local'; do
    MATCHES=$(grep -rn -E "$pattern" "$dir" --include="*.js" --include="*.html" || true)
    if [ -n "$MATCHES" ]; then
      FOUND=1
      echo "Found '$pattern' in $dir/:" >&2
      echo "$MATCHES" >&2
      echo >&2
    fi
  done
done

if [ "$FOUND" -ne 0 ]; then
  echo "A scanned folder contains a local-only backend value. A deployed build must never ship these." >&2
  exit 1
fi

echo "No local-only backend value found in: ${DIRS[*]}."

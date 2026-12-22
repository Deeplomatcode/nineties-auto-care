#!/usr/bin/env bash
# Usage: check-backend-host.sh <static-dir> <backend-host>
# Fails unless at least one <static-dir>/assets/*.js file contains the backend host. Used on the
# packaged site before upload, to prove the bundle points at the deployed backend. Prints only
# the host, never any key.
set -euo pipefail

DIR="${1:?Usage: check-backend-host.sh <static-dir> <backend-host>}"
HOST="${2:-}"

if [ -z "$HOST" ]; then
  echo "The backend host is empty, so the bundle can't be checked. Stopping before upload." >&2
  exit 1
fi
if ! grep -rqF --include="*.js" -- "$HOST" "$DIR/assets" 2>/dev/null; then
  echo "The packaged site in $DIR/assets does not contain the backend host '$HOST'. Stopping before upload." >&2
  exit 1
fi
echo "Packaged site contains the backend host $HOST."

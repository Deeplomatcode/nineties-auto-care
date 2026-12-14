#!/usr/bin/env bash
# Fails if any value from .secrets/ appears in the given file(s). Prints only file names, never a value.
set -euo pipefail
[ "$#" -gt 0 ] || { echo "Usage: check-no-secrets.sh <file>..." >&2; exit 2; }
status=0
for secret in .secrets/*; do
  [ -f "$secret" ] || continue
  value="$(cat "$secret")"
  [ -n "$value" ] || continue
  for f in "$@"; do
    if grep -qF -- "$value" "$f"; then
      echo "A value from $secret appears in $f" >&2
      status=1
    fi
  done
done
unset value
[ "$status" -eq 0 ] && echo "No .secrets/ value found in: $*"
exit "$status"

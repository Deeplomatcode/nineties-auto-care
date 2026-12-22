#!/usr/bin/env bash
# Builds the app for a deployed environment (preview|production): reads that environment's real
# backend URL and publishable key from `aws amplifygen3 backend info`, fails loudly if either is
# missing, builds with them inlined (vite.config.ts), then fails if the output still contains a
# local-only value anywhere (scripts/check-no-localhost.sh) — the exact mistake Checkpoint I
# shipped (a silent fallback baked http://localhost:3001 into a deployed bundle).
#
# Requires AWS_PROFILE and AWS_REGION in the environment already (set by the npm script that
# calls this, or by the caller's own shell) — never assumed or defaulted here, since a
# wrong/missing profile must stop the build, not quietly use some other identity.
set -euo pipefail

ENV_NAME="${1:?Usage: build-for-env.sh <preview|production> [host-file] [env-file]}"
# Optional: a file to write the backend host (never the key) to, so a caller can check the bundle
# without a second backend info call.
HOST_FILE="${2:-}"
# Optional: a file owned by the caller (for example from mktemp) to receive two lines,
# AMPLIFY_BACKEND_URL=... and AMPLIFY_BACKEND_PUBLISHABLE_KEY=..., so the caller can pass them to a
# later command for that one command only. It is written with mode 600, is meant to be read as
# plain text (never sourced) and the key is never printed. Nothing changes when it is absent.
ENV_FILE="${3:-}"

if [ -z "${AWS_PROFILE:-}" ]; then
  echo "AWS_PROFILE is not set. Refusing to guess which AWS identity to build against." >&2
  exit 1
fi
if [ -z "${AWS_REGION:-}" ]; then
  echo "AWS_REGION is not set. Refusing to guess which region to build against." >&2
  exit 1
fi

echo "Reading backend info for environment '$ENV_NAME' (profile: $AWS_PROFILE, region: $AWS_REGION)..."
INFO_JSON=$(aws amplifygen3 backend info -e "$ENV_NAME" --output json)

AMPLIFY_BACKEND_URL=$(node -e '
  const data = JSON.parse(require("fs").readFileSync(0, "utf8"));
  if (!data.BackendUrl) process.exit(1);
  process.stdout.write(data.BackendUrl);
' <<< "$INFO_JSON")
AMPLIFY_BACKEND_PUBLISHABLE_KEY=$(node -e '
  const data = JSON.parse(require("fs").readFileSync(0, "utf8"));
  if (!data.PublishableKey) process.exit(1);
  process.stdout.write(data.PublishableKey);
' <<< "$INFO_JSON")

if [ -z "$AMPLIFY_BACKEND_URL" ] || [ -z "$AMPLIFY_BACKEND_PUBLISHABLE_KEY" ]; then
  echo "Could not read BackendUrl/PublishableKey for environment '$ENV_NAME' from backend info." >&2
  echo "backend info output was:" >&2
  echo "$INFO_JSON" >&2
  exit 1
fi

if [ -n "$HOST_FILE" ]; then
  node -e 'process.stdout.write(new URL(process.argv[1]).host)' "$AMPLIFY_BACKEND_URL" > "$HOST_FILE"
fi

if [ -n "$ENV_FILE" ]; then
  # Refuse values that could break a line-based file (whitespace or control characters).
  case "$AMPLIFY_BACKEND_URL$AMPLIFY_BACKEND_PUBLISHABLE_KEY" in
    *[[:space:][:cntrl:]]*)
      echo "The backend URL or key from backend info contains whitespace. Stopping." >&2
      exit 1
      ;;
  esac
  (
    umask 077
    : > "$ENV_FILE"
    chmod 600 "$ENV_FILE"
    printf 'AMPLIFY_BACKEND_URL=%s\nAMPLIFY_BACKEND_PUBLISHABLE_KEY=%s\n' \
      "$AMPLIFY_BACKEND_URL" "$AMPLIFY_BACKEND_PUBLISHABLE_KEY" > "$ENV_FILE"
  )
fi

export AMPLIFY_BACKEND_URL
export AMPLIFY_BACKEND_PUBLISHABLE_KEY
export AMPLIFY_TARGET_ENV="$ENV_NAME"

echo "Building for $ENV_NAME with backend $AMPLIFY_BACKEND_URL..."
npx vite build

echo "Checking dist/ for local-only values..."
npm run check:no-localhost

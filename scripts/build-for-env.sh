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

ENV_NAME="${1:?Usage: build-for-env.sh <preview|production>}"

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

export AMPLIFY_BACKEND_URL
export AMPLIFY_BACKEND_PUBLISHABLE_KEY
export AMPLIFY_TARGET_ENV="$ENV_NAME"

echo "Building for $ENV_NAME with backend $AMPLIFY_BACKEND_URL..."
npx vite build

echo "Checking dist/ for local-only values..."
npm run check:no-localhost

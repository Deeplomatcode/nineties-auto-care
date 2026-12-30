#!/usr/bin/env bash
# Builds and deploys the app (site, /api server, migrations) to one environment. The only
# supported way to deploy it:
#   npm run deploy:preview
#   CONFIRM_PRODUCTION=yes npm run deploy:production
# Production is refused unless CONFIRM_PRODUCTION is exactly "yes". That variable is a second lock,
# set by hand for one command. It does not replace the explicit go-ahead in chat. Preview ignores it.
# Steps, in order, stopping at the first failure:
#   0. environment and production-confirmation check, then the account check (nothing is built or
#      uploaded if either fails)
#   1. site build with the environment's real backend values, then the no-localhost check
#   2. /api server bundle, built as a deployed target (never the local defaults)
#   3. adapter build, which writes .amplify (site + server + routes), then checks on the package:
#      no local-only value, the environment's backend host is present, and the assets match dist
#   4. upload of .amplify; the deploy also applies migrations/ and sends backend.auth
set -euo pipefail
ENV_NAME="${1:?Usage: deploy-env.sh <preview|production>}"
if [ "$ENV_NAME" != "preview" ] && [ "$ENV_NAME" != "production" ]; then
  echo "Unknown environment '$ENV_NAME'. Use preview or production." >&2
  exit 1
fi
if [ "$ENV_NAME" = "production" ] && [ "${CONFIRM_PRODUCTION:-}" != "yes" ]; then
  echo "Production deploy refused. Run it only after your explicit go-ahead, with CONFIRM_PRODUCTION=yes set for that one command." >&2
  exit 1
fi
: "${AWS_PROFILE:?AWS_PROFILE is not set. Refusing to guess which AWS identity to deploy with.}"
: "${AWS_REGION:?AWS_REGION is not set. Refusing to guess which region to deploy to.}"
cd "$(dirname "$0")/.."

ACCOUNT="$(aws sts get-caller-identity --query Account --output text)"
EXPECTED="$(tr -d '[:space:]' < .secrets/aws-account-id)"
if [ "$ACCOUNT" != "$EXPECTED" ]; then
  echo "AWS account doesn't match .secrets/aws-account-id. Stopping before any change." >&2
  exit 1
fi
unset ACCOUNT EXPECTED
echo "AWS account matches."

# Remove the generated package first: a stale one from an earlier build would fail the no-localhost check.
if [ -f package.json ] && [ -f amplify.jsonc ]; then
  rm -rf -- .amplify
fi

HOST_FILE="$(mktemp)"
ENV_FILE="$(mktemp)"
trap 'rm -f "$HOST_FILE" "$ENV_FILE"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
scripts/build-for-env.sh "$ENV_NAME" "$HOST_FILE" "$ENV_FILE"
env -u AMPLIFY_TARGET_ENV -u API_LOCAL_DEFAULTS npm run build:api
# The adapter re-runs "npm run build" with no target unless told otherwise, which would overwrite dist
# with local values. So it gets this environment's target and backend values, for that one command
# only. They are read from the private temp file into plain (not exported) shell variables, and
# cleared straight after. The old npm_lifecycle_event/npm_package_json prefix is removed: it had no
# effect through npx.
BACKEND_URL="$(sed -n 's/^AMPLIFY_BACKEND_URL=//p' "$ENV_FILE")"
BACKEND_KEY="$(sed -n 's/^AMPLIFY_BACKEND_PUBLISHABLE_KEY=//p' "$ENV_FILE")"
if [ -z "$BACKEND_URL" ] || [ -z "$BACKEND_KEY" ]; then
  echo "The $ENV_NAME backend values were not saved by the build step. Stopping before upload." >&2
  exit 1
fi
AMPLIFY_TARGET_ENV="$ENV_NAME" AMPLIFY_BACKEND_URL="$BACKEND_URL" AMPLIFY_BACKEND_PUBLISHABLE_KEY="$BACKEND_KEY" npx --no-install @aws-amplifygen3/adapter-nodejs build --entrypoint server/dist/index.mjs --route /api --static-dir dist
unset BACKEND_URL BACKEND_KEY

scripts/check-no-localhost.sh
scripts/check-backend-host.sh .amplify/static "$(cat "$HOST_FILE")"
for f in dist/assets/*; do
  if ! cmp -s "$f" ".amplify/static/assets/$(basename "$f")"; then
    echo "The packaged site differs from dist ($(basename "$f")). Stopping before upload." >&2
    exit 1
  fi
done
aws amplifygen3 deploy --prebuilt .amplify -e "$ENV_NAME"

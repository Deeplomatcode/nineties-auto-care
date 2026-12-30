#!/usr/bin/env bash
# Builds and deploys the nightly Reminder_Job Lambda stack for one environment. The only supported
# way to deploy it: the bundle is always rebuilt first, so a stale bundle cannot ship.
#   npm run deploy:job:preview
#   CONFIRM_PRODUCTION=yes npm run deploy:job:production
# Production is refused unless CONFIRM_PRODUCTION is exactly "yes" (a second lock, not a replacement
# for the explicit go-ahead in chat). Preview ignores it.
# Steps: environment check -> account check -> backend info -> build:job -> secrets check -> sam validate --lint -> sam deploy.
set -euo pipefail
ENV_NAME="${1:?Usage: deploy-job.sh <preview|production>}"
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

INFO_JSON="$(aws amplifygen3 backend info -e "$ENV_NAME" --output json)"
read_field() {
  node -e '
    const data = JSON.parse(require("fs").readFileSync(0, "utf8"));
    const v = data[process.argv[1]];
    if (!v) { console.error(`backend info has no ${process.argv[1]}`); process.exit(1) }
    process.stdout.write(v);
  ' "$1" <<< "$INFO_JSON"
}
BACKEND_URL="$(read_field BackendUrl)"
BRANCH_ARN="$(read_field BranchArn)"

npm run build:job
scripts/check-no-secrets.sh functions/daily-reminder-job/dist/index.mjs

cd functions
sam validate --lint --template-file template.yaml
sam deploy \
  --template-file template.yaml \
  --stack-name "nineties-auto-care-functions-$ENV_NAME" \
  --resolve-s3 \
  --capabilities CAPABILITY_IAM \
  --no-confirm-changeset \
  --no-fail-on-empty-changeset \
  --profile "$AWS_PROFILE" \
  --region "$AWS_REGION" \
  --parameter-overrides "BackendUrl=$BACKEND_URL" "BranchArn=$BRANCH_ARN" "ResetTargetEnv=$ENV_NAME"

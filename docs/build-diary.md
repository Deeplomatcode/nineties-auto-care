# Build Diary — Nineties Auto Care (AWS Amplify Your Ideas)

## 8 Dec 2026 — Stage 1: tools ready

- Updated AWS CLI 2.31.37 → 2.43.4 (new `amplifygen3` commands now available).

- Node v26.6.0 and npm 11.18.0 already met requirements.

- Installed the Amplify skill with `aws agent-toolkit add-skill --skill-name aws-amplify` (installed to Kiro, Claude Code and others).

- Restarted Kiro; the agent loaded `aws-amplify` and confirmed it supports Amplify Gen 3 (hosting, Postgres, auth, row-level security).

- Fixed the project folder: it had been created as one folder named "Projects:nineties-auto-care"; moved to ~/Projects/nineties-auto-care.

- Lesson: a "/" typed in a Finder folder name becomes ":" in Terminal.

## 8 Dec 2026 — Stages 2–3

- Stage 2: separate AWS account for the competition inside my AWS Organization; IAM Identity Center user, Admins group and AdministratorAccess permission set; CLI profile via SSO (no long-lived access keys); default region eu-west-1. Budget alert pending (new account not yet in billing data).

- Stage 3: public GitHub repo created by the Kiro agent (Apache-2.0, Node .gitignore); build evidence screenshots kept local-only until reviewed.

Evidence (local, docs/build-evidence/): 01-amplify-skill-installed, 02-kiro-confirms-amplify-skill, 03-kiro-creates-repo.

## 10 Dec 2026 — Stage 5

- $10/month budget alert created inside the competition account (management-account route was blocked by a billing-view access error).

- Uptime check: GitHub Actions every 15 min (curl only, no third-party actions, read-only permissions), URL held in a repo variable so production is a one-line change later. First run passed.

## Data foundation (Spec 1) — Lambda full-access finding

**Question:** can an external AWS Lambda function write to the Amplify Gen 3 backend with full access, for the later reminder engine?

**Answer: yes.** A Lambda signs its Data API calls with its own AWS credentials. The backend treats that caller as `service_role`, which bypasses row-level security (RLS).

What it needs:

- The Lambda's execution role must allow the IAM action `amplifygen3:Connect` on the specific backend branch ARN: `arn:aws:amplifygen3:<region>:<account-id>:app/<app>/environment/<env>/branch/<branch>`.
- Get the backend details for that ARN with `aws amplifygen3 backend info --env <env> --output json`.
- Create the client with `awsCredentialsProvider` (for example `fromNodeProviderChain()` from `@aws-sdk/credential-providers`) and **no publishable key**: `createClient(url, { awsCredentialsProvider })`.

This is the same pattern as `serviceClient()` in `tests/helpers.ts`. This spec's test suite used it throughout its checkpoints, including against the real deployed preview backend. There it signed as `service_role`, and its writes appeared in `audit_log` with actor `system`.

Source: the AWS Amplify Gen 3 user guide pages [Connect an AWS Lambda function](https://docs.aws.amazon.com/amplify/latest/userguide/backend-lambda.html) and [Run a function on a schedule](https://docs.aws.amazon.com/amplify/latest/userguide/backend-lambda-schedule.html). The installed `aws-amplify` skill's own references have no page on this topic, so these two pages are the basis for the IAM details.

**Verified in this spec (without a Lambda):** the `awsCredentialsProvider`-with-no-key client pattern signs as `service_role` and bypasses RLS against a real deployed Amplify Gen 3 backend. The test suite's service client proved this repeatedly in Checkpoints E to G. Two manual probe scripts in Checkpoint G also inserted and deleted rows as `service_role` directly against the preview backend, and the writes were confirmed in `audit_log`. That is strong evidence the client-side mechanism works.

**Not verified (no actual Lambda was run in this spec):**

1. Whether `amplifygen3:Connect` behaves identically on `preview`'s `source-upload` branch and on a named git branch. This is an open note in the design.
2. The exact FORBIDDEN/403 error shape when the permission is missing, beyond what the docs state.
3. Whether the app's own deployed session-policy scoping is relevant to an external Lambda's separate execution role.
4. SAM-specific behaviour beyond the basic ScheduleV2 example in the docs. No SAM template was created in this spec.

These must be checked with a real Lambda when the reminder engine is built.

## Follow-ups for a later pass

- **Unindexed foreign keys.** `aws amplifygen3 db lint --env preview` reported 8 warning-level findings, all `unindexed_foreign_keys`, on these foreign keys: `customer_replies_reminder_fk`, `odometer_readings_vehicle_fk`, `reminders_service_record_fk`, `reminders_vehicle_fk`, `service_costs_service_record_fk`, `service_records_vehicle_fk`, `vehicle_passports_vehicle_fk`, `vehicles_customer_fk`. These are warnings, not errors. Requirement 4.8 only requires no error-level findings, and preview has none. They were left unaddressed in Spec 1 on purpose, because this is a performance optimisation and not a correctness issue. A later spec or maintenance pass should add covering indexes on these foreign key columns if query performance on joins through them becomes a concern.

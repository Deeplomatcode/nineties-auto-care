---
inclusion: always
---

# Nineties Auto Care — project rules for the Kiro agent

## What this is
A mobile-first web app that helps a Lagos workshop bring customers back for servicing on time, built for the AWS "Amplify Your Ideas" competition (category: Commercial Potential). Full product spec: `docs/product-spec.md`. Read it before planning any feature.

## AWS and deployment rules (always)
- Use the **aws-amplify skill** and the `aws amplifygen3` CLI for all Amplify work.
- Every AWS command uses profile **`nineties-comp`** (`AWS_PROFILE=nineties-comp`) and Region **`eu-west-1`**. If the SSO session has expired, stop and ask the user to run `aws sso login --profile nineties-comp`.
- Amplify **Basic (free) plan only**. Never select or suggest a paid Amplify plan.
- Deploy to the **preview** environment only. **Never deploy to production** without the user's explicit "yes" in chat.
- **Do not add any AWS service** beyond Amplify, the Amplify Bedrock integration, one Lambda function and one EventBridge Scheduler schedule without asking first.
- Keep Amplify build/compute minutes low: build locally and deploy prebuilt where possible.
- No long-lived AWS access keys anywhere. No secrets in code or in `amplify.jsonc`; use `aws amplifygen3 var set` for configuration.

## Data and privacy rules (always)
- **No real customer data, ever.** All demo data is fictional and clearly invented (fictional names, `+234 800 000 0xxx`-style numbers, fictional plates).
- Every business table has `workshop_id` and **row-level security (RLS)**. A table without policies must return nothing. Add tests proving one workshop cannot read or change another workshop's rows.
- Roles: `owner`, `manager`, `service_adviser`, `mechanic` — enforce in RLS, not only in the UI.
- Only send the **reply text** to the AI model — never names or phone numbers. Use an in-Region or EU geo inference profile, never a global profile.
- Consent and opt-out must be respected everywhere reminders are created or shown.
- The public QR passport page must never show customer name, phone number or costs.

## Git rules (always)
- Never commit: `.amplify/`, `.secrets/`, `amplify.local.json`, `.env*`, `docs/build-evidence/`, `.DS_Store`.
- Small, clear commits with descriptive messages. Push only after tests pass.

## Product and code style
- All UI work must follow docs/design-system.md.
- Mobile-first, simple screens a non-technical mechanic can use; large tap targets; clear Nigerian English labels.
- Accessible: proper labels, contrast, keyboard focus.
- Friendly, specific error messages ("We couldn't import row 12: the phone number is missing") — never raw stack traces.
- Write tests for business rules (reminder dates, mileage estimates, duplicate detection, RLS).
- Verify any factual claim before it goes into the README, UI text or docs; if unsure, ask.

## Working style
- Plan first: for each feature, produce requirements → design → tasks and wait for the user's approval before writing code.
- Ask before anything destructive (deleting data, branches, apps, environments).
- When finished with a task, summarise what changed and what to check.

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

## Records and import (Spec 2)

### The `country_code` migration

Phone normalisation needs to know which country's dialling convention to apply, and Spec 1 had
nowhere to store that per workshop. A new migration (never an edit to an applied one) added
`workshops.country_code text not null default 'NG'`, with a check constraint on shape only (two
upper-case letters), not against a real country list — the app owns that list, in code, and can
extend it without another migration. The existing owner/manager-only UPDATE grant on `workshops`
was widened to include the new column; nothing else about that grant changed.

### The CORS / trusted-origins lesson

`amplify.jsonc`'s `trustedOrigins` entry is for the **local dev server only**. A deployed preview
origin is trusted automatically by the backend once it exists — but that automatic trust is only
exercised the first time a real browser signs in against the deployed preview URL, not by `curl`
or by the Node test suite (which both talk to the backend directly, with no browser-enforced CORS
preflight in the way). The lesson: a CORS/origin fix that passes every automated test can still be
unverified in the one case that actually matters — a real browser hitting the real deployed
origin — until that specific manual check is done. Checkpoint I's tasks require exactly that
check, on the real preview URL, before the checkpoint can close.

### The phone `00` international-dialling rule

A naive normaliser treats a locally-formatted number (e.g. a Nigerian `080...`) and an
internationally-dialled one (`0044...` or `+44...`) as the same shape with a different prefix to
strip. They are not: `00` is the ITU's own standard prefix for dialling abroad (used from Nigeria,
the UK, and most of the world outside North America), so a number starting `0044` must be read as
a UK number, not as a 10-digit Nigerian number that happens to start with two zeros. The fix
applies one rule identically across every reading of a number (trunk-prefix, calling-code-present,
bare national number, and the international `+`/`00` form): the national number left over, after
removing whichever prefix applies, must start with a non-zero digit and fit that country's
expected length. No supported country's own national numbers start with `0`, so a string that
starts with `0` under every reading (e.g. `000000000`) is rejected outright, rather than guessed
at as a plausible domestic number for some country in the table.

### The atomic `record_service` function

Recording a completed service originally took three separate Data API calls from the client — an
insert into `service_records`, then `service_costs`, then `odometer_readings` — with no
transaction linking them. A failure partway through (the cost insert, say) left an orphaned
`service_records` row with no cost and no mileage reading, silently wrong. The fix replaced all
three calls with one Postgres function, `record_service(...)`, called once via RPC, wrapping every
write (plus moving the vehicle's own `current_mileage` forward, never backward, only when a higher
reading came in) in a single transaction. The function runs `SECURITY INVOKER`, not `DEFINER`: its
caller is always an existing workshop member attempting a write RLS already allows for three
separate calls, so running as the caller means every existing policy — mechanic rejected, outside
workshop rejected — still applies exactly as before. The function's only job is atomicity, not
granting anything new.

### D23's defaults, applied

Decision D23 (recorded in `docs/product-spec.md` §10) sets the three-tier fallback for a vehicle's
estimated daily mileage, with a last-resort default by `vehicle_use` (12/30/30/90 km/day for
private/ride-hailing/commercial/fleet). This spec does not compute or write `km_per_day` itself —
that is Spec 3's reminder engine — but it does rely on the same `vehicle_use` labels and values
throughout (the vehicle form, the CSV import's "assumed private" default for a blank column), and
keeps the constants in one file (`src/lib/kmPerDay.ts`) so Spec 3 reads the same source of truth
this spec's UI already displays.

### Demo sign-in: the design and its documented trade-off

A one-click "Try the live demo" button needs a password the browser can use with no sign-up step
— which means that password has to be public, by construction, since it ships inside a static
site's own JavaScript bundle. Two things followed from accepting that trade-off rather than
hiding from it:

1. **Where the password actually lives.** `aws amplifygen3 var set` does nothing useful here,
   because this app deploys with `--prebuilt dist` specifically so Amplify's own build service
   never runs — and a `var set` value is only inlined into a bundle *by that build step*. The
   password instead lives in a git-ignored local file (`.secrets/demo-password`) that the local
   Vite build reads and inlines itself, the same end state Amplify's build service would have
   produced, just assembled on the developer's own machine before `deploy` ever runs.
2. **What a public password actually exposes.** Checked against the Amplify auth reference: none
   of `changePassword`, `changeEmail`, or account deletion has a `backend.auth` setting to turn it
   off for one account. The only backend-level control available is normal consent-based access
   (any signed-in caller can reach these), which the demo account trivially satisfies. The app's
   UI hides every entry point to all three for a demo session — but a direct call to the backend's
   own endpoints, using the same password the bundle ships, still reaches them. This is recorded
   as a known, accepted gap, not a bug: the real mitigation is a **nightly reset** (rotate the
   password, delete anything the demo account created beyond its own workshop, reseed from a
   clean slate), which depends on a scheduled job (Lambda + EventBridge Scheduler) that Spec 3
   builds, not this one.

**Manual password-restore command**, until that nightly job exists — generates a fresh password,
sets it on the deployed demo account, and writes it to the file the next local build reads:

```bash
NEW_PW="$(openssl rand -base64 18)"; printf %s "$NEW_PW" | AWS_PROFILE=nineties-comp aws amplifygen3 backend user edit --env preview --email demo@example.com --password && printf %s "$NEW_PW" > .secrets/demo-password
```

Rebuild and redeploy afterward for the new password to take effect. This is a manual, occasional
operator action, not run automatically by anything in this spec.

### Checkpoint I's browser-only bug: the built app never got a deployed backend URL

Every smoke test after the preview deploy passed — `record_service`'s atomicity and the demo
isolation/containment properties, run against the real deployed preview backend. The deployed
*app* was still broken: "Try the live demo" hung on "Starting the demo…" forever, because the
deployed build's own JavaScript pointed at `http://localhost:3001`, which is unreachable from a
visitor's browser.

The cause: `src/backend.ts` read `import.meta.env.VITE_BACKEND_URL`, falling back to
`http://localhost:3001` when that variable was absent — and nothing in the build process had
ever set it for anything other than local dev. `--prebuilt` deploys skip Amplify's own build
service entirely (the whole point of a prebuilt deploy), and a browser-bound variable is only
ever inlined *by that build step* (`core-var.md`): so a `var set` value, even a non-secret one,
can never reach a `--prebuilt` deployment's bundle no matter what is set on the deployed
environment. The fallback meant the build never failed — it just silently shipped the wrong URL.

**Why the automated suite didn't catch it:** the test suite's own `serviceClient()`/`anonClient()`
(`tests/helpers.ts`) read `AMPLIFY_BACKEND_URL` directly from the shell's environment variables —
they never load or execute `dist/`'s actual built JavaScript. A passing smoke test proves the
*backend* answers correctly; it says nothing about whether the *built bundle* ever learns that
URL. Only a real browser, loading the real deployed URL, exercises the path that matters: this is
exactly why the real-browser sign-in check is a required, non-skippable gate before Checkpoint I
can close, not a nice-to-have — and it is the only reason this bug was found at all.

**The fix:** the backend URL and publishable key are now build-time constants
(`__BACKEND_URL__`/`__BACKEND_PUBLISHABLE_KEY__`, `vite.config.ts`), defined identically for
every build target, local included — the same pattern the demo password already used, and for
the same underlying reason (a `--prebuilt` deploy needs the value baked in locally, since no
server-side build step exists to inline it). There is no runtime fallback left in `src/backend.ts`
at all: a non-local build with no real `AMPLIFY_BACKEND_URL`/`AMPLIFY_BACKEND_PUBLISHABLE_KEY` in
the shell now fails the build outright (`vite.config.ts`'s `backendTarget()`), and
`scripts/check-no-localhost.sh` fails the build again, independently, if the local stack's own
URL or publishable key ever ends up in `dist/` regardless of how it got there. `deploy:preview`
and `deploy:production` (`package.json`) are now the only supported way to build and deploy:
each fetches its environment's real values from `aws amplifygen3 backend info -e <env>` first.

**Also fixed:** sign-in (the demo button and the normal sign-in form both go through the same
`signInWithEmail`) had no timeout at all — an unreachable backend meant an indefinite spinner
with no feedback. A 15-second timeout now surfaces a plain "We couldn't reach the server. Check
your connection and try again." message instead.

### Checkpoint I closed: real-browser check on preview

Signed in from Chrome at the deployed preview URL's own `#/sign-in`: the owner account works,
the header shows "Nineties Auto Care", and the menu, customers and vehicle details all load from
the live backend. Demo sign-in completed in 2.7s against the real backend. The due-status story
renders correctly ("Due now by mileage", "Overdue by 25 days"). Settings are contained for the
demo session. A wrong-password attempt showed the distinct "That email or password is not
correct" message, not a network error — confirming the fix in this checkpoint's own bug (the
deployed build previously pointed at an unreachable local URL) actually resolved it for a real
visitor, not only for the Node smoke tests. No console errors.

**Logged for later, not fixed now** (none of these block Checkpoint I):

- The customer page's vehicle row ("Mazda CX-5 · DEM107DD · Private") wraps into a narrow column
  next to the Edit/Record service buttons on a desktop viewport. A layout fix for a later UI
  review pass.
- The due-date format is inconsistent: "14 Sept 2026" uses four letters while other months use
  three ("13 Dec"). Use a consistent 3-letter month abbreviation everywhere a date is displayed.
- Spec 1's own seed workshop ("Nineties Auto Care") uses real car brand names (Mazda, Toyota),
  predating this spec's no-brand-names rule. Staff accounts are not public, so a judge cannot
  reach this workshop's data — but it must never appear in a screenshot or the product video,
  which uses the Demo Workshop only. Preview is reset before production deploys regardless;
  clean up this seed data as part of that reset, not before.

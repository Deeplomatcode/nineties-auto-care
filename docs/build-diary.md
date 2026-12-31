# Build Diary — Nineties Auto Care (AWS Amplify Your Ideas)

## 8 Dec 2026 — Stage 1: tools ready

- Updated AWS CLI 2.31.37 → 2.43.4 (new `amplifygen3` commands now available).

- Node v26.6.0 and npm 11.18.0 already met requirements.

- Installed the Amplify skill with `aws agent-toolkit add-skill --skill-name aws-amplify` (installed to Kiro and others).

- Restarted Kiro; the agent loaded `aws-amplify` and confirmed it supports Amplify Gen 3 (hosting, Postgres, auth, row-level security).

- Fixed the project folder: it had been created as one folder named "Projects:nineties-auto-care"; moved to ~/Projects/nineties-auto-care.

- Lesson: a "/" typed in a Finder folder name becomes ":" in Terminal.

## 8 Dec 2026 — Stages 2–3

- Stage 2: separate AWS account for the competition inside my AWS Organization; IAM Identity Center user, Admins group and AdministratorAccess permission set; CLI profile via SSO (no long-lived access keys); default region eu-west-1. Budget alert pending (new account not yet in billing data).

- Stage 3: public GitHub repo created by the Kiro agent (Apache-2.0, Node .gitignore); build evidence screenshots kept local-only until reviewed.

Evidence (local, docs/build-evidence/): 01-amplify-skill-installed, 02-kiro-confirms-amplify-skill, 03-kiro-creates-repo.

## 10 Dec 2026 — Stage 5

- A monthly budget alert created inside the competition account (management-account route was blocked by a billing-view access error).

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

**Password rotation** (generating a new demo password) is now documented under "Rotating the
password (deliberate only)" in the Reminder engine (Spec 3) section. To put back the current
password, use "Restoring the demo password by hand" there instead.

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
(`package.json`) is now the only supported way to build and deploy to preview, and
`deploy:production` is prepared but not yet run. Both go through `scripts/deploy-env.sh`, which
fetches the environment's real values from `aws amplifygen3 backend info -e <env>` first.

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

- The customer page's vehicle row ("Orbit Crossover Two · DEM107DD · Private") wraps into a narrow column
  next to the Edit/Record service buttons on a desktop viewport. A layout fix for a later UI
  review pass.
- The due-date format is inconsistent: "14 Sept 2026" uses four letters while other months use
  three ("13 Dec"). Use a consistent 3-letter month abbreviation everywhere a date is displayed.
- Spec 1's own seed workshop ("Nineties Auto Care") uses real car brand names,
  predating this spec's no-brand-names rule. Staff accounts are not public, so a judge cannot
  reach this workshop's data — but it must never appear in a screenshot or the product video,
  which uses the Demo Workshop only. Preview is reset before production deploys regardless;
  clean up this seed data as part of that reset, not before.

## Reminder engine (Spec 3)

### The demo reset is one database function, not SQL sent over the Data API
The first design had the nightly job run `seed-demo-workshop.sql` itself. That cannot work: the
Data API only accepts table calls (`/rest/<table>`) and database-function calls
(`POST /rest/rpc/<fn>`). It has no way to run an arbitrary SQL script, and replaying the file's
18+ statements as separate table calls would give no transaction around them, so a failure
halfway would leave the demo half-deleted.

The fix is one Postgres function, `public.reset_demo_workshop()`, in
`migrations/20261214011528_reset_demo_workshop_function.sql`. It deletes every row in the Demo
Workshop, removes any other workshop the Demo_User owns, and reseeds the documented fictional
data, all in one transaction. It is `SECURITY DEFINER` with an empty `search_path`, and no role
has `EXECUTE` on it except its owner and `service_role` (which bypasses grants). Tests prove a
real owner, `anon` and the signed-in Demo_User all get `42501`. `seed-demo-workshop.sql` is now a
single `select public.reset_demo_workshop();`, so the file and the nightly job share one source of
truth.

**Delete-order fix (14 Dec).** Running the job by hand found two bugs in the first version, fixed
in `migrations/20261214160914_reset_demo_workshop_fk_order.sql`:
- It deleted `reminders` and `customer_replies` after `service_records`. Both are plain foreign
  keys with no cascade, so once the job had created any demo reminder, every later reset failed
  (SQLSTATE 23503) and rolled back. Deletes now go children before parents across every foreign
  key into these tables, checked against the catalog.
- Its loop over other Demo_User workshops deleted `workshop_members` while the workshop still
  existed, which `private.check_last_owner()` refuses for a sole owner (P0001). Members now go
  with their workshop through `ON DELETE CASCADE`.

Tests now cover a reset with existing reminders and replies, and a reset when the Demo_User owns
a second workshop. The original tests missed both because the Demo Workshop had no reminders when
they were written.

**What a failed reset does.** The handler logs one structured error line, still runs the
`error_pct`, km/day and reminder steps, then ends the invocation as failed so it shows in Lambda.
A demo-data failure must not stop real customers' reminders (decided 14 Dec). The same rule
applies to the later steps, with one safeguard: if `error_pct` could not be written for a
vehicle, that vehicle's km/day is not recomputed in the same run, because `error_pct` can never
be corrected once set.

### Deleting `consents` rows is consistent with Spec 1
Spec 1 made `consents` append-only by giving `authenticated` and `anon` no `UPDATE` or `DELETE`
grant. That is a restriction on those two roles, not an absolute rule in the database.
`service_role`, and a `SECURITY DEFINER` function's body, bypass grants entirely. Spec 1's own
test cleanup (`tests/helpers.ts`, `Cleanup`) already deletes `consents` rows through
`service_role` for this reason. `reset_demo_workshop()` deleting the Demo Workshop's consent rows
follows that same established pattern. Every real signed-in user still cannot change or delete a
consent row.

### The demo password: no automatic restore (D29 withdrawn)
The plan was for the nightly job to restore the Demo_User's password, reading it from AWS Systems
Manager Parameter Store (D29). Checked before building: the AWS Service Authorization Reference
page for Amplify Gen 3 (service prefix `amplifygen3`) lists no IAM action for setting a user's
password, so there is no narrowly scoped permission to give the job for `backend user edit`.
Granting it something broader would break the least-privilege rule, so the automatic restore was
dropped and D29 withdrawn. The job never reads or changes the password. Requirement 9.6 now says
the password is restored by hand, using the procedure below.

### Restoring the demo password by hand
Use this when "Try the live demo" stops signing in on preview (for example after someone changed
the demo password with the public credentials). It sets the password back to the value already
in `.secrets/demo-password`. That is the value the deployed site was built with, so no rebuild is
needed. It never generates a new password, and it never prints the value.

1. Confirm the AWS account before changing anything. The account number printed must match
   `.secrets/aws-account-id`:
   ```bash
   cd ~/Projects/nineties-auto-care && aws sts get-caller-identity --profile nineties-comp --query Account --output text
   cat .secrets/aws-account-id
   ```
   If the SSO session has expired, run `aws sso login --profile nineties-comp` first.
2. Set the password from the file. `printf %s` passes the value on standard input without the
   file's trailing newline, so the newline never becomes part of the password, and the value
   never appears in the output:
   ```bash
   cd ~/Projects/nineties-auto-care && printf %s "$(cat .secrets/demo-password)" | AWS_PROFILE=nineties-comp AWS_REGION=eu-west-1 aws amplifygen3 backend user edit --env preview --email demo@example.com --password
   ```
   This is the same `backend user edit --password` call the rotation command below uses, given
   the existing value instead of a new one. **Verified on 14 Dec 2026** against preview: after
   the account check and this command, "Try the live demo" signed in.
3. Check: open the preview site and click "Try the live demo". It should sign in and show the
   demo banner.
4. If the GitHub Actions demo-login health check exists by then, it reads the password from the
   `DEMO_PASSWORD` repository secret. That secret must hold the same value as
   `.secrets/demo-password`. A restore does not change the value, so the secret needs no update.

Production follows the same steps with `--env production`, only after a production environment
exists and only with an explicit go-ahead.

### Rotating the password (deliberate only)
This generates a **new** demo password, sets it on the deployed demo account and writes it to
the file the next local build reads. Use it only as a deliberate decision to change the
password, never to fix a broken demo sign-in (that is "Restoring the demo password by hand",
above). It was first written in the Spec 2 section as the "manual password-restore command",
before Spec 3 separated restoring from rotating.
```bash
NEW_PW="$(openssl rand -base64 18)"; printf %s "$NEW_PW" | AWS_PROFILE=nineties-comp aws amplifygen3 backend user edit --env preview --email demo@example.com --password && printf %s "$NEW_PW" > .secrets/demo-password
```
After rotating:
1. Rebuild and redeploy the site, because the bundle carries the password.
2. Update the `DEMO_PASSWORD` GitHub repository secret to the new value, once the health check
   exists.
3. Update the user's password manager entry.

Confirm the AWS account first, exactly as step 1 of the restore procedure does.

### Backend pause on the Basic plan: what is and is not documented
On the free plan, Amplify pauses a backend once none of its branches has been used for 7 days.
The documentation does not say whether a `service_role` Data API call, like the nightly job's,
counts as "use". The job does real reads and writes against the backend's database every day, so
it should count, but that is an expectation, not a documented fact. No automated AWS-side check
was added: GitHub Actions has no AWS credentials in this project, and adding them would be a
bigger change than the thing being checked. Instead, Checkpoint H has a one-time manual check:
after the job's first scheduled run on preview, run
`aws amplifygen3 app get --app nineties-auto-care --profile nineties-comp --region eu-west-1 --output json`
and confirm the backend's "Last used" time moved to about 02:00 Africa/Lagos that day. If it did
not, revisit this with that evidence.

### Unscoped job run from a second agent session (14 Dec)
At 15:44 UTC on 14 Dec the nightly job's steps ran by hand against the local stack across every
workshop, not only the Demo Workshop. The run came from a second agent session working on Spec 3
at the same time, not from this one. It wrote `error_pct` on 12 local readings, changed km/day on
25 local vehicles and created 12 reminders (8 in the Demo Workshop, 4 in Nineties Auto Care). This
is local test data only and was left as it is, with no local reset. That run also surfaced the
delete-order bug above.

Two guards now stop a repeat. `runNightlyJob` refuses to run across every workshop unless it is
running inside Lambda or the caller passes `allWorkshops: true`. `scripts/run-job-local.mjs`
requires `--workshop <id>` or `--all-workshops` and prints the workshops it will touch before
running. **From now on, only one agent session works on Spec 3.**

## Pit Wall queue (Spec 4a) — 15–16 Dec 2026
### What was built
The Pit Wall is the home screen: a ranked queue of Overdue, Due soon, Contacted, Booked and Lost
rows, a "Send on WhatsApp" sheet, a booking sheet, a two-tap Mark lost, Reopen, and the Workshop
Health strip. Six migrations support it. M1 marks a cycle's reminders returned when a service is
recorded. M2 enforces the send and booking rules in the database. M3 adds demo history. M4 audits
reminder changes. M5 narrows the booking rule to the moment of booking. M6 adds recent demo mileage
readings.
### An audit gap found and closed (M4)
Changes to reminders did not reach `audit_log`: the audit trigger covered 8 tables and `reminders`
was not one of them. One trigger now sends reminder writes to the existing audit function, which is
unchanged, so every send, booking, Mark lost and Reopen leaves a row of identifiers only. The test
that counts audited tables now expects 9.
### Consent checked per channel, WhatsApp-only as a separate rule
The send rule checks consent for the reminder's own channel, so a "given" on SMS does not allow a
WhatsApp send. That reminders can only be sent on WhatsApp in this build is a separate rule, so
relaxing it later touches one place.
### The "Sept" fix
The browser's date library wrote September as "Sept", so the history screen read "1 Sept 2026".
One shared date formatter with fixed English month and weekday names now writes "Sep" on every
screen, whatever the runtime's date data says.
### Why lost-to-follow-up is computed, not stored
A cycle is "No response" when its 0-day message went out more than 7 days ago with no reply, no
booking and no return. That is worked out when the queue loads and never written, so a booking (or,
later, a captured reply) moves the row out of Lost with no clean-up job. Only an explicit Mark lost
writes `not_returned`, and Reopen undoes it. This replaces the old "no visit 30 days after due"
rule in the product spec.
### A bug found in the manual browser check: consent was saved on the wrong channel
Recording "consent withdrawn" on the customer page did not stop WhatsApp. The page saved the
decision on one channel, `app`, but the send rule, the Pit Wall and the nightly job all read the
`whatsapp` channel, so a customer who had withdrawn could still be sent a reminder.
The fix: recording a decision now writes one row per channel (WhatsApp, SMS, email) in a single
insert, with the same purpose, status and source. The customer page still shows one status per
purpose, latest decision winning. The CSV import had the same fault, because an imported row with
consent given was also saved on `app` only, and it got the same fix.
Tests cover it. Withdrawing makes the WhatsApp consent read as not given. The database then refuses
the send with `channel_consent_required`. Recording "given" again allows it. A separate test shows
that an imported row with consent given reads as given for WhatsApp.
### Known gap: old `app` consent rows
Consent saved before the fix has an `app` row and no WhatsApp row. Sending to such a customer stays
blocked, which is correct. But the nightly job queues a reminder when any channel is given (decided
14 Dec), so for those customers it can still queue one that cannot be sent. Logged, not fixed: no
real customers exist yet, and the demo data is reset after the fix.
### Where it stands
907 tests pass as of 22 Dec 2026. Spec 4b (reply capture and AI sorting) is on the preview environment.
20 Dec 2026: AWS notice — Lambda ends Node.js 22 support in 2027. Only the nightly job uses it; its handler is already async. Upgrade to Node.js 24 is planned as a go-live gate before real client use, not before submission.
## Reply capture and AI sorting (Spec 4b) — 19–22 Dec 2026
### Preview deploy
Six migrations, the /api server and the site went to preview only. Checks done by hand: a request with no token is refused (401), the demo shows 7 sample replies, and "AI agreed with staff" shows 67%. Cross-workshop access (404) and skipping voided readings are covered by local tests.
### A local-only bundle, caught and fixed
The server adapter re-ran the project's default build while packaging, so the first preview deploy shipped a site that pointed at the local backend. The deploy script now checks the packaged site before upload: no local-only value, the preview backend host present, and the files match the preview build. It passes the preview values to the adapter's build. The next deploy passed all three checks.
### Parser fix
The first live AI sort returned "unavailable". The server did not log why. The likely cause was the model wrapping its answer in a code fence or extra text. The parser now accepts a fenced or wrapped answer, with every other check unchanged, and each failure logs a stage. After this fix, a live sort on 21 Dec returned "sorted".
### Accuracy runs (40 fictional replies, Nova Lite, Prompt_Version v1)
With no pause between calls the set scored 55% (22/40), with 16 unreadable answers. The reasons were not recorded then. With 0.5 s between calls it scored 72.5% (29/40): 8 calls were throttled by the service's rate limit. With 3 s between calls it scored 90% (36/40) with no unreadable answers, on 22 Dec. The Micro comparison was not run, by owner decision.
### Accepted limit: accuracy after a void
A reading's error_pct is written once and never changes. If an earlier reading is voided later, the error_pct of the next reading, which was measured against it, stays in the Mileage estimate accuracy figure. Only the voided reading's own error_pct is left out. Removing it would need a new link between the two readings.
## Local reset checklist
After every local reset: reload seed.sql and seed-demo-workshop.sql, and recreate demo@ and owner-local@ from .secrets/.

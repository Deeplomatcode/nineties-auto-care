# Implementation Plan

## Overview

This plan builds Spec 2 in nine checkpoints, locally first, deploying to `preview` only in the final checkpoint and only after the user says to proceed. Checkpoint A applies the two approved migrations before any app code is written. Parent tasks are the coding work; subtasks marked `[ ]*` are the property and example tests for that unit of work — the `[ ]*` marker flags a test task for property-based-testing tooling, it does not make the task optional. Every `[ ]*` task is required.

## Tasks

## Checkpoint A — Approved migrations only

- [x] 1. Migration: `workshops.country_code`
  - `aws amplifygen3 local migration create --description "workshops country code"`.
  - Add `country_code text not null default 'NG' check (country_code ~ '^[A-Z]{2}$')` to `workshops`.
  - Widen the existing owner/manager-only `workshops` UPDATE column grant (Spec 1 migration 0001) to include `country_code`. No other grant, policy or trigger change.
  - `aws amplifygen3 local migration apply`, then `aws amplifygen3 local reset --yes` to confirm it reapplies cleanly alongside all 8 Spec 1 migrations, then `aws amplifygen3 local migration list` to confirm nothing pending.
  - _Requirements: 1.7, 1.8_

- [ ]* 1.1 Write example tests for the migration
  - Catalog checks: `country_code` exists, `not null default 'NG'`, the check constraint shape; the UPDATE grant includes `country_code` and still excludes `id`/`workshop_id`/`created_at`.
  - Fixed scenario: both Spec 1 seed workshops read back `country_code = 'NG'` with no backfill step.
  - _Requirements: 1.7, 1.8_

**Checkpoint A**: Run the full existing Spec 1 test suite (`npm test`) plus this migration's new tests, confirm everything still passes, before any app code is written.

## Checkpoint B — App shell, deployment plumbing, design tokens

- [x] 2. Scaffold the React + Vite app
  - `npm create vite@latest` (or equivalent) inside the project root, React + TypeScript template, into a subdirectory that does not collide with `tests/`, `migrations/`, `seed.sql` or `public/`. Remove the old static placeholder `public/index.html` (the Spec "deploy a first version" deliverable) — approved for removal, since this app's own `dist/` output supersedes it.
  - Wire `docs/design-system.md` §4's CSS custom properties, fonts (Barlow Condensed, Archivo, JetBrains Mono, self-hosted) and the reduced-motion media query into the app's global stylesheet, verbatim.
  - Add `backend.auth.appName: "Nineties Auto Care"` to `amplify.jsonc`.
  - Update `amplify.jsonc`'s `deploy` block so `output_directory` points at the Vite build's actual output folder (`dist`, unless the scaffold step names it differently); `deploy.install`/`deploy.build` stay as no-ops (`"true"`), since every deploy in this spec uses `--prebuilt dist` and Amplify's build service never runs.
  - Confirm `npm run build` produces `dist/` locally with no errors.
  - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5_

- [x] 3. Day/night theme toggle and shared layout shell
  - Build the 56px header (workshop name, date, Daylight/Night toggle, settings) per `docs/design-system.md` §5, with the toggle switching `[data-theme="night"]` on the document root and persisting the choice (e.g. `localStorage`).
  - Confirm every token pair in §4 is used as specified (no ad-hoc colours), and that focus rings, contrast and 48px targets per §8 are met in this shared shell.
  - _Requirements: 1.2_

**Checkpoint B**: Run `npm run build` and `npm test`; confirm the shell renders at a mobile and a desktop viewport with no horizontal scroll, before building the landing page content.

## Checkpoint C — Public landing page and Privacy Notice

- [x] 4. Landing page content
  - Headline "Customers don't leave. They forget." with the one-line problem statement.
  - Hero preview card: 4 non-interactive, ranked sample rows with status colour bars (§3), the perspective/rotateY tilt from §10's CSS, straightening on hover/focus, off under reduced motion.
  - Six-step closed loop strip, before/after table (no tilt on these cards, per §10), "Built on AWS" text strip with no logos, footer (Privacy notice link, Source code link, the Lagos/competition line).
  - Two buttons: "Try the live demo" (wired in Checkpoint F) and "Scan a sample passport" linking to a placeholder route that states the passport page is coming soon.
  - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 2.8_

- [ ]* 4.1 Write example tests for the landing page
  - Fixed checks: headline and problem line render; hero card has exactly 4 rows with status colour bars; six-step strip has 6 steps; before/after table has two labelled columns; "Built on AWS" strip contains no `<img>`/logo asset; footer has the three named items; both buttons are present and the passport button does not 404.
  - A reduced-motion check: with `prefers-reduced-motion: reduce` simulated, the hero card's computed transform is `none`/unset (no tilt).
  - _Requirements: 2.2, 2.3, 2.4, 2.5, 2.6, 2.7_

- [x] 5. Privacy Notice page
  - Static page at `/privacy`, linked from the landing page footer, the sign-in screen, and settings (settings itself is built in Checkpoint D; link it there once it exists).
  - _Requirements: 4.5_

**Checkpoint C**: Run `npm run build` and `npm test`; manually check the landing page at a mobile and a desktop viewport width; confirm no horizontal scroll at either, before building sign-in.

## Checkpoint D — Sign-in, first run, settings

- [x] 6. Sign-in, sign-up, sign-out
  - Email/password sign-in and sign-out screens using `backend.auth.signIn.email` / `signOut`; link the Privacy Notice page from this screen.
  - Session handling: `backend.auth.getSession()` on load, matching the cookie/token-mode guidance for a backend on another host (this app's deployed backend is always on another host, since it is a static SPA with no server of its own).
  - _Requirements: 4.1_

- [x] 7. Setup_Workshop_Flow and Workshop_Picker
  - WHEN a signed-in user is a member of no workshop: show "Set up your workshop", calling `create_workshop`.
  - WHEN a signed-in user is a member of more than one workshop: show a picker; use only the chosen workshop for the session.
  - WHEN a signed-in user is a member of exactly one workshop: skip both, straight to the app.
  - _Requirements: 4.2, 4.3, 4.4_

- [x]* 7.1 Write example tests for sign-in and first run
  - Fixed scenarios, each as its own signed-up test user, cleaned up by key afterwards: sign-up/sign-in/sign-out round-trip; a zero-workshop user sees Setup_Workshop_Flow and `create_workshop` succeeds; a two-workshop user sees the picker and only the chosen workshop's data is used afterward; a one-workshop user sees neither screen.
  - _Requirements: 4.1, 4.2, 4.3, 4.4_

- [x] 8. Account settings screen (change password, change email)
  - A settings screen reachable from the header, exposing `backend.auth.changePassword` and the change-email flow, plus a link to the Privacy Notice page.
  - _Requirements: (supports 4.5; also the UI this Checkpoint F's demo-session hiding logic must be able to hide)_

**Checkpoint D**: Run `npm run build` and `npm test`; manually sign up, sign in, set up a workshop, sign out and back in, before building customer/vehicle screens.

## Checkpoint E — Customers, vehicles, service records, mechanic view

- [x] 9. Phone and plate normalisers (`src/lib/normalisePhone.ts`, `src/lib/normalisePlate.ts`)
  - Pure functions per the design's "Pure functions" component section; `normalisePhone` driven by a small per-country rule table, starting with at least `NG` and one other country.
  - _Requirements: 5.4, 5.5, 6.2_

- [x]* 9.1 Write property test for Property 1 (phone normalisation idempotence)
  - fast-check: for E.164-valid generated strings and a country code, normalising twice equals normalising once.
  - _Requirements: 12.2_

- [x]* 9.2 Write property test for Property 2 (phone normalisation output validity)
  - fast-check: for generated raw phone strings and country codes, a successful result always matches `^\+[1-9]\d{7,14}$`.
  - _Requirements: 5.4, 12.2, 12.3_

- [x]* 9.3 Write property test for Property 3 (non-Nigerian country uses the same function)
  - fast-check: generate raw phone strings for `NG` and at least one other country code; assert both paths run through the same function/table and succeed or fail per that country's own rule.
  - _Requirements: 5.4, 5.5, 12.3_

- [x]* 9.4 Write property test for Property 4 (plate normalisation idempotence and validity)
  - fast-check: for arbitrary generated strings, normalising twice equals normalising once, and the result always matches `^[A-Z0-9]*$`.
  - _Requirements: 6.2, 12.4_

- [x] 10. Customers: list, search, add, edit, consent
  - List with search by name, phone or plate; add/edit for `owner`/`manager`/`service_adviser`, writing only the Spec 1-granted columns, with the phone field passed through `normalisePhone`.
  - Consent capture (purpose, status, source) as an insert-only form; display current status from `current_consents`; no update/delete control anywhere in this screen.
  - _Requirements: 5.1, 5.2, 5.3, 5.6, 5.7, 5.8_

- [x]* 10.1 Write example tests for customer screens
  - Fixed scenarios, own fixtures, cleaned up by key: search matches by each of name/phone/plate; add/edit succeeds for the three allowed roles and writes only granted columns; a consent insert appears and the `current_consents` read reflects it; no UI control calls `update`/`delete` on `consents` (static scan of the screen's write calls).
  - _Requirements: 5.1, 5.2, 5.3, 5.6, 5.7, 5.8_

- [x] 11. Vehicles: add, edit under a customer, vehicle_use labels
  - Add/edit under an existing customer in the same workshop, plate passed through `normalisePlate`; `vehicle_use` shown as "Private" / "Ride-hailing / taxi" / "Commercial (delivery, business)" / "Company / fleet", each mapped to its one underlying enum value; no delete control.
  - _Requirements: 6.1, 6.3, 6.4, 6.5_

- [x]* 11.1 Write example tests for vehicle screens
  - Fixed scenarios: add/edit succeeds for the three allowed roles; each of the 4 `vehicle_use` labels round-trips to its correct stored value; no delete control exists (static scan).
  - _Requirements: 6.1, 6.3, 6.4, 6.5_

- [x] 12. Service_Record_Form
  - Pre-fills `mileage_interval = 3000`, `service_interval_days = 90`, each independently editable, labelled "3 months (90 days)"; rejects an edited value above 4,000 km or 180 days with a plain-English message before submission; requires every Spec 1-mandatory field; writes costs to `service_costs`; writes the visit mileage to a new `odometer_readings` row with `source = 'service_visit'`; not reachable by a `mechanic`.
  - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.7_

- [x]* 12.1 Write property test for Property 8 (service interval cap)
  - fast-check: for generated integer pairs, the form accepts iff `0 < m <= 4000` and `0 < d <= 180`.
  - _Requirements: 7.3_

- [x]* 12.2 Write example tests for Service_Record_Form
  - Fixed scenarios: default values shown on open; submitting with a mandatory field missing is blocked; a submitted cost appears in `service_costs` and not in `service_records`; a submitted mileage creates an `odometer_readings` row with `source = 'service_visit'`; the form's route is unreachable by a signed-in `mechanic` (redirected or hidden).
  - _Requirements: 7.1, 7.2, 7.4, 7.5, 7.6, 7.7_

- [x] 13. Mechanic_View
  - Read-only vehicles and service records, using exactly the query shapes in the design's "Mechanic_View's query shape" section; "Add mileage reading" writing to `odometer_readings` only.
  - _Requirements: 8.1, 8.2, 8.3, 8.4_

- [x]* 13.1 Write the mechanic query-shape test (exhaustive, not generative)
  - Enumerate every query `Mechanic_View`'s code issues (via a source scan or an intercepted-call list from a scripted run) and assert none selects a customer field, a consent field, or a cost field.
  - _Requirements: 8.3, 12.7_

- [x]* 13.2 Write example tests for Mechanic_View rendering
  - Fixed scenarios, signed in as a seeded `mechanic`: no customer name, phone, consent status or cost value appears anywhere in the rendered output; an odometer reading can be added.
  - _Requirements: 8.1, 8.2, 8.4_

**Checkpoint E**: Run `npm run build` and `npm test` (now including all of Checkpoint E's property and example tests); manually walk through adding a customer, a vehicle, and a completed service, and the mechanic view, before building CSV import.

## Checkpoint F — Demo sign-in and session containment

- [x] 14. Demo Workshop seed data (`seed-demo-workshop.sql`)
  - A new, separate seed file (Spec 1's `seed.sql` is never edited): one workshop "Demo Workshop" (`country_code = 'NG'`), a richer-than-Spec-1 mix of customers, vehicles, completed services and odometer readings spanning due-soon and overdue states, all fictional (`@example.com`, `+234 800 000 0xxx`, `DEM`-prefixed plates).
  - Create the Demo_User (`backend user create`/`local backend user create`) as a `service_adviser` of the Demo Workshop only, **with `--email-verified`** at creation. This is deliberate, not incidental: `@example.com` cannot receive mail, so change-email and delete-account, which Open proposal 2's abuse-safety findings (design.md) show are confirmed by an emailed link, would otherwise be reachable but permanently stuck in an unconfirmed state for the Demo_User, or, worse, some flows treat an unverified account's self-service email change as not needing confirmation at all (per `backend-auth-signup-email.md`: "An unverified user's `auth.changeEmail` is refused with 403 `EMAIL_NOT_VERIFIED`" implies a verified user's *does* proceed to needing confirmation, which is the safer failure mode here — confirmed and therefore stuck, rather than unverified and open to an uncertain path). Report in the task's completion summary exactly which command and flag set verified status and confirm with `backend user get`/`local backend user get` that `EmailVerified` reads `true` for the Demo_User afterward.
  - _Requirements: 3.2, 3.3, 3.4_

- [x] 14.1 Write a test that change-email and delete-account cannot complete for the Demo_User
  - Sign in as the Demo_User and attempt `backend.auth.changeEmail` and the account-deletion flow; assert each either errors outright or returns a response requiring email confirmation that cannot be completed (no assertion that the call is rejected outright is required if the backend's documented behaviour is "requires a confirmation link sent to an address that cannot receive mail" — assert that no change takes effect: re-fetch the Demo_User's email/active status afterward and confirm it is unchanged).
  - _Requirements: 3.2, 3.3, 3.4_

- [x] 15. Demo password file and build wiring
  - `.secrets/demo-password` (confirm it is covered by the existing `.secrets/` `.gitignore` rule; do not add a redundant line).
  - Vite config addition that reads the file at build time and inlines it as a build-time constant; the build fails with a clear message if the file is missing.
  - _Requirements: 3.1, 3.4_ (supports the demo sign-in button in task 16)

- [x] 16. "Try the live demo" wiring and demo session containment
  - The landing page's "Try the live demo" button signs in as the Demo_User with the build-time password, no credential entry shown to the visitor.
  - A single `isDemoSession` check (session-scoped, not per-screen) that: shows the §10 demo banner (`--color-ink`/`--color-bg`, never amber) on every screen reached through the session; hides every account-settings control; hides the Setup_Workshop_Flow entry point regardless of the Demo_User's membership count.
  - _Requirements: 3.1, 3.5, 3.6, 3.7, 3.8_

- [x]* 16.1 Write property test for Property 9 (demo session workshop isolation)
  - Reusing Spec 1's reference-model pattern: for every Business_Table and operation, a Demo_Session's attempt against a workshop other than the Demo Workshop is denied.
  - _Requirements: 3.6, 3.7, 12.8_

- [x]* 16.2 Write property test for Property 10 (demo session UI containment)
  - For every screen, while a Demo_Session is active, assert no account-settings control and no Setup_Workshop_Flow entry point is present, regardless of actual membership count.
  - _Requirements: 3.8_

- [x]* 16.3 Write example tests for the demo banner
  - Fixed scenario: the banner's computed background/text colours match `--color-ink`/`--color-bg` (and their Night-theme swap), never the offline banner's amber, on at least two different screens reached through the Demo_Session.
  - _Requirements: 3.5_

**Checkpoint F**: Run `npm run build` and `npm test`; manually click "Try the live demo" from the landing page, confirm the banner, confirm settings and setup are hidden, confirm signing out returns to the landing page, before building CSV import.

## Checkpoint G — CSV import

- [ ] 17. CSV template and row validator (`src/lib/validateRow.ts`, `src/lib/findDuplicate.ts`)
  - Downloadable template matching `docs/product-spec.md` section 7's columns, in order.
  - `validateRow`: required-field checks, phone via `normalisePhone`, plate via `normalisePlate`, strict `DD/MM/YYYY` date parsing, each failure naming its field.
  - `findDuplicate`: phone, then plate, then VIN, checked against both other rows in the file and a fetched snapshot of the workshop's existing customers/vehicles.
  - A 500-row cap checked immediately after file read, before any row validation runs.
  - _Requirements: 9.1, 9.3, 9.4, 9.5, 9.6, 9.7, 10.1_

- [ ]* 17.1 Write property test for Property 5 (row validator acceptance and rejection)
  - fast-check: well-formed generated rows are always accepted; rows each violating exactly one rule are rejected with an error naming that field.
  - _Requirements: 9.4, 9.5, 9.6, 9.7, 12.5_

- [ ]* 17.2 Write property test for Property 6 (duplicate-match field precedence)
  - fast-check: generate row pairs with a controlled overlap on phone/plate/VIN; assert the match is reported on the highest-priority shared field, and no match when none is shared.
  - _Requirements: 10.1_

- [ ]* 17.3 Write property test for Property 7 (500-row boundary)
  - fast-check: generate row counts; assert acceptance iff `n <= 500`.
  - _Requirements: 9.3_

- [ ] 18. Import_Preview and Import_Summary screens
  - Upload, parse entirely client-side, show per-row validation and duplicate status with "Skip"/"Link to existing" choices; import only confirmed rows, one row at a time through the normal `authenticated` Data API calls; show the imported/skipped/error summary.
  - _Requirements: 9.2, 9.8, 10.2, 10.3, 10.4, 10.5, 10.6_

- [ ] 19. Sample CSV (`docs/samples/sample-import.csv`)
  - 30 fictional data rows, at least one deliberate duplicate, at least one deliberate validation error, `@example.com`/`+234 800 000 0xxx`/`DEM`-prefixed only.
  - _Requirements: 11.1, 11.2, 11.3_

- [ ]* 19.1 Write the CSV import integration test
  - Import the Sample_CSV end to end against the Local_Stack as a real signed-in `service_adviser` test user; assert the expected imported/skipped/error counts; assert the deliberate duplicate is flagged, not merged; assert "Skip" leaves no new row and "Link to existing" leaves the existing record unchanged; clean up every row and user created by key, pass or fail.
  - _Requirements: 10.3, 10.4, 10.5, 10.6, 12.6_

**Checkpoint G**: Run `npm run build` and `npm test` (the full suite, now including the import integration test); manually import the sample CSV through the UI and confirm the preview, duplicate handling and summary, before documentation and deployment.

## Checkpoint H — Documentation

- [x] 20. README for judges, and build diary and manual restore command
  - Write `README.md` for a judge: what it is and who it's for; a live-app link using the literal placeholder marker `LIVE_APP_URL_TBD` (replaced with the real preview URL in Checkpoint I, and with the production URL at final submission — never committed as a live link while still a placeholder); the "Try the live demo" explanation and what a judge can try in 2 minutes; architecture; the security model in plain words; how to run locally; the test approach and the current test count; honest limits (reminders/AI/passport are later specs; demo data only); a "Made for Lagos workshops. Designed for any workshop." note on country/phone/messaging/data rules being settings, not hard-coded assumptions. Public-safe: no AWS account number, no cost figures, no owner's name or quote, no real phone numbers, no car brands or other companies' logos.
  - Add to `docs/build-diary.md`: the `country_code` migration and its purpose; the CORS/trusted-origins lesson; the phone `00`-prefix international-dialling rule; the atomic `record_service` function and the rollback bug it closed; D23's defaults; the demo sign-in mechanism and why `var set` does not work for a prebuilt deploy; the abuse-safety findings (which auth actions are enabled by default, with no `backend.auth` toggle to disable them) and the UI-containment mitigation; the explicit statement that the nightly reset depends on Spec 3's scheduled job and is not implemented here, with the three steps that job must perform; the one-line manual password-restore command.
  - _Requirements: (documentation, supports the design's "Open proposal 2")_

**Checkpoint H**: User reviews the documentation addition before deployment.

## Checkpoint I — Preview deployment

- [x] 21. Deploy to preview
  - Run `aws sts get-caller-identity --profile nineties-comp` and confirm the account before any deploying command.
  - `npm run build` locally, producing `dist/`.
  - `aws amplifygen3 deploy --prebuilt dist --profile nineties-comp --region eu-west-1` (preview only; no `-e production` anywhere in this task).
  - Create the Demo_User on preview (`backend user create --env preview`, password from `.secrets/demo-password`) and run `local backend seed --file seed-demo-workshop.sql --env preview` (or the deployed equivalent) to seed the Demo Workshop on preview.
  - Manually verify: the landing page, "Try the live demo", the mechanic view, and a CSV import, all against the live preview URL.
  - **Real-browser sign-in check on the preview URL**, after the deploy, before this checkpoint closes: the user signs in from a real browser (Chrome) at the deployed preview URL's own `#/sign-in`, confirming the CORS/trusted-origins fix (task 6's `amplify.jsonc` `trustedOrigins` entry is for the local dev server only; the deployed preview origin is trusted automatically per `backend-auth-config.md`, but this is the first time it is exercised from a real browser rather than curl or the Node test suite) and a wrong-password attempt shows the distinct "wrong email or password" message, not a network error. This is a manual check the user performs; do not mark the checkpoint done until the user reports the result.
  - _Requirements: 13.4, 13.5_

**Checkpoint I**: Deploy only after the user says to proceed. Closes only after the user's real-browser sign-in check on the preview URL confirms sign-in and the wrong-password message both work.

## Checkpoint J — Commit and push

- [ ] 22. Commit and push
  - Show the user `git status` and the full list of files that will be committed, before staging anything.
  - Confirm, and show the user confirmation of, each of: `dist/` is git-ignored (add a `.gitignore` entry if the Vite scaffold did not already add one); `.secrets/demo-password` is not in the file list (it is already covered by the existing `.secrets/` rule, but confirm `git status`/`git check-ignore` shows it ignored, the same way Spec 1 confirmed `.secrets/aws-account-id`); a repo-wide search for the literal demo password string returns zero matches across every file that would be committed (read the password from `.secrets/demo-password` locally to search for it, never type or echo it into chat).
  - Search every file that would be committed for the literal marker `LIVE_APP_URL_TBD` (introduced in Checkpoint H's README as the live-app link placeholder) and confirm zero matches. This marker is replaced with the real preview URL in Checkpoint I and with the production URL at final submission; if a search still finds it here, stop and fix the README (or confirm with the user if deployment genuinely has not happened yet) before committing — never commit the placeholder as if it were a real link.
  - Show the user the exact commit message.
  - Wait for the user's go-ahead before running `git commit`.
  - Wait for the user's go-ahead again before running `git push`.
  - _Requirements: (delivery hygiene, matching Spec 1's Checkpoint G commit/push process)_

**Checkpoint J**: This is the last task; no further checkpoint follows.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["2"] },
    { "id": 2, "tasks": ["3"] },
    { "id": 3, "tasks": ["4.1", "5"] },
    { "id": 4, "tasks": ["6"] },
    { "id": 5, "tasks": ["7.1", "8"] },
    { "id": 6, "tasks": ["9.1", "9.2", "9.3", "9.4"] },
    { "id": 7, "tasks": ["10.1", "11.1"] },
    { "id": 8, "tasks": ["12.1", "12.2"] },
    { "id": 9, "tasks": ["13.1", "13.2"] },
    { "id": 10, "tasks": ["14.1", "15"] },
    { "id": 11, "tasks": ["16.1", "16.2", "16.3"] },
    { "id": 12, "tasks": ["17.1", "17.2", "17.3"] },
    { "id": 13, "tasks": ["18"] },
    { "id": 14, "tasks": ["19.1"] },
    { "id": 15, "tasks": ["20"] },
    { "id": 16, "tasks": ["21"] },
    { "id": 17, "tasks": ["22"] }
  ]
}
```

## Notes

- Every AWS-touching command uses `--profile nineties-comp --region eu-west-1`, with `aws sts get-caller-identity` confirming the account first, per the project's steering rules.
- No Spec 1 migration file is edited anywhere in this plan. Task 1 is a new file.
- The `[ ]*` marker flags a property/example test task for PBT tooling; it does not make the task optional.
- Any parent task with its own subtasks (for example task 19, the sample CSV file, whose subtask 19.1 is the import integration test) is omitted from the Task Dependency Graph; its own completion is a prerequisite baked into its subtask's wave, not a separate graph node, matching Spec 1's convention.
- Checkpoints A–H are gates: nothing in Checkpoint I (deployment) starts until every task through Checkpoint H is complete, tested and reviewed.
- Checkpoint I deploys to `preview` only, and only after the user explicitly says to proceed. No task in this plan ever deploys to `production` or adds an AWS service beyond what Spec 1 already uses.
- Task 2's removal of the old static `public/index.html` placeholder is approved; it is superseded by this app's own build output.

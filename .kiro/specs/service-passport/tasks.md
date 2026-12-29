# Implementation Plan

## Overview

This plan builds Spec 5 (Service Passport) in six checkpoints, locally first against the Local_Stack.
Nothing is installed, migrated, deployed or committed until the user says so in chat.

- **A. Install `uqr@0.1.3`**, its own task, on the user's go.
- **B. Migrations M1 to M5**, one at a time. For each: create the file, show its full SQL, **stop for
  the user's go**, apply to the Local_Stack only, run that migration's tests.
- **C. Pure logic and the QR wrapper** in `src/lib/`, with their property tests.
- **D. Front end**: route, data access, drawings, public page, staff panel, correction sheet.
- **E. Documentation.**
- **F. Final checks.** No commit, push or deploy; those wait for a separate go.

Rules that hold for every task:

- Parent tasks are the coding work. Subtasks marked `[ ]*` are the property, example, integration and
  static tests for that unit. As in Spec 4a and Spec 4b, the marker flags a test task for
  property-based-testing tooling and does not make it optional. Every `[ ]*` task is required.
- **Every command starts with `cd /Users/mohammedbakare/Projects/nineties-auto-care &&`**, including `npm`, `npx`, `aws amplifygen3 local …`, `git` and
  `diff`, with the `cwd` setting left at its default. Never `cd ~` and never a relative start.
- **Test commands use exactly this prefix** (call it TEST_PREFIX):
  `env -u AWS_PROFILE -u AMPLIFY_BACKEND_URL -u AMPLIFY_BACKEND_PUBLISHABLE_KEY -u AMPLIFY_TEST_ENV npx tsx --test --test-concurrency=1 <files>`.
  - One or more files: `cd /Users/mohammedbakare/Projects/nineties-auto-care && env -u AWS_PROFILE -u AMPLIFY_BACKEND_URL -u AMPLIFY_BACKEND_PUBLISHABLE_KEY -u AMPLIFY_TEST_ENV npx tsx --test --test-concurrency=1 tests/<file>.test.ts`.
  - **Full suite:** the same command over all test files,
    `cd /Users/mohammedbakare/Projects/nineties-auto-care && env -u AWS_PROFILE -u AMPLIFY_BACKEND_URL -u AMPLIFY_BACKEND_PUBLISHABLE_KEY -u AMPLIFY_TEST_ENV npx tsx --test --test-concurrency=1 "tests/**/*.test.ts" > /tmp/service-passport-full-suite.log 2>&1`,
    started in the background with `control_bash_process` and read from the log in `/tmp`. Never run the
    full suite in the foreground, never `npm test`, never `vitest`.
  - **Never set `AMPLIFY_TEST_ENV=preview`.** TEST_PREFIX unsets `AMPLIFY_TEST_ENV`, `AWS_PROFILE`,
    `AMPLIFY_BACKEND_URL` and `AMPLIFY_BACKEND_PUBLISHABLE_KEY`, so every test runs against the
    Local_Stack and none can reach the Preview_Environment.
  - The only files written outside the project are logs in `/tmp`.
- Property tests use `fast-check` with at least 100 runs and are tagged
  `Feature: service-passport, Property N`.
- Every migration is created with `aws amplifygen3 local migration create --description "…"`; check the
  printed path is inside `/Users/mohammedbakare/Projects/nineties-auto-care`; copy the SQL from `design.md` verbatim and
  prove it with `diff`; show the **full file**; **stop for the user's go**; only then
  `aws amplifygen3 local migration apply`. Nothing is applied to the Preview_Environment in this spec's
  tasks.
- After each migration is applied, run its own test file, then the full suite in the background (TEST_PREFIX, log in `/tmp`). A
  pre-existing test that now fails is reported to the user, not edited. A test is edited only when
  `design.md` names it ("Spec 1's `migration-0006` tests") and only after the user approves the edit.
- Before any `aws` or `sam` command that creates, updates or deletes something, run
  `AWS_PROFILE=nineties-comp aws sts get-caller-identity` and check the account against
  `.secrets/aws-account-id`, comparing only and never printing it. **No other file in `.secrets/` is ever read.** Local-only `aws amplifygen3 local …` commands change nothing
  in AWS. If the SSO session has expired, stop and ask the user to run
  `aws sso login --profile nineties-comp`.
- No new AWS service. The only npm package added is `uqr@0.1.3`, in Task 1.
- Fictional data only. No car brand name, no person's name and no non-AWS AI tool name in any tracked file. AWS product names (AWS Amplify, AWS Agent Toolkit, the Amplify skill, Kiro, Amazon Bedrock, Amazon Nova) are allowed. The one exception is the copyright line that a package licence requires (Task 1). User-facing text
  in plain Nigerian English, checked against `requirements.md`, and no word from the design system's
  "Never use" list.
- All UI follows `docs/design-system.md`: tokens only, 48 px targets, visible focus ring, reduced-motion
  rule.
- A manual browser check closes every checkpoint that changes the UI. **The user does it by hand.** The agent never drives a browser: no browser driver, no Chrome DevTools Protocol, no headless Chrome, no screenshot tool.
- Never commit `.amplify/`, `.secrets/`, `amplify.local.json`, `.env*`, `docs/build-evidence/`,
  `.DS_Store`, `dist/`, `.aws-sam/`, `out.json` or `server/dist/`.

## Tasks

### Checkpoint A — Install the QR package

- [x] 1. Install `uqr@0.1.3`
  - **Stop and ask the user for their go before running anything.** Tell them the exact command and what
    changes: `package.json`, `package-lock.json`, and an entry in `THIRD_PARTY_NOTICES`.
  - Then `cd /Users/mohammedbakare/Projects/nineties-auto-care && npm install --save-exact --ignore-scripts uqr@0.1.3`.
  - Confirm `package.json` pins `"uqr": "0.1.3"` with no `^`, that the lockfile entry for `uqr` has no
    `hasInstallScript`, that the lockfile integrity equals
    `sha512-0rjE8iEJe4YmT9TOhwsZtqCMRLc5DXZUI2UEYUUg63ikBkqqE5EYWaI0etFe/5KUcmcYwLih2RND1kq+hrUJXA==`, and
    that it added no other package. Run `cd /Users/mohammedbakare/Projects/nineties-auto-care && npm ls uqr` and `cd /Users/mohammedbakare/Projects/nineties-auto-care && npm audit --omit=dev` and show both.
  - Add `uqr` (MIT) to `THIRD_PARTY_NOTICES`, copying the licence text from the installed package. The MIT
    licence requires its copyright line, which names the copyright holder, as the existing Lucide entry
    does. Show the exact lines to the user and ask them to confirm before saving, because this is the one
    place a person's name appears.
  - _Requirements: 10.5, 16.16_
  - [x]* 1.1 Write a static test for the dependency
    - `tests/passport-static.test.ts` (first section): `package.json` pins `uqr` to exactly `0.1.3`;
      `THIRD_PARTY_NOTICES` mentions `uqr`; the lockfile entry has no install script.
    - _Requirements: 16.16_

### Checkpoint B — Migrations

- [x] 2. Migration M1: columns, grants, corrections table
  - `local migration create --description "service passport columns"`. SQL verbatim from `design.md`
    ("Data Models" and "Insert path"): `vehicles.body_type` with its check and the column in the UPDATE
    grant; `vehicle_passports.issued_at`; `service_records.recorded_at`, `replaced_at`,
    `corrects_record_id`, the composite self-FK and the `replaced_at … status = 'cancelled'` check;
    `revoke insert … from authenticated` plus the column-level INSERT grant (the 14 listed columns);
    `service_record_corrections` with RLS, the owner/manager select policy and no write grant; the demo
    `body_type` backfill from model text (`Saloon`, `SUV`, `Pickup`, `Hatchback`; `Bus` stays null).
  - Before writing it, read the current column list and grants from the applied migrations and
    `src/db.types.ts` and confirm the 14 insert columns are exactly today's insertable columns. Show the
    result.
  - Show the full file, **stop for the user's go**, then apply.
  - _Requirements: 9.6, 9.8, 9.9, 12.11, 13.16_
  - [x]* 2.1 Write integration tests for M1
    - `tests/passport-insert-path.test.ts`: as an owner, a manager and a service adviser through the Data
      API, an insert naming `replaced_at`, `corrects_record_id` or `recorded_at` fails with `42501`, and an
      update of each fails with `42501`; the same insert without them succeeds and `recorded_at` is set by
      the default; `record_service` and the CSV import path still succeed; `vehicles.body_type` accepts the
      four values and rejects `bus`; a mechanic cannot set it; the demo cars are backfilled and the "Bus"
      cars are not; a mechanic and a service adviser read zero rows of `service_record_corrections`, an
      owner and a manager read their own workshop's rows only, and nobody can insert, update or delete
      there.
    - _Requirements: 9.6, 9.8, 9.9, 12.11, 13.16_

- [x] 3. Migration M2: lock, link check, correction function, audit split
  - `local migration create --description "service record lock and correction"`. SQL verbatim from
    `design.md`: `private.check_correction_link()` and its `BEFORE INSERT` trigger;
    `private.lock_passport_records()` (five steps) and its `BEFORE UPDATE` trigger;
    `public.correct_service_record(...)` (nine steps, EXECUTE to `authenticated` only);
    `private.mark_reminders_returned()` with the added `new.corrects_record_id is null` condition;
    `private.write_audit_log()` reading `tg_argv[0]`; the `service_records` audit triggers split into
    generic insert/delete, generic update (`when replaced_at unchanged`) and the `correct` trigger.
  - Before writing it, print the current definitions of `private.mark_reminders_returned()`,
    `private.write_audit_log()` and the `service_records_write_audit_log` trigger from the database, and
    show a `diff` proving the new versions differ only as `design.md` says.
  - Show the full file, **stop for the user's go**, then apply.
  - _Requirements: 5.8, 5.9, 12.1, 12.2, 12.5, 12.6, 12.8, 12.9, 12.10, 12.11, 13.2 to 13.14, 13.16, 13.20_
  - [x]* 3.1 Write integration tests for the lock
    - `tests/passport-lock.test.ts`: with a passport present, an owner, a manager, a service adviser, a
      `service_role` caller and the function owner each fail (`record_locked`) to change service date,
      mileage, either interval, service type or status of a completed record, and each succeeds in changing
      technician, notes, parts or warranty; the same edits succeed when the vehicle has no passport or the
      record is not completed; switching the passport `active = false` does not unlock; creating a passport
      locks the vehicle's existing records with no content change; adding a new completed record still
      works; every update of any column of a record whose `replaced_at` is set fails for every caller;
      setting `app.confirming_reply` or any `app.*` setting changes none of this; no DELETE is possible
      for any Data API role.
    - **Property 11: Locked and frozen records cannot be changed in place** (generated callers and field
      changes, 100 runs).
    - **Validates: Requirements 12.1, 12.2, 12.5, 12.6, 12.8, 12.9, 12.10, 13.7**
  - [x]* 3.2 Write integration tests for corrections
    - `tests/passport-correction.test.ts`: owner and manager can replace and withdraw; a service adviser,
      a mechanic, an anonymous caller and an owner of another workshop get `not_allowed`; a bad reason
      gets `reason_invalid` for lengths 0, 2 and 201 and succeeds for 3 and 200; a record that is not
      locked, not completed or already replaced gets `not_correctable`; a second correction of the same
      record is refused; the replacement is `completed`, linked by `corrects_record_id` and carries the
      private fields; the old record is `cancelled` with `replaced_at`, keeps its date, mileage, intervals
      and type, and the row count never drops; no `service_costs` row is copied; a forced failure at step
      7 rolls everything back; reasons are readable by an owner and a manager only.
    - **Property 12: A correction keeps the original** (generated correction sequences, 100 runs).
    - **Property 13 (database side): Reason validation** (generated strings, 100 runs).
    - **Validates: Requirements 13.2 to 13.11, 13.16, 13.20**
  - [x]* 3.3 Write integration tests for side effects and audit
    - `tests/passport-correction-effects.test.ts`: a correction marks no reminder `returned`, adds no
      odometer reading and leaves `vehicles.current_mileage` unchanged, while an ordinary new completed
      record still marks earlier reminders `returned`; a replaced record is ignored by the Due_Cycle and by
      the nightly job's latest-record choice (reuse the existing nightly-job test helpers; read
      `functions/daily-reminder-job` first and report if it does not treat `cancelled` as ignored); a
      `correct` audit row is written exactly once per correction with the actor and ids and no reason text
      or service value, the replacement also gets the usual `insert` row; a refused update writes no audit
      row; a `service_role` insert with `corrects_record_id` and no matching correction row fails with
      `correction_link_invalid`, and a link to a record of another vehicle fails too; a `service_role`
      caller who builds a full correction by hand gets a `correct` audit row and cannot change a locked
      value.
    - **Validates: Requirements 12.11, 13.5, 13.6, 13.12, 13.13, 13.14**

- [x] 4. Migration M3: re-issue and Demo_Passport protection
  - `local migration create --description "reissue vehicle passport"`. SQL verbatim from `design.md`:
    `public.reissue_vehicle_passport(uuid)` (`SECURITY DEFINER`, one `UPDATE … RETURNING`, EXECUTE to
    `authenticated` only, `not_allowed` for a missing passport and a wrong workshop alike); the
    `vehicle_passports` audit triggers split into generic insert/delete, generic update
    (`when public_token unchanged`) and the `reissue` trigger; `private.protect_demo_passport()` and its
    `BEFORE INSERT OR UPDATE` trigger with the fixed vehicle id and Demo_Token.
  - Print the current `vehicle_passports` triggers first and show a `diff` against the new definitions.
  - Show the full file, **stop for the user's go**, then apply.
  - _Requirements: 11.1 to 11.14, 14.11, 14.12, 14.13_
  - [x]* 4.1 Write integration tests for re-issue
    - `tests/passport-reissue.test.ts`: an owner and a manager re-issue; a service adviser, a mechanic, an
      anonymous caller and a user of another workshop get `not_allowed`; the old token returns no rows and
      the new token returns the history; an inactive passport becomes active; `issued_at` moves; exactly one
      `reissue` audit row is written, with no token in it; the old token is stored in no table; a failed
      re-issue leaves the old token working.
    - **Property 10: Re-issue leaves exactly one valid token** (generated number of re-issues of a non-demo
      passport, 100 runs).
    - **Validates: Requirements 11.4, 11.5, 11.7 to 11.11, 11.14**
  - [x]* 4.2 Write integration tests for Demo_Passport protection
    - `tests/passport-demo-protection.test.ts`: re-issue of the Demo_Passport fails with
      `demo_passport_protected` as an owner and a manager; a direct `UPDATE` of its token or `active` fails
      as `service_role` and through the Data API; an `INSERT` for the demo vehicle with another token or
      `active = false` fails; re-issue of a different demo vehicle's passport by an owner or manager
      succeeds; the staff-facing message mapping is "The sample passport can't be changed."
    - **Validates: Requirements 14.11, 14.12, 14.13**

- [x] 5. Migration M4: wider public function
  - `local migration create --description "get vehicle passport v2"`. SQL verbatim from `design.md`:
    drop the old function, create the 17-column version (`SECURITY DEFINER`, `STABLE`, empty
    `search_path`, token format check first, `completed` filter in the join, masked plate, Record_Reference,
    `corrected_on`, `last_updated` in Africa/Lagos), `revoke all … from public`, `grant execute … to anon,
    authenticated`.
  - Show the full file, **stop for the user's go**, then apply.
  - _Requirements: 1.4, 4.2, 5.6 to 5.9, 6.6, 7.3, 8.1 to 8.8_
  - [x]* 5.1 Write integration tests for the function
    - `tests/passport-function.test.ts`: the exact returned column set; `anon` has EXECUTE on this function
      and on no other; `anon` has no table privilege; no new table serves the public page; a valid passport
      with no records returns one row with null record columns; replaced and withdrawn records are not
      returned and a replacement is, with `corrected_on`; ordering is newest first; the returned
      `last_updated` moves on create, new record, correction and re-issue; the workshop number returned is
      the workshop's, never a customer's.
    - **Property 2: Passport output never contains Never_Public_Data** (generated names, phones, e-mails,
      addresses, notes, technician, costs, VINs, 100 runs).
    - **Property 3: Masked plate** (generated plates compared with the TypeScript reference `maskPlate`,
      100 runs).
    - **Property 4: Every invalid token gives the same empty result** (unknown, inactive, old, malformed,
      100 runs).
    - **Property 5: A token returns only its own vehicle** (100 runs).
    - **Property 6: Only completed, current records, newest first** (100 runs).
    - **Property 9: Last updated is the latest date** (100 runs).
    - **Validates: Requirements 2.2, 4.2, 5.1, 5.6 to 5.9, 6.6, 7.3, 8.1 to 8.8, 13.17**
  - [x]* 5.2 Update Spec 1's passport tests for the new column set
    - Show the user the exact edits to `tests/migration-0006.test.ts` and `tests/migration-0006.properties.test.ts`
      (and any other test that asserts the old 7 columns or the old function) and **wait for approval**
      before editing. Keep every original intent: field exclusion, masking, inactive and unknown tokens,
      `anon` EXECUTE on one function only.
    - **Validates: Requirements 8.2, 8.3**

- [x] 6. Migration M5: demo reset with the fixed passport
  - `local migration create --description "reset demo workshop passport"`. Copy the body of the latest
    applied `reset_demo_workshop()` (`20261219141307_reset_demo_workshop_sample_replies.sql`) verbatim, then
    add only: the `service_record_corrections` delete before `service_records`; `body_type` on the 15 demo
    vehicles; the Demo_Passport insert with the fixed vehicle id, `d0000000-0000-4000-9000-000000000001`
    workshop, Demo_Token and `active = true`; and the two existing `revoke` statements repeated. Show a
    `diff` against the applied file proving those are the only differences, and a `grep` proving the new
    text contains no `set_config` for the lock, no `disable trigger` and no `session_replication_role`
    (the existing `app.confirming_reply` lines stay as they are).
  - Show the full file, **stop for the user's go**, then apply.
  - _Requirements: 9.9, 14.1, 14.2, 14.4, 14.5, 14.6, 14.9, 14.10, 14.14_
  - [x]* 6.1 Write integration tests for the reset
    - `tests/passport-demo.test.ts`: the reset succeeds on a database with a passport, locked records and a
      same-day correction present, and with the protection trigger present; after two resets the
      Demo_Passport token is `de0de0de0de0de0de0de0de0de0de0de` both times; the demo vehicle has at least
      three completed records of at least three service types, one with both a due date and a due mileage,
      and its interval bar is between 10% and 90%; make is "Demo", plate starts `DEM`; other passports
      created in the Demo_Workshop are removed; a same-day correction is gone after the reset; the Demo_User
      cannot re-issue (service adviser) and an owner or manager cannot re-issue the demo passport; the
      reset text has no bypass. The test must also assert that after the reset every demo car with a model
      of Saloon, SUV, Pickup or Hatchback has the matching `body_type` and every Bus car has null.
    - **Validates: Requirements 14.1, 14.2, 14.4 to 14.6, 14.9, 14.10, 14.11**

- [x] 7. Checkpoint B
  - With the user's go for `cd /Users/mohammedbakare/Projects/nineties-auto-care && aws amplifygen3 local reset --yes`, replay all migrations from empty.
  - **Recreating local sign-ins: stop and ask the user.** The local demo and owner users and the staff
    users need passwords. The user types them in themselves. The agent does not read, generate, print or
    store any password, and reads no file in `.secrets/` (the only `.secrets` file ever read is
    `aws-account-id`, for the identity check). Wait until the user says the sign-ins exist.
  - Then reload `seed.sql` and `seed-demo-workshop.sql` as the build diary's local reset checklist says.
    `cd /Users/mohammedbakare/Projects/nineties-auto-care && aws amplifygen3 local migration list` shows no pending migration. Run
    `cd /Users/mohammedbakare/Projects/nineties-auto-care && aws amplifygen3 local db lint --level error --fail-on error`. Run the full suite in the
    background (command in the rules, log in `/tmp`) and show the results. Report any pre-existing test
    that fails; do not edit it.
  - _Requirements: 8.9, 14.14, 16.14, 16.15_

### Checkpoint C — Pure logic and the QR wrapper

- [x] 8. Route and data access
  - `src/route.ts`: add route `passport` for `#/passport/<token>`, `passportTokenFromHash()`; keep
    `#/passport-sample` resolving to the Demo_Token; both stay public (never in `isSignedInOnlyRoute`).
  - `src/demo.ts`: export `DEMO_PASSPORT_TOKEN = 'de0de0de0de0de0de0de0de0de0de0de'`.
  - `src/passport.ts`: `fetchPassport(token)` makes the one `rpc('get_vehicle_passport')` call, returns
    `{ status: 'ok', data }`, `{ status: 'invalid' }` (no rows) or `{ status: 'network' }`, and reads no
    table. Add the new columns to `src/db.types.ts` by the project's usual generation step; show the diff.
  - _Requirements: 1.1, 1.2, 1.4, 1.5, 1.6, 14.3_
  - [x]* 8.1 Write unit tests for routing and fetching
    - `tests/passport-route.test.ts`: the route resolves for a token and for `#/passport-sample`; neither is
      signed-in-only; `passportTokenFromHash` returns the token and nothing else; `fetchPassport` maps rows,
      no rows and a thrown network error to the three results; the module imports no table access.
    - **Validates: Requirements 1.1, 1.4, 1.5, 1.6, 14.3**

- [x] 9. Passport model and link builders
  - `src/lib/passportModel.ts`: `buildPassportView`, `latestRecord`, `sortHistory`, `intervalProgress`
    (Lagos day, rules from `design.md`), `plainServiceTitle`, `dueState` (overdue, due soon, on schedule),
    `bodyTypeDrawing` (four values, anything else gives saloon), date and mileage formatters
    ("Fri 18 Dec 2026", "61,000 km", "18 Dec 2026") using the existing `src/lib/display.ts` helpers, and
    `validateCorrectionReason` (trimmed length 3 to 200).
  - `src/lib/passportLinks.ts`: `passportAddress`, `contactLink`, `reportLink`, `maskPlate` (reference copy).
  - _Requirements: 1.2, 3.2 to 3.9, 3.12, 3.13, 4.3 to 4.5, 5.1 to 5.4, 6.1 to 6.4, 7.2, 13.3_
  - [x]* 9.1 Property test: address carries only the token
    - **Property 1: Address carries only the token**
    - `tests/passport-model.properties.test.ts`
    - **Validates: Requirements 1.2**
  - [x]* 9.2 Property test: hero uses the latest record
    - **Property 7: Hero uses the latest record**
    - **Validates: Requirements 3.13**
  - [x]* 9.3 Property test: interval progress
    - **Property 8: Interval progress**
    - **Validates: Requirements 3.5, 3.6, 3.7**
  - [x]* 9.4 Property test: click-to-chat messages
    - **Property 14: Click-to-chat messages**
    - **Validates: Requirements 6.3, 6.4**
  - [x]* 9.5 Property test: reason validation (front-end side)
    - **Property 13: Reason validation** (the same boundaries as the database test in 3.2)
    - **Validates: Requirements 13.3, 13.4**
  - [x]* 9.6 Example tests for formats and edge cases
    - `tests/passport-model.test.ts`: fixed dates and mileages for the three formats; blank, whitespace and
      code-like service types; "Mileage not recorded"; "Not recorded" for missing make, model, year or
      fuel; no due date gives no bar; neither due date nor mileage gives the "No next service date has been
      set yet." text; no records gives "No completed service has been recorded yet."; body type mapping.
    - **Validates: Requirements 3.2, 3.3, 3.8, 3.9, 3.10, 4.3, 4.4, 4.5, 5.3, 5.4, 7.2**

- [x] 10. QR wrapper
  - `src/lib/qr.ts`: `qrMatrix(text)` calls `uqr` `encode` and returns the boolean matrix; `qrPath(matrix,
    quiet = 4)` returns one SVG path string and the view-box size. Nothing from the package is injected as
    HTML.
  - _Requirements: 10.5, 10.6_
  - [x]* 10.1 Property test: QR path matches the package matrix
    - **Property 15: QR path matches the package matrix**
    - `tests/passport-qr.properties.test.ts`, plus a fixed example for one known address.
    - **Validates: Requirements 10.5, 10.6**

### Checkpoint D — Front end

- [x] 11. Car drawings
  - `src/components/passport/CarDrawing.tsx`: four inline SVG components (saloon, SUV, pickup, hatchback),
    generic side-view proportions, neutral finish using design-system tokens only, no text, badge, logo,
    grille or lamp detail, `aria-hidden="true"` and empty alternative text. All four together under 40 KB.
  - _Requirements: 4.4, 4.6, 9.1 to 9.5, 9.10_
  - [x]* 11.1 Static tests for the drawings
    - `tests/passport-static.test.ts`: exactly four drawings; no `<text>`, `<image>` or `<title>`; no hex
      colour; combined size under 40 KB; no car brand name from a fixed word list in the drawing files, the
      demo data or the passport copy.
    - **Validates: Requirements 9.1 to 9.4, 9.10, 16.11**

- [x] 12. Public passport page and styles
  - `src/components/PassportPage.tsx` and `src/components/passport/*` (`Hero`, `IntervalBar`,
    `VehicleSpec`, `HistoryList`, `VerifiedStamp`, `ReportButton`) and `src/styles/passport.css`, as laid
    out in `design.md`: states for loading, network error with a "Try again" button, invalid link, and the
    valid page; hero with date and mileage, interval bar with text label and accessible name, and the due
    state as icon plus text (`--color-ink` text with the check icon for "On schedule"); vehicle details
    with labels; history newest first with the Verified_Stamp (real text, CSS and SVG, no image),
    Record_Reference and "Corrected on" label; "Contact workshop" and "Report an error" buttons with the
    project's own neutral chat icon, per page and per entry; footer text; "Last updated"; Daylight and
    Night toggle in the header; one `h1`; `noindex` and `no-referrer` meta tags while mounted.
  - The stamp press animation exactly as in `design.md` (1.04 to 1.0, 120 ms, stagger at most 160 ms, none
    under reduced motion). No other animation or transition on the page.
  - _Requirements: 1.5 to 1.8, 2.1 to 2.4, 3.1 to 3.12, 4.1 to 4.7, 5.1 to 5.10, 6.1 to 6.9, 7.1, 7.2, 7.4, 8.10, 15.1 to 15.13_
  - [x]* 12.1 Render tests for the page
    - `tests/passport-render.test.ts`: loading, network error, invalid-link and valid states; the exact
      heading, footer and button texts; hero, bar label and "Overdue by N days"; both buttons point at the
      workshop number only; per-entry "Report an error"; no technician, price, full plate, owner field or VIN
      appears for a fixture that contains all of them; the page renders only returned text plus its own
      labels; "Corrected on" appears and no reason; the missing-number message; one `h1`; list semantics;
      no `img` in the stamp.
    - **Validates: Requirements 1.5, 1.6, 2.1 to 2.4, 3.1, 3.4, 3.8 to 3.12, 4.1, 4.3, 4.6, 4.7, 5.2, 5.5, 5.8, 6.1, 6.2, 6.5, 6.7, 7.1, 7.4, 8.10, 15.9, 16.9**
  - [x]* 12.2 Static tests for the stylesheet
    - `tests/passport-static.test.ts`: only one `@keyframes` and one `animation` use on the page, with
      `scale(1.04)` to `scale(1)` and `var(--motion-tap)`; `@media (prefers-reduced-motion: reduce)` sets
      `animation: none` for the stamp; no hex colour and no `transition`; min 48 px on buttons and links;
      the focus-ring rule; Barlow Condensed never below 16 px; a contrast check of every colour pair the
      page uses in Daylight and Night (at least 4.5:1), including the Verified_Stamp text and the bar
      label; critical page assets (HTML, CSS and one drawing) under 100 KB; `meta` tags present; no
      third-party URL.
    - **Validates: Requirements 1.7, 1.8, 6.9, 15.1 to 15.5, 15.7, 15.8, 15.12, 16.10**

- [x] 13. Wire the page into the app and the landing page
  - `src/App.tsx`: remove `PassportPlaceholder`; render `PassportPage` for the `passport` and
    `passport-sample` routes. `src/components/Landing.tsx`: "Scan a sample passport" opens
    `#/passport/<DEMO_PASSPORT_TOKEN>`. Show `DemoBanner` on the page only when the token equals the
    Demo_Token.
  - _Requirements: 14.3, 14.7, 14.8_
  - [x]* 13.1 Tests for the landing button and the banner
    - Update `tests/landing.test.ts` only if it asserts the old placeholder (show the edit and wait for
      approval first). `tests/passport-demo.test.ts` (UI part): the landing link target equals the
      Demo_Token route; the sample page shows the banner "Demo: fictional data, resets every night." and
      a different token does not; the old "coming soon" text exists nowhere in `src/`.
    - **Validates: Requirements 14.3, 14.7, 14.8, 16.12**

- [x] 14. Staff Passport_Panel, body type and QR
  - `src/components/PassportPanel.tsx` on the vehicle screen for staff roles only: before first creation
    the lock warning text; "Create passport" (insert through the existing grant, offline-disabled with
    "You're offline."); once created, the full address, "Copy link", "Open passport", the QR (one
    `<svg role="img">`, light colour `--color-on-brand`, dark colour `--color-on-volt`, 4-module quiet
    zone), "Print sticker" with the print-only block (QR, "Scan for service history", masked plate); the
    "Passport is switched off" state without a QR; for owner and manager only, "Re-issue passport" with a
    second confirming tap, the `aria-live="polite"` result "New passport issued. The old link no longer
    works.", offline-disabled; friendly error mapping for `not_allowed`, `demo_passport_protected` ("The
    sample passport can't be changed.") and failures.
  - `Vehicles.tsx` form: the Body_Type select ("Not set", "Saloon", "SUV", "Pickup", "Hatchback"), staff
    roles only.
  - _Requirements: 9.7, 10.1 to 10.11, 11.1 to 11.3, 11.6, 11.12, 11.13, 14.11_
  - [x]* 14.1 Render tests for the panel
    - `tests/passport-panel-render.test.ts`: panel absent for a mechanic; create button and warning before
      creation; address, copy, open, QR and print after; no QR while switched off; re-issue shown to owner
      and manager only, with the confirming tap and the announcement; offline disables create and re-issue
      with the reason; the sample-passport message; the print block holds nothing but the QR, the line and
      the masked plate; Body_Type select labels and roles.
    - **Validates: Requirements 9.7, 10.1 to 10.10, 11.1 to 11.3, 11.6, 11.12, 11.13**

- [x] 15. Correction sheet and locked labels
  - `src/components/CorrectRecordSheet.tsx`, built like `VoidReadingSheet` (labelled dialog or bottom sheet,
    focus returns to the opener, 48 px controls): reason field with the 3 to 200 rule and the exact refusal
    text, corrected details prefilled from the record or a "Withdraw this record" choice, offline-disabled,
    `aria-live="polite"` "Record corrected.", friendly mapping for `reason_invalid`, `not_allowed`,
    `not_correctable`, `details_invalid` and failures.
  - `Vehicles.tsx` `ServiceHistory`: "Locked: on the vehicle passport" label on locked records, the
    management-only "Correct this record" button, and a "Corrected" label with reason, who and when for
    management on replaced or withdrawn records; show `record_locked` as "This record is on the vehicle
    passport, so it can't be edited. Use Correct this record."
  - _Requirements: 12.3, 12.4, 13.1 to 13.4, 13.15, 13.18, 13.19, 13.20_
  - [x]* 15.1 Render tests for the correction UI
    - `tests/passport-correction-render.test.ts`: action shown to owner and manager only; read-only locked
      label; reason refusal text; withdraw choice; offline disabled with the reason; announcement; corrected
      label with reason visible to management and absent for other roles; friendly error texts and no raw
      error.
    - **Validates: Requirements 12.3, 12.4, 13.1 to 13.4, 13.15, 13.18, 13.19, 13.20**

- [x] 16. Checkpoint D
  - Run `cd /Users/mohammedbakare/Projects/nineties-auto-care && npx tsc --noEmit` and `cd /Users/mohammedbakare/Projects/nineties-auto-care && npm run build`; confirm the bundle's passport assets stay
    in budget; run the full suite in the background (command in the rules, log in `/tmp`) and show the
    results.
  - **The user does the browser check by hand.** The agent starts no browser and uses no browser driver,
    Chrome DevTools Protocol, headless Chrome or screenshot tool. The agent gives the user the commands to
    start the Local_Stack and the dev server themselves (long-running, so they run them in their own
    terminal) and this checklist, then waits:
    - at 360 px width and at 200% text zoom, in Daylight and Night, with reduced motion on and off;
    - the sample passport, an invalid link, a created passport with its QR and print preview, a re-issue
      (the old link shows the invalid page), a correction, and a locked record;
    - contrast, the stamp motion (one press per stamp, none under reduced motion), and that the car
      drawings look generic.
  - Record the user's findings in the chat and fix any problem before moving on.
  - **Automatic checks (29 Dec 2026):** `npx tsc --noEmit` clean; `npm run build` passed, passport critical
    assets about 68 KB (HTML 1.35 KB, CSS 61.6 KB, one drawing 5.6 KB), under 100 KB; full suite 1328 of 1328
    passed.
  - **Manual browser check, 29 Dec 2026, local, all passed:** sample passport in Night and Daylight (unique
    record numbers, oil change latest, Orbit Crossover Two, Petrol, "Recorded by" stamp not red, lock line,
    footer); 360 px width (no sideways scroll, nothing cut off); 200% zoom (nothing cut off); invalid link;
    staff passport panel (create, QR, print preview, re-issue makes the old link invalid); correction of a
    locked record with the "Corrected" label; reduced motion.
  - **One polish item from the check:** a middle dot between the date and the mileage on each passport record
    ("19 Nov 2026 · 95,200 km"), display only (`HistoryList.tsx`). The two passport render tests that pin that
    line in `tests/passport-render.test.ts` were updated; all 415 passport tests and `tsc` pass.
  - _Requirements: 15.6, 15.8, 15.10, 15.12, 16.9, 16.15_

### Checkpoint E — Documentation

- [x] 17. Update the docs
  - `docs/design-system.md` §6: the Record_Reference, the "Corrected on" label, the stamp press motion, the
    fixed-colour QR and the hero state words; §10: the sample passport opens a real passport. Keep every
    claim verified against what was built.
  - `docs/product-spec.md` F5 and §5: the new columns, the corrections table, the correction and re-issue
    behaviour, the Demo_Passport rule; add a decision entry for "no delete guard, `service_role` can still
    delete rows", written like D47.
  - Check `src/components/Privacy.tsx` passport wording still matches what the page shows and change it only
    if it does not. Check the README proof section still matches `docs/build-evidence/` and is not
    changed by this work. Show every doc diff to the user.
  - _Requirements: 16.17, 16.18_

### Checkpoint F — Final checks

- [ ] 18. Final checkpoint
  - Run the full suite in the background and show the results. Confirm: no migration applied to the
    Preview_Environment, no deploy, no commit, no push, no new AWS service, only `uqr@0.1.3` added, no real
    data, no car brand, none of `.amplify/`, `.secrets/`, `amplify.local.json`, `.env*`, `docs/build-evidence/`, `.DS_Store`, `dist/`, `.aws-sam/`, `out.json` or `server/dist/` in `git status`. Summarise what changed,
    what the user should check, and list the follow-up steps that need their go (preview deploy of M1 to
    M5, commit and push).
  - _Requirements: 16.14, 16.15, 16.16, 16.18_

## Notes

- A parent task that has subtasks is done in the order of the task list, immediately before its first
  subtask, so the graph below lists only the subtasks and the parent tasks that have none (7, 16, 17, 18).
  Tasks 1 to 6 each pause for the user's go before their SQL or install runs; that pause is part of the
  parent task and is never skipped to keep a wave moving.
- Migrations are strictly one at a time: M1 (task 2), then M2 (task 3), M3 (task 4), M4 (task 5), M5 (task 6).
- The checkpoints (7 and 16) and the final task (18) are where the user reviews results; nothing is
  committed, pushed or deployed in any of them.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["2.1"] },
    { "id": 2, "tasks": ["3.1", "3.2", "3.3"] },
    { "id": 3, "tasks": ["4.1", "4.2"] },
    { "id": 4, "tasks": ["5.1", "5.2"] },
    { "id": 5, "tasks": ["6.1"] },
    { "id": 6, "tasks": ["7"] },
    { "id": 7, "tasks": ["8.1", "9.1", "9.2", "9.3", "9.4", "9.5", "9.6"] },
    { "id": 8, "tasks": ["10.1"] },
    { "id": 9, "tasks": ["11.1"] },
    { "id": 10, "tasks": ["12.1", "12.2"] },
    { "id": 11, "tasks": ["13.1"] },
    { "id": 12, "tasks": ["14.1", "15.1"] },
    { "id": 13, "tasks": ["16"] },
    { "id": 14, "tasks": ["17"] },
    { "id": 15, "tasks": ["18"] }
  ]
}
```

# Implementation Plan

## Overview

This plan builds Spec 3 in nine checkpoints (A through H, then J for commit and push — letter I
is skipped here to keep "J" matching Spec 2's own commit-and-push checkpoint letter, since this
spec's deploy and verification work did not split into a separate I the way Spec 2's did),
locally first against the Local_Stack, deploying
to `preview` only in the final checkpoint and only after the user says to proceed. Checkpoint A
shows both migrations' full SQL and waits for the user's explicit go-ahead before applying
either one, even locally — this gate is not skipped just because it is "only" local. Parent
tasks are the coding work; subtasks marked `[ ]*` are the property and example tests for that
unit of work — the `[ ]*` marker flags a test task for property-based-testing tooling, it does
not make the task optional. Every `[ ]*` task is required. Every command starts with
`cd ~/Projects/nineties-auto-care &&`. A manual browser check closes every checkpoint; the full
local test suite runs once at the end of every checkpoint, in addition to the related tests run
per task.

## Tasks

## Checkpoint A — Migrations (shown in full, applied only after the user's go)

- [ ] 1. Show both migrations' full SQL and wait for the user's go-ahead
  - Show the exact, final SQL of `migrations/<timestamp>_reset_demo_workshop_function.sql`
    (the `reset_demo_workshop()` function, `SECURITY DEFINER`, no `EXECUTE` grant to `public`,
    `authenticated` or `anon`) and `migrations/<timestamp>_odometer_readings_error_pct_immutable.sql`
    (the `BEFORE UPDATE` trigger blocking a change to an already-set `error_pct`), exactly as
    written in `design.md`.
  - Wait for the user's explicit go-ahead before running `local migration create` or
    `local migration apply` for either file — this applies even though the target is the
    Local_Stack, per the user's own standing rule and Requirement 11.3.
  - _Requirements: 11.3_

- [x] 2. Apply the migrations, once approved
  - `aws amplifygen3 local migration create --description "reset demo workshop function"`,
    paste the approved SQL, `local migration apply`.
  - `aws amplifygen3 local migration create --description "odometer readings error_pct immutable"`,
    paste the approved SQL, `local migration apply`.
  - `aws amplifygen3 local reset --yes` to confirm both reapply cleanly alongside all 10
    existing migrations, then `aws amplifygen3 local migration list` to confirm nothing pending.
  - _Requirements: 11.3_

- [x]* 2.1 Write example tests for the `reset_demo_workshop()` migration's catalog facts
  - Catalog checks: the function exists, is `SECURITY DEFINER`, has `search_path = ''`; no
    `EXECUTE` grant exists for `public`, `authenticated` or `anon` (query
    `information_schema.routine_privileges` and confirm it is empty for this function, for every
    role other than the function's owner).
  - _Requirements: (supports Requirement 9's design)_

- [x]* 2.2 Write example tests for the `error_pct` immutability trigger's catalog facts
  - Catalog checks: the trigger function and trigger exist, attached `before update` on
    `odometer_readings`; no existing grant, policy, column or index on `odometer_readings`
    changed (diff the table's full catalog shape against what Spec 1/2's own tests already
    assert, to prove nothing else moved).
  - _Requirements: (supports Requirement 6.3's design)_

**Checkpoint A**: Run `npm test` (the full existing suite) after both migrations are applied;
confirm every existing test still passes before any new application code is written. Browser
check: none yet (no UI change in this checkpoint) — confirmed instead by `local migration list`
showing 12 applied, 0 pending.

## Checkpoint B — Pure functions: Due_Cycle, Effective_Days_To_Due, lead-time rule

- [x] 3. `src/lib/dueCycle.ts`
  - `selectDueCycle(records: ServiceRecordRow[]): ServiceRecordRow | null` per Requirement 2:
    the non-cancelled row latest by `last_service_date` (nulls last), then `created_at`.
  - _Requirements: 2.1, 2.2, 2.3_

- [x]* 3.1 Write property test for Property 1 (Due_Cycle selection)
  - fast-check: generated sets of `service_records` rows (varying `status`,
    `last_service_date`, `created_at`); assert `selectDueCycle` matches the reference ordering.
  - _Requirements: 2.1, 14.3_

- [x] 4. `src/lib/effectiveDaysToDue.ts`
  - `estimatedCurrentMileage(lastReadingKm, kmPerDay, daysSince): number` (Requirement 3.1).
  - `effectiveDaysToDue(input): { days: number; trigger: 'date' | 'mileage' } | null` per
    Requirement 3: smaller of the date/mileage figures, `'date'` on a tie, one-sided when only
    one figure is available, `null` when neither applies.
  - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5_

- [x]* 4.1 Write property test for Property 2 (estimated current mileage arithmetic)
  - fast-check: for generated last-reading values, `km_per_day ≥ 0`, and elapsed days,
    `estimatedCurrentMileage` equals `r + km_per_day × d`.
  - _Requirements: 3.1, 14.1_

- [x]* 4.2 Write property test for Property 3 (effective days to due, whichever is smaller)
  - fast-check: generated `next_due_date`/`next_due_mileage`/`current_mileage`/`km_per_day`/
    elapsed-days combinations, including the one-sided cases (only a date figure, only a
    mileage figure, neither) and the exact-tie case (`trigger = 'date'`).
  - _Requirements: 3.2, 3.3, 3.4, 3.5, 14.1_

- [x] 5. `src/lib/leadTime.ts`
  - `LEAD_TIMES = [30, 14, 7, 0] as const`.
  - `nextLeadTimeToFire(effectiveDays, existingLeadDays): number | null` per Requirement 4:
    smallest unreached `L` with `effectiveDays ≤ L`, skip if any existing `lead_days ≤ L`, never
    back-fill a larger already-missed lead time.
  - `validateConfiguredLeadTimes(configured: number[]): number[]` per Requirement 7: throws with
    a clear message if any configured value is outside `{30, 14, 7, 0}`.
  - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 7.1, 7.2_

- [x]* 5.1 Write property test for Property 4 (smallest unreached lead time, no back-filling)
  - fast-check: generated effective-days values and sets of pre-existing `lead_days`; assert
    `nextLeadTimeToFire` matches the reference "smallest `L` with `e ≤ L`, skip if any existing
    `≤ L`" rule and never returns a larger `L` that a smaller one should have pre-empted.
  - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 14.4_

- [x]* 5.2 Write example tests for `validateConfiguredLeadTimes`
  - Fixed scenarios: `[30,14,7,0]` accepted; `[30,14,7,0,3]` and `[]` with an invalid member
    rejected with a message naming the bad value; a valid subset (e.g. `[14,0]`) accepted.
  - _Requirements: 7.1, 7.2_

- [x]* 5.3 Write the specific no-back-fill example test
  - Fixed scenario: a Due_Cycle already past 30 and 14 days with no reminder created for either
    (simulating a run the job missed), now at 7 days; assert the job creates only the 7-day
    reminder, never a 30- or 14-day one.
  - _Requirements: 4.4, 14.4_

**Checkpoint B**: Run `npm test`. Browser check: none (pure functions only, no UI or backend
call yet) — confirmed instead by the property/example tests above all passing.

## Checkpoint C — Pure functions: km/day tiers, estimate error

- [x] 6. `src/lib/kmPerDayTiers.ts` (extends `src/lib/kmPerDay.ts`, tier-3 constants unchanged)
  - `hasEnoughOwnHistory(readings): boolean` per Requirement 5.1: at least 2 confirmed readings
    at least 14 days apart (earliest and latest, if more than 2 exist).
  - `tier1Rate(readings): number | null`.
  - `clampTier1Rate(rate): number | null` per Requirement 5.2: `null` for `rate < 0` or
    `rate > 1000`, unchanged otherwise.
  - `workshopAverageRate(vehiclesOfSameUse): number | null` per Requirement 5: the mean of every
    tier-1-eligible vehicle's own rate, `null` unless at least 5 such vehicles qualify.
  - `resolveKmPerDayTier(...): { value: number; source: 'own_history' | 'workshop_average' | 'default' }`.
  - _Requirements: 5.1, 5.2, 5.3_

- [x]* 6.1 Write property test for Property 5 (tier-1 eligibility and clamp)
  - fast-check: generated reading sequences (count, day-gaps, computed rate), including the
    exact 14-day boundary (14 days apart passes, 13 does not) and the 0/1000 clamp boundaries.
  - _Requirements: 5.1, 5.2, 14.2_

- [x]* 6.2 Write property test for Property 6 (three-tier fallback selection)
  - fast-check: generated per-workshop vehicle sets sharing one `vehicle_use`, including the
    exact 5-vehicle boundary (5 tier-1-eligible vehicles → `workshop_average` applies; 4 → it
    does not) and confirming the `default` tier matches `src/lib/kmPerDay.ts`'s constant.
  - _Requirements: 5.3, 14.2_

- [x] 7. `src/lib/estimateError.ts`
  - `estimateErrorPct(r1, r2, kmPerDayBeforeRun): number` per Requirement 6.1's exact formula.
  - _Requirements: 6.1_

- [x]* 7.1 Write property test for Property 7 (estimate error formula)
  - fast-check: generated confirmed reading pairs `(R1, R2)` and `km_per_day_before_run ≥ 0`;
    assert the formula matches the reference calculation exactly.
  - _Requirements: 6.1, 14.8_

**Checkpoint C**: Run `npm test`. Browser check: none (pure functions only) — confirmed instead
by the property tests above.

## Checkpoint D — Lambda scaffold and `reset_demo_workshop()` tests (no Lambda deploy yet)

- [x] 8. Scaffold `functions/daily-reminder-job/` and `functions/template.yaml`
  - `functions/daily-reminder-job/index.mjs` (the handler shape from `design.md`, importing
    `src/lib/dueCycle.ts`, `effectiveDaysToDue.ts`, `leadTime.ts`, `kmPerDayTiers.ts`,
    `estimateError.ts` unchanged) and its own `package.json`
    (`@aws-amplifygen3/backend-client-js`, `@aws-sdk/credential-providers`).
  - `functions/template.yaml` exactly as `design.md` specifies: `BuildMethod: esbuild`,
    `nodejs22.x`, `arm64`, the `amplifygen3:Connect`-only policy, the `ScheduleV2` event with
    `cron(0 2 * * ? *)` and `ScheduleExpressionTimezone: Africa/Lagos`.
  - Do not run `sam build` or `sam deploy` in this task — scaffolding only, verified with
    `sam validate --lint` locally (no AWS call).
  - _Requirements: 1.1, 1.2, 1.4, 1.6, 1.7_

- [x]* 8.1 Write the required tests for `reset_demo_workshop()` (against the Local_Stack)
  - **Who can call it:** `service_role` executes `reset_demo_workshop()` successfully;
    `authenticated` (a real owner/manager of a real workshop), `anon`, and the Demo_User's own
    signed-in client each get `42501 permission denied` attempting
    `rpc('reset_demo_workshop')`.
  - **Consent rows are deleted correctly:** seed a Demo_Workshop with a `given` and a
    `withdrawn` `consents` row for the same customer (the Amaka case); call
    `reset_demo_workshop()` as `service_role`; assert the old rows are gone and the reseeded
    ones match the documented state.
  - **Atomicity under a forced failure:** install a temporary, test-only `before insert` trigger
    on `service_costs` that raises for one specific `invoice_reference`; call
    `reset_demo_workshop()`; assert the Demo_Workshop's data is completely unchanged from
    before the call (the transaction rolled back); remove the temporary trigger afterward, pass
    or fail.
  - **Other workshops untouched:** seed a non-demo workshop (customers, vehicles, service
    records, consents) alongside the Demo_Workshop; call `reset_demo_workshop()`; assert the
    non-demo workshop's every row, in every column, is byte-for-byte unchanged.
  - _Requirements: 9.3, 9.4, 9.5, 14.7_

- [x] 9. Rewrite `seed-demo-workshop.sql` to call `reset_demo_workshop()`
  - Replace the file's own `insert` statements with `select public.reset_demo_workshop();` and
    the updated header comment, exactly as `design.md` shows.
  - _Requirements: 9.3, 9.5_

- [x]* 9.1 Write the example test proving the file and the function agree
  - Run the rewritten `seed-demo-workshop.sql` via `aws amplifygen3 local backend seed --file
    seed-demo-workshop.sql`; assert the resulting Demo_Workshop state matches calling
    `reset_demo_workshop()` directly via `rpc()` — one source of truth, exercised both ways.
  - _Requirements: 9.3, 9.5_

**Checkpoint D**: Run `npm test`. Browser check: sign in as a real (non-demo) owner/manager
account and confirm their own workshop's data is visibly unaffected; separately click "Try the
live demo", confirm the Demo Workshop still looks correct after `seed-demo-workshop.sql`'s
rewrite (same visible state as before the rewrite).
- [x] **Browser check D done** (14 Dec, manual browser check, localhost): "Try the live demo" signs in and shows the banner; the Demo Workshop shows 12 customers; Amaka's service-reminders consent is withdrawn; due dates are relative to today; no console errors.

## Checkpoint E — Lambda orchestration: demo reset step, wired into the handler

- [x] 10. `runDemoReset(admin, env)` in the handler
  - Calls `admin.rpc('reset_demo_workshop')` only when `RESET_TARGET_ENV` names the environment
    this invocation is deployed against (always true in practice, per `design.md`'s per-stack
    model) — no cross-environment branching inside the function body.
  - Does not touch the Demo_User's password in either direction (dropped per `design.md`'s
    "Password restore" finding).
  - _Requirements: 9.1, 9.2, 9.6, 9.7, 9.8_

- [x]* 10.1 Write an integration example test for `runDemoReset` end to end
  - Invoke the handler's demo-reset step directly (not the full handler) against the
    Local_Stack; assert it produces the same result as calling `reset_demo_workshop()` directly.
  - _Requirements: 9.1, 9.2_

**Checkpoint E**: Run `npm test`. Browser check: click "Try the live demo" again; confirm the
containment properties from Spec 2 (demo banner, settings hidden, isolation from other
workshops) still hold with the new reset step wired in.
- [x] **Browser check E done** (14 Dec, manual browser check, localhost): same result as D with the reset step wired in; banner, demo sign-in and Demo Workshop state hold; no console errors.

## Checkpoint F — Lambda orchestration: error_pct, km/day, reminders

- [x] 11. `writeEstimateErrors(admin, kmPerDaySnapshot)` and `loadKmPerDaySnapshot(admin)`
  - `loadKmPerDaySnapshot`: one query reading every vehicle's current `km_per_day`, taken before
    any recomputation in this run.
  - `writeEstimateErrors`: for every vehicle with a previously confirmed reading R1 and a newer
    confirmed reading R2 with `error_pct` still null, compute and write `error_pct` using the
    snapshot's value for that vehicle, per `src/lib/estimateError.ts`.
  - _Requirements: 6.1, 6.2, 6.3, 6.4_

- [x] 12. `recomputeKmPerDay(admin)`
  - For every vehicle, resolve its tier via `src/lib/kmPerDayTiers.ts` and update
    `vehicles.km_per_day`/`km_per_day_source` only when the resolved tier differs from what is
    stored.
  - _Requirements: 5.1, 5.2, 5.3_

- [x] 13. `createReminders(admin)`
  - One query selecting every vehicle's current Due_Cycle (`distinct on` per `design.md`); for
    each, fetch its latest confirmed reading, `km_per_day`, and the owning customer's current
    `service_reminders` consent; compute `effectiveDaysToDue` and `nextLeadTimeToFire`; insert a
    `queued` reminder only where consent is given and a lead-time result exists.
  - _Requirements: 2.1, 2.2, 2.3, 3.1, 3.2, 3.3, 3.4, 3.5, 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7_

- [x] 14. Wire all four steps into the handler, in order
  - `handler()`: `runDemoReset` → `loadKmPerDaySnapshot` + `writeEstimateErrors` →
    `recomputeKmPerDay` → `createReminders`, exactly as `design.md`'s pseudocode shows.
  - _Requirements: 9.7_

- [x]* 14.1 Write the `error_pct`-before-km/day ordering example test
  - Seed a reading that would also trigger a `km_per_day` tier change in the same run; run the
    full handler once against the Local_Stack; assert the stored `error_pct` matches the
    pre-run rate, not the post-run recomputed one.
  - _Requirements: 6.2, 14.9_

- [x]* 14.2 Write the consent-gating example test
  - A consent-withdrawn customer and a never-consented customer, across all four lead times;
    assert zero reminders created either way.
  - _Requirements: 4.6, 14.6_

- [x]* 14.3 Write the full-handler idempotency example test
  - Run the full handler twice against the same seeded Local_Stack data with no new data in
    between; diff every affected table's full contents before and after the second run; assert
    no difference.
  - _Requirements: 6 (job-level), 8.1, 8.2, 14.5_

- [x]* 14.4 Write the new-Due_Cycle-independence example test
  - Seed a vehicle with a completed Due_Cycle and an existing lead-0 reminder; create a new
    `service_records` row (a new Due_Cycle); run the handler; assert a new reminder is created
    at the appropriate lead for the new cycle despite the old cycle's own lead-0 reminder.
  - _Requirements: 8.2_

- [x]* 14.5 Write the `error_pct` immutability example test
  - Attempt a `service_role` UPDATE of an already-set `error_pct`; assert it is rejected with
    the trigger's own message.
  - _Requirements: 6.3_

**Checkpoint F**: Run `npm test` (the full suite, now including every property and example test
above). Browser check: with the Local_Stack running, invoke the handler once by hand (a small
local script calling it directly, not `sam local invoke`, since no Lambda build exists yet);
sign in to the app and confirm a vehicle's due-status badge and the mechanic/customer views
reflect the newly created reminders and any recomputed `km_per_day` correctly.
- [x] **Browser check F done (method changed by the user, 14 Dec)**: the Today screen has no reminders queue yet, so instead of a badge look, the handler was run once by hand locally, scoped to the Demo Workshop (`scripts/run-job-local.mjs --workshop d0000000-0000-4000-9000-000000000001`), after fix migration `20261214160914_reset_demo_workshop_fk_order.sql`. Demo reset succeeded; Demo Workshop reminders by lead time: 30 days: 1 (mileage), 7 days: 1 (date), 0 days: 6 (2 date, 4 mileage), 8 total; Amaka (consent withdrawn): 0; other workshops unchanged.

## Checkpoint G — Documentation

- [x] 15. Build diary entries
  - Add to `docs/build-diary.md`: the atomic-demo-reset fix (why raw SQL over the Data API does
    not work, and the `reset_demo_workshop()` function); the password-restore IAM finding and
    D29's withdrawal; the Basic-plan pause-prevention honesty note and the one-time verification
    task (Checkpoint H); the `consents` deletion finding (append-only is a grant restriction on
    `authenticated`/`anon`, not an absolute, and `service_role`/`SECURITY DEFINER` already relied
    on this in Spec 1's own test cleanup).
  - _Requirements: (documentation)_

**Checkpoint G**: User reviews the documentation addition before deployment. No browser check
(documentation only).

## Checkpoint H — Deploy to preview (after the user's go)

- [x] 16. Deploy the two approved migrations to preview
  - Confirm `aws sts get-caller-identity --profile nineties-comp` matches the documented account
    before any deploying command.
  - Wait for the user's go-ahead, separate from Checkpoint A's local go-ahead — deploying the
    same approved SQL to preview is its own gate.
  - `npm run deploy:preview` — the frontend's own deploy path (Spec 2) is what actually applies
    pending migrations to preview, exactly as Spec 2's Checkpoint I established; there is no
    separate "apply migration to preview" command.
  - `aws amplifygen3 migration list --env preview --profile nineties-comp --region eu-west-1` —
    confirm **13 applied, 0 pending** (the 10 already on preview plus these 3, including the 14 Dec delete-order fix).
  - **The Lambda must never run against preview before this task completes** — `reset_demo_workshop()`
    does not exist on preview until these migrations are applied, so task 17 (deploying the
    Lambda stack) does not start until `migration list --env preview` shows 13/0 here.
  - _Requirements: 11.3, 11.4_

- [x] 17. Check SAM prerequisites, then deploy the Lambda stack
  - `sam --version` — if AWS SAM CLI is not installed, report this to the user and stop; do not
    install it without asking first.
  - Confirm `aws sts get-caller-identity --profile nineties-comp` matches the documented account
    before any deploying command (repeated here since task 16 may have run in an earlier
    session).
  - `aws amplifygen3 backend info -e preview --profile nineties-comp --region eu-west-1 --output json`,
    note `BackendUrl` and `BranchArn`.
  - `npm run deploy:job:preview` — the only supported deploy (changed 14 Dec): account check,
    `backend info` for `BackendUrl`/`BranchArn`, `npm run build:job` (pre-bundle), a check that no
    `.secrets/` value is in the bundle, `sam validate --lint`, then `sam deploy --template-file
    template.yaml --stack-name nineties-auto-care-functions-preview --resolve-s3 --capabilities
    CAPABILITY_IAM --no-confirm-changeset --no-fail-on-empty-changeset --profile nineties-comp
    --region eu-west-1 --parameter-overrides BackendUrl=… BranchArn=… ResetTargetEnv=preview`.
    No `sam build`: SAM's esbuild step cannot reach `src/lib/`. Preview only; no production stack.
  - Confirm the generated `ScheduleV2` IAM role's policy permits `lambda:InvokeFunction` on only
    this function's ARN (read it back from the deployed stack, do not assume SAM's default) —
    `aws cloudformation describe-stack-resources --stack-name
    nineties-auto-care-functions-preview --profile nineties-comp --region eu-west-1`, then
    inspect the generated role.
  - _Requirements: 1.4, 11.4, 11.5_

- [x] 18. Extend the uptime workflow
  - Add `.github/scripts/demo-login-health-check.mjs` exactly as `design.md` shows (sign in,
    sign out, never log the password value itself).
  - Add the new step to `.github/workflows/uptime.yml`, after the existing site-200 check.
  - Set the GitHub Actions encrypted secret `DEMO_PASSWORD` (`gh secret set DEMO_PASSWORD`),
    reading the value from `.secrets/demo-password` locally — never typed or echoed into chat.
  - Confirm `vars.BACKEND_URL`/`vars.PUBLISHABLE_KEY` repository variables exist (add them via
    `gh variable set` if not, using the same preview values `backend info` returned above).
  - _Requirements: 11.1, 11.2, 11.3, 11.4_

- [x] 19. Run the job once by hand, then verify by log, not by UI
  - `aws lambda invoke --function-name <FunctionName output> --profile nineties-comp --region
    eu-west-1 --cli-binary-format raw-in-base64-out --payload '{}' out.json && cat out.json` —
    confirm a clean run with no error. (`out.json` is gitignored; delete it once inspected.)
  - `aws logs tail /aws/lambda/<FunctionName> --profile nineties-comp --region eu-west-1 --since
    10m` — confirm the four steps ran in order with no unexpected error.
  - **Browser/data check, since reminders have no UI until Spec 4**: run a `service_role` count
    query grouped by `lead_days` for the Demo_Workshop's own `reminders` rows (for example
    `aws amplifygen3 db query --env preview --profile nineties-comp --region eu-west-1 "select
    lead_days, count(*) from public.reminders where workshop_id =
    'd0000000-0000-4000-9000-000000000001' group by lead_days order by lead_days"`) and show the
    output; separately, open the live preview app in Chrome, click "Try the live demo", and
    confirm the Demo Workshop's customer/vehicle data looks freshly reset (matching
    `seed-demo-workshop.sql`'s documented state) — this is the checkpoint's own browser check,
    replacing a reminders-UI check that does not exist yet.
  - _Requirements: (verification, supports Requirement 1 and 9)_
  - **Done 14 Dec, manual browser check** on preview: the demo signs in, it is freshly reset (12 customers, Amaka's consent withdrawn), no console errors. Invoke returned 200 with no FunctionError; Demo Workshop reminders 30: 1, 7: 1, 0: 6 (8 total), Amaka 0.

- [x] 20. Post-deploy `Last used` verification — from the real scheduled run, not the manual invoke
  - **Wait for the Scheduled_Trigger's first real 02:00 Africa/Lagos run on preview.** The
    evidence must come from that run, not from task 19's manual invoke (which only proves the
    code works, not that the schedule itself fires and that traffic registers as "use" on its
    own clock). The user will prompt for this task the next day.
  - Once that run has happened, run `aws amplifygen3 app get --app nineties-auto-care --profile
    nineties-comp --region eu-west-1 --output json` and confirm `Backend.DatabaseUsage.Last used`
    moved to a timestamp consistent with 02:00 Africa/Lagos (01:00 UTC) that day.
  - Report the result plainly either way — this is the evidence Requirement 12 asks for, not an
    assumption.
  - _Requirements: 12.1, 12.2_
  - **Done 15 Dec, evidence changed with the user's agreement:** the first scheduled run fired at
    01:00:16 UTC (02:00 Africa/Lagos), request `296b2091-1049-44d3-a20d-163fbe6fbda5`, the only
    invocation after the two manual ones at 18:50 and 19:09 UTC on 14 Dec; no manual invoke was
    made around 01:00. Its four log lines: `demo_reset` ok (preview); `error_pct` written 10;
    `km_per_day` updated 15, unchanged 10; `reminders` created 8, noConsent 6, notDue 9, failed 0
    on every step. `Backend.DatabaseUsage.LastUsedAt` read 2026-12-15T01:00:26Z.
  - **What keeps the backend active:** the uptime workflow's demo sign-in every 15 minutes, not the
    nightly job. `LastUsedAt` already moved every 15 minutes before the job's first scheduled run
    (00:40 and 00:45 UTC), so a `LastUsedAt` near 01:00 cannot show on its own that the job's
    traffic counts as use; the sign-in traffic alone prevents the Basic-plan 7-day pause.

**Checkpoint H**: Deploy only after the user says to proceed, at each of tasks 16 and 17
separately. Verified by: the `service_role` count query's output (task 19), a Chrome check that
the demo looks freshly reset (task 19), and the real scheduled run's `Last used` evidence
(task 20, the next day).
- [x] **Checkpoint H closed (14 Dec)** for tasks 16 to 19: 13/0 migrations on preview, Lambda stack deployed, manual invoke clean, manual browser check passed. Task 20 stays open until the first scheduled 02:00 Africa/Lagos run.

## Checkpoint J — Commit and push

- [x] 21. Commit and push
  - Show the user `git status` and the full list of files that will be committed, before
    staging anything. This list includes the `data-foundation` spec's `tasks.md` tracker update
    (the 40 tasks reconciled to `completed` earlier this session, left uncommitted on purpose
    until now, per the user's own instruction).
  - Confirm, and show the user confirmation of, each of: `dist/`, `.aws-sam/`, and `out.json`
    are git-ignored (added to `.gitignore` in this checkpoint); `.secrets/` is not in the file
    list; a repo-wide search for the literal demo password string returns zero matches across
    every file that would be committed; the AWS account number appears nowhere; no
    `docs/build-evidence/`, `.amplify/`, `.env*` or `.DS_Store`.
  - Re-run every one of those checks with `git grep` against the actual commit (`HEAD`) before
    `git push`, exactly as Spec 2's Checkpoint J did a second time before pushing — not only
    against the working tree before `git commit`.
  - Show the user the exact commit message.
  - Wait for the user's go-ahead before running `git commit`.
  - Wait for the user's go-ahead again before running `git push`.
  - _Requirements: (delivery hygiene, matching Spec 2's Checkpoint J commit/push process)_

**Checkpoint J**: This is the last task; no further checkpoint follows.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1"] },
    { "id": 1, "tasks": ["2.1", "2.2"] },
    { "id": 2, "tasks": ["3.1"] },
    { "id": 3, "tasks": ["4.1", "4.2"] },
    { "id": 4, "tasks": ["5.1", "5.2", "5.3"] },
    { "id": 5, "tasks": ["6.1", "6.2"] },
    { "id": 6, "tasks": ["7.1"] },
    { "id": 7, "tasks": ["8.1"] },
    { "id": 8, "tasks": ["9.1"] },
    { "id": 9, "tasks": ["10.1"] },
    { "id": 10, "tasks": ["11"] },
    { "id": 11, "tasks": ["12"] },
    { "id": 12, "tasks": ["13"] },
    { "id": 13, "tasks": ["14.1", "14.2", "14.3", "14.4", "14.5"] },
    { "id": 14, "tasks": ["15"] },
    { "id": 15, "tasks": ["16"] },
    { "id": 16, "tasks": ["17"] },
    { "id": 17, "tasks": ["18"] },
    { "id": 18, "tasks": ["19"] },
    { "id": 19, "tasks": ["20"] },
    { "id": 20, "tasks": ["21"] }
  ]
}
```

## Notes

- Every AWS-touching command uses `--profile nineties-comp --region eu-west-1`, with
  `aws sts get-caller-identity` confirming the account first, per the project's steering rules.
- No Spec 1 or Spec 2 migration file is edited anywhere in this plan. Tasks 1–2 are new files,
  shown in full and approved before either is applied, even locally.
- The `[ ]*` marker flags a property/example test task for PBT tooling; it does not make the
  task optional.
- Checkpoints A–G are gates: nothing in Checkpoint H (deployment) starts until every task
  through Checkpoint G is complete, tested and reviewed. Checkpoint J (commit and push) does not
  start until Checkpoint H's tasks 16 and 17 have each separately received the user's go-ahead
  and task 19's verification output has been shown; task 20 (the next-day `Last used` check) may
  land in the same commit as everything else, or its own small follow-up commit, at the user's
  preference when that day comes.
- Checkpoint H deploys to `preview` only, and only after the user explicitly says to proceed.
  No task in this plan ever deploys to `production` or adds an AWS service beyond Amplify, the
  Amplify Bedrock integration, this one Lambda function and this one EventBridge Scheduler
  schedule. D29 (Parameter Store) is withdrawn and is not built anywhere in this plan.
- `npm run deploy:preview` (the frontend's own deploy path, Spec 2) **is** re-run once in this
  spec (task 16), specifically because it is also the only way to apply this spec's two
  migrations to preview — there is no frontend code change in this plan, but the deploy command
  is still what the Amplify Gen 3 skill documents as the migration-application mechanism.
- `.gitignore` gains `.aws-sam/` and `out.json` in this spec, alongside the existing entries, so
  AWS SAM's own build output and the manual-invoke scratch file from task 19 are never staged.
- Every `sam`, `aws lambda` and `aws logs` command in this plan carries `--profile nineties-comp
  --region eu-west-1` explicitly, matching every other AWS command in the project.

## Go-live gate
- [ ] 22. Upgrade the nightly job's Lambda runtime before real client production
  - Go-live gate (before real client production, no later than 30 Apr 2027; not before competition submission): upgrade the nightly job's Lambda runtime nodejs22.x → nodejs24.x. Steps: update Runtime in functions/template.yaml; change the esbuild target node22 → node24 in build:job and scripts/build-api.mjs; bump the uptime workflow to Node 24; run the full test suite; deploy with npm run deploy:job:preview; check one scheduled run in CloudWatch. The handler is already async. The /api server already runs on Node.js 24.

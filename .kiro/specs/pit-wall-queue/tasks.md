# Implementation Plan

## Overview

This plan builds Spec 4a in nine checkpoints (A to H, then J for commit and push, matching Spec 2
and Spec 3's letters), locally first against the Local_Stack, deploying to `preview` only in
Checkpoint H and only after the user says to proceed.

- Checkpoint A shows each of the four migrations' final file and waits for the user's explicit
  go-ahead before applying it, even locally.
- Parent tasks are the coding work; subtasks marked `[ ]*` are the property, example and
  integration tests for that unit. The `[ ]*` marker flags a test task for property-based-testing
  tooling; it does not make the task optional. Every `[ ]*` task is required.
- Every command starts with `cd ~/Projects/nineties-auto-care &&`. Environment variables for a
  preview run are passed inline on that one command, never exported into the shell.
- The related tests run after each task; the full local suite (`npm test`) runs at the end of every
  checkpoint. A manual browser check closes every checkpoint that changes the UI.
- No existing test is edited except the five listed in `design.md` ("Existing tests this spec
  changes"), and the last two only after the user approves them.
- No new npm package, no new AWS service, no Lambda change.

## Checkpoint A — Migrations (each final file shown, applied only after the user's go)

- [x] 1. Create the four migration files and show each one
  - `aws amplifygen3 local migration create --description "reminders returned on service"` (M1),
    `"reminders send and book rules"` (M2), `"reset demo workshop history"` (M3) and
    `"reminders audit log"` (M4), in that order. Check each printed path is inside
    `~/Projects/nineties-auto-care` before writing anything.
  - M1, M2 and M4: copy the SQL verbatim from `design.md` and prove it with `diff`.
  - M3: copy the body of the applied `reset_demo_workshop()` from
    `migrations/20261214160914_reset_demo_workshop_fk_order.sql`, insert the `design.md` block
    immediately before the final `end;`, repeat the two `revoke` statements, then show a `diff`
    against the applied file proving the block (and the header comment) are the only differences.
  - Show each final file to the user. Do not run `local migration apply` until the user approves
    all four (M4 also needs its first approval, per `design.md` open question 1).
  - _Requirements: 10.1–10.5, 6.3, 6.3a, 6.5, 8.5, 16.1–16.4, 17.2, 19.1–19.4_

- [x] 2. Apply, reset and reseed locally, once approved
  - `aws amplifygen3 local migration apply`, then `aws amplifygen3 local reset --yes` to prove all
    17 migrations replay cleanly.
  - After the reset, follow the build diary's local reset checklist: recreate `demo@example.com`
    and `owner-local@example.com` from `.secrets/`, create the five `@example.com` staff users with
    random, never-printed passwords, then reload `seed.sql` and `seed-demo-workshop.sql`.
  - `aws amplifygen3 local migration list` shows 17 applied, 0 pending.
  - _Requirements: 17.2_
  - **15 Dec:** applied (17 applied, 0 pending); the reset waited until deletes were allowed.
  - **15 Dec, later:** M5 (booking rule on transition) and M6 (recent demo readings) added. `local
    reset --yes` replayed all 19 migrations cleanly; demo@ and owner-local@ recreated from
    `.secrets/`, the five staff users with random passwords; `seed.sql` and
    `seed-demo-workshop.sql` reloaded; one scoped demo job run clean; `migration list` 19 applied,
    0 pending; full suite 521/521.

- [x]* 2.1 Catalog tests for the new functions and triggers
  - M1, M2: the functions exist in `private`, are `SECURITY INVOKER` with `search_path = ''`, have
    no `EXECUTE` for `public`; the triggers are attached with the right timing and events
    (`AFTER INSERT OR UPDATE OF status` on `service_records`; `BEFORE UPDATE` on `reminders`).
  - M4: `reminders_write_audit_log` calls `private.write_audit_log()`, `AFTER INSERT OR UPDATE OR
    DELETE`; `private.write_audit_log()` is byte-for-byte unchanged.
  - No grant or policy on `reminders`, `service_records`, `customers`, `consents` or `audit_log`
    changed (compare against Spec 1's own catalog assertions).
  - _Requirements: 14.5, 17.2, 19.1_

- [x]* 2.2 Integration tests for M2 (send and book rules)
  - Every case listed under "M2" in `design.md`'s testing strategy, including latest-wins
    re-consent, SMS consent with an SMS send (`reminder_channel_not_supported`), and booking, marking
    lost and reopening a reminder sent before consent was withdrawn.
  - _Requirements: 6.3, 6.3a, 6.5, 6.6, 8.5_

- [x]* 2.3 Integration tests for M1 (returned)
  - Every case listed under "M1" in `design.md`'s testing strategy, including `record_service`,
    a direct insert, a backdated record, a non-completed status, `scheduled` → `completed`, and
    other vehicles and workshops left unchanged.
  - _Requirements: 10.1–10.5_

- [x]* 2.4 Integration tests for M4 (audit)
  - Every case listed under "M4" in `design.md`'s testing strategy.
  - _Requirements: 19.1–19.4_

- [x] 2.5 Make the approved existing-test changes
  - `tests/migration-0005.properties.test.ts` Property 12 (Spec 1), `tests/reset-demo-workshop.test.ts`
    (Spec 3): exactly as `design.md` describes.
  - `tests/migration-0007.test.ts` (Spec 1, `AUDITED` gains `reminders`): only once the user has
    approved it.
  - _Requirements: 17.4_

**Checkpoint A**: Run `npm test`; every test passes. `local migration list` shows 17 applied, 0
pending. No browser check (no UI change yet).

## Checkpoint B — Pure functions

- [x] 3. Shared date formatter (`src/lib/display.ts`)
  - Rewrite `formatDisplayDate` without `Intl` (fixed month names), add `formatLagosDateTime` and
    `formatLagosHeaderDate`, per `design.md`. Switch `src/components/Header.tsx` to
    `formatLagosHeaderDate`.
  - `tests/vehicles-history.test.ts` ("1 Sept" → "1 Sep"): only once the user has approved it.
  - _Requirements: 20.1–20.5_
  - **15 Dec:** `display.ts` and the approved `vehicles-history.test.ts` change are done. Switching `Header.tsx` (a component) moved to task 9, because that day's instructions allowed no component changes.

- [x]* 3.1 Property and example tests for the date formatter
  - Property 13. Examples: "18 Dec 2026", "1 Sep 2026", "Thu 18 Dec, 10:00", "Mon 15 Dec 2026",
    a timestamp at 23:30 UTC that is the next day in Lagos, "no date" for null and garbage.
  - A source test: no file in `src/components` calls `Intl.DateTimeFormat` or `toLocaleDateString` (moved to task 9.1 with the `Header.tsx` switch).
  - _Requirements: 20.1–20.5, 18.6_

- [x] 4. `src/lib/pitWall.ts`
  - `buildPitWall`, `cycleStatus`, `isLostToFollowUp`, `sortRows`, `rankRows`, `countByStatus`,
    `rateForEstimate`, the reason and delta strings, per `design.md`.
  - _Requirements: 1.1–1.4, 2.1–2.7, 3.1–3.6, 4.1–4.3, 9.6, 11.1–11.3_

- [x]* 4.1 Property tests for the queue rules
  - Properties 1, 2, 3, 4, 5, 12 and 14, at 100 runs or more.
  - Examples: every reason string in `design.md`'s table, "1 car needs action today", a booked
    cycle with a newer queued 0-day reminder still shows Booked, a cycle with no date and no
    mileage figure.
  - _Requirements: 1.1–1.4, 2.1–2.6, 3.1–3.6, 9.6, 11.1–11.2, 18.1_

- [x] 5. `src/lib/whatsappMessage.ts`
  - `buildReminderMessage`, `buildWaMeUrl`, `MILEAGE_SENTENCE`, per `design.md`, using the shared
    date formatter.
  - _Requirements: 5.2–5.6_

- [x]* 5.1 Property tests for the message and link
  - Properties 6, 7 and 8. Examples for each of the four message cases, a one-word name and a
    missing model.
  - _Requirements: 5.2–5.6, 18.1_

- [x] 6. `src/lib/workshopHealth.ts`
  - `returnRate` and `mileageAccuracy`, per `design.md`.
  - _Requirements: 12.1–12.4_

- [x]* 6.1 Property tests for the health numbers
  - Properties 9 and 10, including the exact 3-cycle and 3-reading boundaries and readings exactly
    30 days old.
  - _Requirements: 12.1–12.4, 18.1_

- [x] 7. `src/lib/bookingTime.ts`
  - `toLagosTimestamp` and `validateBooking`, per `design.md`.
  - _Requirements: 8.2–8.4_

- [x]* 7.1 Property tests for booking time
  - Property 11, plus "Choose a day for the booking." and "Choose a time from now onwards."
  - _Requirements: 8.2–8.4, 18.1_

**Checkpoint B**: Run `npm test`. No browser check (pure functions only), apart from a glance at a
vehicle page to confirm "Sep" now reads the same as "Dec".

## Checkpoint C — Data layer

- [x] 8. `src/pitWall.ts`
  - `loadPitWall` (the 7 paged reads in `design.md`, filtered by workshop, nothing else read),
    `readWhatsAppConsent`, and the write helpers: `markSent`, `book`, `markLost`, `reopen` and
    `bookLost` (reopen then book). Early return for a mechanic.
  - Map backend errors to the plain messages in `design.md`'s error table; never surface raw text.
  - _Requirements: 1.5, 6.1, 7.1–7.2, 8.4, 8.6, 8.8–8.9, 9.2, 9.5, 13.7, 14.2–14.3_

- [x]* 8.1 Integration tests for the data layer
  - Against a seeded test workshop: the loaded rows become the expected statuses through
    `buildPitWall`.
  - Each write helper does exactly the update in `design.md`'s table. Mark lost then Reopen leaves
    every Cycle_Reminder `pending`; booking a marked-lost row leaves it `pending` and booked.
  - A source check: `src/pitWall.ts` never names `service_costs`, `phone_e164`, `email`, `address`,
    `notes`, `vin` or `technician`.
  - _Requirements: 1.5, 8.8, 9.2, 9.5, 14.3, 18.5_

- [x]* 8.2 Mechanic boundary tests
  - A mechanic's client reads zero reminders, customers, consents and replies with the Pit Wall's
    exact queries, and its reminder update affects zero rows; `loadPitWall` returns early for the
    mechanic role without issuing those reads.
  - _Requirements: 14.2, 14.4, 18.2_

**Checkpoint C**: Run `npm test`. No browser check (no screen yet).

## Checkpoint D — Pit Wall screen, strips and states

- [x] 9. `PitWallScreen`, `RaceControlStrip`, `ReminderRow`, `WorkshopHealthStrip`, `OfflineBanner`,
  `ChatIcon`, status chips
  - Replace `Home.tsx` at `#/app`; redirect a mechanic to `#/mechanic` in `App.tsx`.
  - Ranks, filters with counts, the collapsed Lost group, the "Getting started" and "No cars need
    action today" states, loading and error states, the offline banner and disabled actions,
    "Figures from fictional demo data" in a Demo_Session, and the definitions on tap.
  - Inline Lucide SVGs only, `stroke="currentColor"`, design-system tokens only, Daylight and Night.
  - `tests/home.test.ts` (Spec 2): replace the placeholder test, as approved.
  - Switch `src/components/Header.tsx` to `formatLagosHeaderDate` (moved here from task 3), and add the source test that no `src/components` file calls `Intl.DateTimeFormat` or `toLocaleDateString` for a date.
  - _Requirements: 2.7, 3.4–3.7, 4.1–4.8, 12.1–12.9, 13.1–13.6, 14.1, 15.1–15.8_

- [x]* 9.1 Rendering tests
  - Every row has an icon, a text label and a rank; no `<img>`; the chat icon is stroke-only
    `currentColor` with no `fill` colour; no design-system "Never use" term; no brand name; each
    empty, loading, error and offline state's exact text; the Health strip's "came back for a
    service" wording and the absence of trend arrows and causal wording ("thanks to", "won back").
  - _Requirements: 4.7–4.8, 5.8, 12.1, 12.5–12.9, 13.1–13.5, 18.3_

**Checkpoint D**: Run `npm test`. Browser check (local): sign in as `owner-local@example.com` and as
the demo user; check the queue at a 360px viewport and on desktop, in Daylight and Night, at 200%
text zoom, by keyboard only, and with the network switched off; sign in as a mechanic and confirm
`#/app` goes to `#/mechanic`. Browser check D done (15 Dec, manual browser check, localhost).

## Checkpoint E — Send, Book, Mark lost, Reopen

- [x] 10. `SendSheet`
  - Fresh consent read on open; the disabled states and reasons (no WhatsApp number, no consent,
    offline); `markSent` then `window.location.assign(waMeUrl)`; the "Open WhatsApp" fallback;
    focus return; the `aria-live` announcement.
  - _Requirements: 5.1, 5.6–5.8, 6.1–6.2, 6.4, 7.1–7.4, 13.6, 15.5–15.6_

- [x] 11. `BookSheet`, Mark lost (two-tap), Reopen
  - Date and time inputs at 48px; validation messages; `book`, `bookLost`, `markLost`, `reopen`;
    "Change booking"; the rules for where each action appears.
  - _Requirements: 4.5–4.6, 8.1–8.9, 9.1–9.7, 13.6–13.7_

- [x]* 11.1 Rendering and interaction tests
  - The sheets are labelled dialogs; Send is disabled with the exact reason for each case; Mark
    lost needs a second tap; Reopen appears only on a marked-lost row and never on a "No response"
    row; booking errors read exactly as specified.
  - _Requirements: 5.7, 6.2, 8.2–8.3, 9.1, 9.5, 9.7, 15.5_

**Checkpoint E**: Run `npm test`. Browser check (local): send to a consenting demo customer on an
Android phone and on desktop, confirm the row turns Contacted and the same-tab hand-off to WhatsApp
works and returns to the queue (design decision 6); confirm the withdrawn-consent customer's Send is
disabled; book, change a booking, mark lost, reopen, and book a marked-lost row.

## Checkpoint F — Demo data end to end

- [x]* 12. Demo queue integration test
  - `reset_demo_workshop()` then a scoped `runNightlyJob` for the Demo_Workshop on the Local_Stack;
    `loadPitWall` plus `buildPitWall` show at least one row of each status (Overdue, Due soon,
    Contacted, Booked, Lost marked, Lost "No response"), Return rate "82% — 9 of 11 came back for a
    service", and no row for the withdrawn-consent customer.
  - _Requirements: 16.1–16.4, 18.4_

**Checkpoint F**: Run `npm test`. Browser check (local): after a demo reset and a scoped job run,
click "Try the live demo" and confirm every status, both health numbers with the fictional-data
label, and the demo banner.

## Checkpoint G — Documentation

- [x] 13. Docs
  - `THIRD_PARTY_NOTICES`: Lucide, with its ISC licence text.
  - `docs/product-spec.md`: drop the "no visit 30 days after due → not_returned" rule from §5; mark
    F4's queue, WhatsApp and booking parts as built, reply capture and AI as Spec 4b.
  - `docs/design-system.md`: note that the Workshop Health strip shows all-time figures with no
    trend arrows in this build.
  - `README.md`: the Pit Wall in "Try it in 2 minutes", the test count, honest limits (Spec 4b
    items still to come).
  - `docs/build-diary.md`: the audit gap found and closed (M4), consent checked per channel with
    WhatsApp-only as a separate rule, the "Sept" formatter fix, and why lost-to-follow-up is
    computed, not stored.
  - _Requirements: 17.6–17.8_

**Checkpoint G**: The user reviews the documentation before deployment. No browser check.

## Checkpoint H — Deploy to preview (after the user's go)

- [x] 14. Deploy migrations and the app to preview
  - Done 15–16 Dec: deployed with `npm run deploy:preview`; migration list shows 19 applied, 0 pending
    (the "17" below predates M5 and M6). The separate demo sign-in health-check script was not run;
    the manual browser check below signed in through "Try the live demo".
  - Identity check, then `npm run deploy:preview` (applies M1–M4 on preview).
  - `aws amplifygen3 migration list --env preview --profile nineties-comp --region eu-west-1` shows
    17 applied, 0 pending.
  - Confirm the demo still signs in (`.github/scripts/demo-login-health-check.mjs`, inline env).
  - _Requirements: 17.5_

- [x] 15. Refresh the preview demo, then verify (after the user's go)
  - Done: the preview Reminder_Job was invoked once and logged all four steps with no failures.
    Manual browser check on preview passed (every status, Return rate "82% — 9 of 11", Send and
    Book sheets, no console errors). Real-phone test passed on iPhone: WhatsApp opened with the full
    message and the row moved to "Contacted today".
  - With the user's go-ahead, invoke the Reminder_Job once
    (`aws lambda invoke … out.json`, then delete `out.json`) so the preview demo is reset with M3's
    history now, rather than at 02:00.
  - Show the four log lines and the Demo_Workshop's reminder count by status and lead time.
  - Manual browser check on preview: "Try the live demo", every status present, Return rate and
    mileage accuracy shown with the fictional-data label, Send to a consenting customer hands off
    to WhatsApp, no console errors.
  - _Requirements: 16.1–16.2, (verification)_

**Checkpoint H**: Deploy only after the user says to proceed, separately for tasks 14 and 15.

## Checkpoint J — Commit and push

- [x] 16. Commit and push
  - Show `git status --short` and the full list of files to be committed.
  - Confirm none of `.amplify/`, `.secrets/`, `amplify.local.json`, `.env*`, `docs/build-evidence/`,
    `.DS_Store`, `dist/`, `.aws-sam/` or `out.json` is staged; no `.secrets/` value and no AWS
    account number in the staged files; re-run both checks with `git grep` against `HEAD` before
    pushing.
  - Show the exact commit message and wait for the user's go-ahead before committing and again
    before pushing. After pushing, show the hash and the uptime workflow result.
  - _Requirements: (delivery hygiene, matching Spec 3's Checkpoint J)_

**Checkpoint J**: This is the last task; no further checkpoint follows.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1"] },
    { "id": 1, "tasks": ["2"] },
    { "id": 2, "tasks": ["2.1", "2.2", "2.3", "2.4", "2.5"] },
    { "id": 3, "tasks": ["3", "4", "5", "6", "7"] },
    { "id": 4, "tasks": ["3.1", "4.1", "5.1", "6.1", "7.1"] },
    { "id": 5, "tasks": ["8"] },
    { "id": 6, "tasks": ["8.1", "8.2"] },
    { "id": 7, "tasks": ["9"] },
    { "id": 8, "tasks": ["9.1"] },
    { "id": 9, "tasks": ["10", "11"] },
    { "id": 10, "tasks": ["11.1"] },
    { "id": 11, "tasks": ["12"] },
    { "id": 12, "tasks": ["13"] },
    { "id": 13, "tasks": ["14"] },
    { "id": 14, "tasks": ["15"] },
    { "id": 15, "tasks": ["16"] }
  ]
}
```

## Notes

- Every AWS-touching command uses `--profile nineties-comp --region eu-west-1`, after
  `aws sts get-caller-identity` confirms the account ("matches" or "doesn't match" only).
- No applied migration is edited. M1–M4 are new files, each shown in full and approved before it
  is applied, even locally.
- Task 5 uses task 3's formatter, and task 4 uses Spec 3's `src/lib` functions unchanged.
- Deferred to polish, outside this spec: the Reminder_Job skipping booked cycles (a small Lambda
  change).

## Notes for Spec 4b
- The landing page's "Built on AWS" line was shortened to "Built on AWS Amplify." because AI reply sorting is not built yet. When Spec 4b ships, restore "Built on AWS Amplify, with Amazon Bedrock for AI reply sorting." (`AWS_LINE` in `src/components/Landing.tsx`, the line in `tests/landing.test.ts`, and the example in `docs/design-system.md` §10).

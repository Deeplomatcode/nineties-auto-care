# Implementation Plan

## Overview

Rules for every task: every command starts with `cd ~/Projects/nineties-auto-care &&`; tests run
with `npx tsx --test tests/<file>.test.ts` and the env list written out in full; no commit, push,
deploy or AWS change without the user's yes; no migration is applied (not even locally) before the
user has seen its SQL and said go; no new npm package; no real customer data; no car brand, person
name, tool name or cost figure in any file; every Pidgin text is marked
"draft — native-speaker check needed".

## Checkpoint A — Database-free core (done)

- [x] 1. Prompt builder, placeholder filler, output validator, fixed templates, flow
  - `src/lib/reminderDraft.ts`.
  - _Requirements: 2, 3, 4, 5, 6_
  - [x] 1.1 Tests: prompt carries no personal detail; filler is complete and single-pass; one test
    per rejection reason; every template passes and fills; flow handles each failure path; the
    existing fake model falls back to the template; Pidgin is marked
    - `tests/reminder-draft.test.ts` (31 tests)
- [x] 2. Migration file written, **not applied**
  - `migrations/20261231020000_customers_preferred_language.sql`
  - _Requirements: 7_

## Checkpoint B — Migration (waits for the user's go)

- [ ] 3. Show the SQL in full, then apply it locally only after "go"
  - Re-read `migrations/20261231020000_customers_preferred_language.sql` and confirm the timestamp
    still sorts last.
  - Apply with the local migration command in the Local_Stack notes. Not to preview or production.
  - _Requirements: 7_
- [ ] 4. Migration tests (only after Task 3)
  - Default `'en'` for old and new rows; `'fr'` and `null` rejected; owner, manager and service
    adviser can update in their own workshop; a mechanic and another workshop cannot; the column
    grant exists; existing `customers` tests still pass.
  - `tests/migration-customer-language.test.ts`
  - _Requirements: 1.3, 1.4, 1.5, 7_

## Checkpoint C — Server route (after Checkpoint B)

- [ ] 5. `server/draftReminder.ts` and the route `POST /api/reminders/draft`
  - Same order as `sortReply`: token, read as the user (RLS), consent check, model id check, claim,
    one model call with a 10-second stop, validate. Returns text with placeholders and a status.
  - One log line per request: event, status, latency. Never the draft, names or numbers.
  - _Requirements: 3, 4, 5_
  - [ ]* 5.1 Route tests with a fake database and fake model, in the style of the `sort-reply` tests
- [ ] 6. Optional: let `server/fakeModel.ts` answer a `<draft_request>` with a fixed draft
  - Only if the local browser check needs it. Edits an existing file, so show the change first.

## Checkpoint D — App (after Checkpoint C)

- [ ] 7. "Reminder language" choice on the customer page
  - Saves `preferred_language`. Hidden from mechanics. Friendly error text.
  - _Requirements: 1_
  - [ ]* 7.1 Render tests: choice shown for staff, hidden for mechanic, default English
- [ ] 8. Send sheet: editable draft, source line, Pidgin note, "Use standard message", "Write a new draft"
  - Fills placeholders on the device. Send button, consent and the `wa.me` hand-off stay as today.
  - _Requirements: 2, 3, 6_
  - [ ]* 8.1 Render tests: staff can edit; nothing sends until the tap; offline shows the standard
    message
- [ ] 9. Browser check at 360 px, 200% zoom, Night and Daylight, reduced motion

## Checkpoint E — Native-speaker check and wrap-up

- [ ] 10. A Nigerian Pidgin speaker reads every Pidgin text in `src/lib/reminderDraft.ts` and the
  prompt wording, then the "draft — native-speaker check needed" marks are removed text by text.
- [ ] 11. Full local suite, then commit on the user's go-ahead. Deploy only on a separate yes.

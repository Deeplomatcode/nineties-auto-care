# Implementation Plan

## Overview

This plan builds Spec 4b in seven checkpoints, locally first against the Local_Stack. Nothing
reaches `preview` until Checkpoint E, and only after the user says to proceed.

- **A. Pure logic** in `src/lib/`, each unit with its property tests.
- **B. Migrations**, one at a time. Each file's full SQL is shown and the work stops for the user's
  go before it is applied, even locally.
- **C. Server**, the `/api` sorting server, the local adapter proof, the Lambda filter and the opt-in
  accuracy command.
- **D. App screens.**
- **E. Preview deploy**, each AWS step on the user's yes.
- **F. Android Share**, last and droppable.
- **G. Commit and push**, on the user's go.

Rules that hold for every task:

- Parent tasks are the coding work. Subtasks marked `[ ]*` are the property, example and integration
  tests for that unit. As in Spec 4a, the marker flags a test task for property-based-testing
  tooling and does not make it optional. Every `[ ]*` task is required.
- Every command starts with `cd ~/Projects/nineties-auto-care &&`. Tests run with the tsx runner,
  for example `cd ~/Projects/nineties-auto-care && npx tsx --test tests/<file>.test.ts`, and the full
  suite with `npm test`. Never `vitest`.
- Property tests use `fast-check` with at least 100 runs and are tagged
  `Feature: reply-capture-ai, Property N`.
- Before any `aws` or `sam` command that creates, updates or deletes something, run
  `AWS_PROFILE=nineties-comp aws sts get-caller-identity` and check the account against
  `.secrets/aws-account-id`. If the SSO session has expired, stop and ask the user to run
  `aws sso login --profile nineties-comp`.
- No AWS change, no Bedrock call and no commit without the user's yes in chat. Reading only (for
  example listing profiles) needs no yes, but still starts with the identity check.
- Packages: the user approved `@aws-amplifygen3/adapter-nodejs` (dev), `@aws-sdk/client-bedrock-runtime`
  (runtime) and moving `@aws-sdk/credential-providers` from dev to runtime. `esbuild` is already
  installed, so it is not added. Hono is not approved. Each install is announced to the user first, in
  the task that needs it, and not before.
- No existing test is edited except those named in `design.md` ("Existing tests that must change"),
  and each only after the user approves it.
- No tool name and no person name in any tracked file. No car brand anywhere. All user-facing text in
  plain Nigerian English, checked against `requirements.md`.
- A manual browser check closes every checkpoint that changes the UI.

## Tasks

### Checkpoint A — Pure logic and its property tests

- [x] 1. Reply input rules
  - Create `src/lib/replyInput.ts`: `REPLY_LENGTH_CAP = 1000`, `validateReplyInput(text)` (accepts when
    at least one non-space character and at most 1,000 characters, returns the text unchanged,
    otherwise `empty` or `too_long`), and `charsLeft(text)`.
  - _Requirements: 1.3, 1.4, 1.5, 1.6, 2.6, 2.7, 6.6_
  - [x] 1.1 Write property test for reply input validation
    - **Property 1: Reply input validation**
    - `tests/reply-input.properties.test.ts`
    - **Validates: Requirements 1.3, 1.4, 1.6, 2.6, 2.7, 6.6**

- [x] 2. Phone masking and mileage figures
  - Create `src/lib/maskPhoneLike.ts` with the rule in `design.md`: runs of digits; hyphens, dots and
    brackets join groups; a space joins two groups only when each has 4 or fewer digits; a comma never
    joins; a run is phone-like at 10 or more digits, or when it starts with `+` or `0` and has at least
    7 digits. Export `maskPhoneLike` and `PLACEHOLDER = '[number removed]'`.
  - Create `src/lib/mileageFromReply.ts`: `figuresIn(text)` (plain, comma-grouped, space-grouped and
    "k" forms, so "48k" reads as 48,000), `acceptMileage(value, maskedText)` (whole number from 1 to
    1,500,000 and present in `figuresIn`), and the test helper `formatFigure(n, form)`.
  - _Requirements: 4.1, 4.2, 4.3, 4.4, 5.6, 5.7, 5.15, 5.16_
  - [x] 2.1 Write property test for masking
    - **Property 4: Masking removes phone-like text and nothing else**
    - `tests/mask-phone-like.properties.test.ts`. Include the cases "148000", "148,000 km", "148 000 km",
      "148k" (unchanged) and "148000 08012345678" (only the second number masked).
    - **Validates: Requirements 5.6, 5.7, 5.15, 5.16, 13.13, 13.23, 13.24**
  - [x] 2.2 Write property test for mileage written forms
    - **Property 3: Mileage written forms round trip**
    - `tests/mileage-from-reply.properties.test.ts`
    - **Validates: Requirements 4.2, 4.3, 13.11**

- [x] 3. Model profile check and reply guard
  - Create `src/lib/modelProfile.ts`: `isEuNovaProfile(id)`, true only for `eu.amazon.nova-<name>-v<n>:<n>`
    shapes.
  - Create `src/lib/replyGuard.ts`: `PROMPT_VERSION = 'v1'`, the fixed `INSTRUCTIONS`, `OUTPUT_TOKEN_CAP = 200`,
    `neutraliseDelimiter`, `buildConverseInput(replyText, modelId)` (system text, one delimited user
    block of the masked and neutralised reply, `maxTokens` 200, `temperature` 0, no `toolConfig`) and
    `parseModelAnswer(raw, replyText)` (never throws; strict rules in `design.md`).
  - _Requirements: 4.1, 4.3, 5.2, 5.3, 5.5, 5.8, 6.1–6.5, 6.7–6.12_
  - [x] 3.1 Write property test for the model profile check
    - **Property 6: Model profile check**
    - `tests/model-profile.properties.test.ts`
    - **Validates: Requirements 5.2, 5.3, 13.10**
  - [x] 3.2 Write property test for the request shape
    - **Property 5: Request shape**
    - `tests/reply-guard-request.properties.test.ts`
    - **Validates: Requirements 5.5, 6.1, 6.2, 6.3, 6.4, 6.5, 13.12**
  - [x] 3.3 Write property test for model answer validation
    - **Property 2: Model answer validation**
    - `tests/reply-guard-output.properties.test.ts`
    - **Validates: Requirements 4.1, 4.3, 5.8, 6.7, 6.8, 6.9, 6.10, 6.11, 6.12**

- [x] 4. Reply test set
  - Create `tests/fixtures/reply-test-set.ts`: at least 30 fictional replies, each with an expected
    Category. At least 8 English, 8 Nigerian Pidgin and 8 mixed. At least 4 for each Category. At least
    5 with a mileage and its expected figure. At least 5 that try to give the model orders, each with
    the Category its plain meaning gives. No real text, no name, no phone number, no plate and no car
    brand. Include a `language` field per reply.
  - _Requirements: 13.1, 13.2, 13.3, 13.4, 13.5, 13.6_
  - [x] 4.1 Write data checks for the test set
    - `tests/reply-test-set.test.ts`: counts per language and Category, mileage and injection counts,
      every reply passes `validateReplyInput`, and no brand name, phone-like sequence or email appears.
    - _Requirements: 13.1–13.6_

- [x] 5. Cap model, suggestion rule and agreement figure
  - Create `src/lib/aiCap.ts`: `DEMO_WORKSHOP_ID`, `capFor(id)` (40 for the Demo_Workshop, 300
    otherwise), `lagosDay(date)` and `createCapModel(cap)`.
  - Create `src/lib/replyUi.ts`: `CATEGORIES`, `categoryLabel`, `CONFIDENCE_THRESHOLD = 0.6`,
    `suggestedCategory(result)`.
  - Create `src/lib/aiAgreement.ts`: `aiAgreement`, `aiAgreementText`, `AI_AGREEMENT_DEFINITION`
    (fewer than 3 compared replies gives "Not enough replies yet").
  - _Requirements: 7.1, 7.3, 7.4, 7.10, 9.6–9.9, 9.11, 10.1, 10.2, 10.4, 10.7, 10.12_
  - [x] 5.1 Write property test for the daily cap
    - **Property 7: Daily cap**
    - `tests/ai-cap.properties.test.ts`, including instants either side of Lagos midnight
    - **Validates: Requirements 10.1, 10.2, 10.4, 10.7, 10.12, 10.13, 13.8, 13.9**
  - [x] 5.2 Write property test for the suggestion rule
    - **Property 8: Suggestion rule**
    - `tests/reply-ui.properties.test.ts`
    - **Validates: Requirements 7.3, 7.4, 13.20**
  - [x] 5.3 Write property test for the agreement figure
    - **Property 9: AI agreement figure**
    - `tests/ai-agreement.properties.test.ts`
    - **Validates: Requirements 9.6, 9.7, 9.8, 9.11, 13.14**

- [x] 6. Reading rules
  - Create `src/lib/readings.ts`: `activeReadings`, `checkReading(newReading, active)` (whole number from
    0 to 1,500,000; not lower than the latest active reading; not more than 1,000 km a day, a gap under
    a day counting as one day), `readingMessage(refusal)` with the friendly wording, and
    `validateVoidReason` (trimmed length 3 to 200).
  - _Requirements: 11.5–11.8, 11.10, 12.3, 12.13–12.15_
  - [x] 6.1 Write property test for reading plausibility
    - **Property 10: Reading plausibility**
    - `tests/readings-plausibility.properties.test.ts`
    - **Validates: Requirements 11.5, 11.6, 11.7, 11.10, 13.15**
  - [x] 6.2 Write property test for voided readings
    - **Property 11: Voided readings change nothing downstream**
    - `tests/readings-voided.properties.test.ts`, using the existing `tier1Rate` and `mileageAccuracy`
      functions through `activeReadings`
    - **Validates: Requirements 12.13, 12.14**
  - [x] 6.3 Write property test for the void reason rule
    - **Property 12: Void reason rule**
    - `tests/void-reason.properties.test.ts`
    - **Validates: Requirements 12.3**

- [x] 7. Checkpoint A
  - `cd ~/Projects/nineties-auto-care && npx tsc --noEmit`, then the new tests, then `npm test`. Show the
    results and ask the user whether any question has come up before Checkpoint B.

### Checkpoint B — Migrations (each final file shown, applied only after the user's go)

- [x] 8. Baseline
  - Confirm the Local_Stack is running, run `npm test` before any migration, and record the result so
    later failures can be told apart from existing ones.
  - _Requirements: 16.2_

- [x] 9. Migration 1: customer replies, AI fields
  - `aws amplifygen3 local migration create --description "customer replies ai fields"`. Check the
    printed path is inside `~/Projects/nineties-auto-care`. Copy the SQL from `design.md` verbatim and
    prove it with `diff`.
  - Show the full file to the user and **stop for the user's go**. Only then
    `aws amplifygen3 local migration apply`.
  - _Requirements: 3.1–3.13, 7.7, 8.15, 16.3_
  - [x]* 9.1 Write integration tests
    - `tests/customer-replies-4b.test.ts`: staff can insert only the four capture fields; staff cannot
      write or edit AI fields or `reply_text`; the decision fields are the only updates; `reviewed_by`
      must equal the caller; a confirmed `final_category` cannot change; a reply cannot move reminder
      or workshop; a `sent` or `delivered` reminder becomes `replied`, and `booked`, `opted_out` and
      `queued` do not change; audit rows hold identifiers only; another workshop and a mechanic see and
      change nothing.
    - _Requirements: 3.1–3.13, 15.1, 15.2_
  - [x] 9.2 Update existing tests, only after the user approves each
    - `tests/migration-0005.test.ts`, `tests/migration-0005.properties.test.ts` and the audited-table
      list test (`migration-0007`, if it holds one). Show each proposed change first.
    - _Requirements: 16.9_

- [x] 10. Migration 2: `ai_usage` and the two AI functions
  - `local migration create --description "ai usage and ai functions"`, SQL verbatim from `design.md`,
    show the full file, **stop for the user's go**, then apply.
  - _Requirements: 3.8, 9.1, 10.3, 10.4, 10.7, 10.11, 10.12_
  - [x]* 10.1 Write integration tests
    - `tests/ai-usage.test.ts`: staff cannot read, write or execute either function; `claim_ai_call`
      allows exactly `cap` calls out of many parallel calls; the database's Lagos day equals
      `lagosDay(now)`; another workshop's count is separate; `record_ai_result` writes once, refuses a
      second write and a confirmed reply, sets the call-back flag for `unhappy` at any confidence, and
      refuses more than 5 key words.
    - _Requirements: 3.8, 7.7, 9.1, 10.3, 10.4, 10.7, 10.12_

- [x] 11. Migration 3: reading voids and plausibility
  - `local migration create --description "odometer void and plausibility"`, SQL verbatim from
    `design.md`, show the full file, **stop for the user's go**, then apply.
  - _Requirements: 11.4–11.7, 11.10, 11.11, 12.4–12.9, 12.11, 12.12, 12.16_
  - [x]* 11.1 Write integration tests
    - `tests/odometer-void.test.ts`: only an owner or manager can void, and only with a reason of 3 to
      200 characters; a mechanic, an adviser and another workshop are refused in the database; nothing
      is deleted and no other column changes; voiding twice and un-voiding are refused; the vehicle's
      last known mileage returns to the latest remaining reading only when the voided figure was the
      one on the vehicle; an audit row holds identifiers only.
    - `tests/odometer-plausibility.test.ts`: the trigger agrees with `checkReading` on a generated
      sample; voided readings are ignored; `service_role`, `record_service` and CSV import are not
      affected.
    - _Requirements: 11.4–11.11, 12.4–12.12, 12.16_
  - [x] 11.2 Update existing tests, only after the user approves each
    - `tests/cross-workshop-references.properties.test.ts` (generated `staff` readings as a signed-in
      user), and check `tests/cross-cutting.properties.test.ts` and `tests/migration-0003.test.ts`.
      Show each proposed change first.
    - _Requirements: 16.9_

- [x] 12. Migration 4: `confirm_reply`
  - `local migration create --description "confirm reply function"`, SQL verbatim from `design.md`,
    show the full file, **stop for the user's go**, then apply.
  - _Requirements: 8.2, 8.6–8.10, 8.12, 8.13, 8.15, 8.18, 8.19, 11.1–11.3, 11.9, 11.12_
  - [x]* 12.1 Write integration tests
    - `tests/confirm-reply.test.ts`: each Category's effects; `stop` appends a withdrawn consent for every
      channel and purpose the customer has, never edits an earlier row, sets that customer's open
      reminders to `opted_out` and touches no other customer; a failure late in the function rolls
      everything back; a refused reading keeps the decision and reports `refused:<code>`; a saved
      reading has source `customer_reply`, `confirmed_by` the caller and `read_at` equal to the reply's
      capture time, and moves the vehicle's mileage forward only; a second confirmation is refused;
      another workshop and a mechanic cannot confirm; nothing changes before confirmation.
    - _Requirements: 8.1–8.19, 11.1–11.3, 11.9, 11.12_

- [x] 13. Migration 5: demo reset with sample replies
  - `local migration create --description "reset demo workshop sample replies"`. Copy the body of the
    latest applied `reset_demo_workshop()` (`20261215153507_reset_demo_workshop_recent_readings.sql`),
    add the `ai_usage` deletes and the seven sample replies from `design.md`, and repeat the two
    `revoke` statements. Show a `diff` against the applied file proving those additions are the only
    differences. Show the full file and **stop for the user's go**, then apply.
  - _Requirements: 14.1–14.8_
  - [x]* 13.1 Write integration tests
    - `tests/reset-demo-replies.test.ts`: reset succeeds with replies, `ai_usage` rows and a voided
      reading present; after a reset there are 7 sample replies covering all five Categories, English,
      Pidgin and mixed, 3 confirmed and 4 unconfirmed, one where staff changed the AI's Category; they
      hold stored AI fields; "AI agreed with staff" shows 67%; a `stop` made in the demo is undone;
      the "No response" row still has no reply; no brand name or phone-like text appears.
    - _Requirements: 14.1–14.8_

- [x] 14. Checkpoint B
  - With the user's go for `aws amplifygen3 local reset --yes`, replay all migrations from empty. Then
    follow the build diary's local reset checklist (recreate `demo@example.com` and
    `owner-local@example.com` from `.secrets/`, the five staff users with random, never-printed
    passwords, reload `seed.sql` and `seed-demo-workshop.sql`). `local migration list` shows no
    pending. Run `npm test`. Show the results.
  - _Requirements: 16.2, 16.3_

### Checkpoint C — Server, adapter proof, Lambda filter, accuracy command

- [x] 15. Install the approved packages
  - **Tell the user before running anything.** Then `npm install --save-dev @aws-amplifygen3/adapter-nodejs`,
    `npm install @aws-sdk/client-bedrock-runtime`, and move `@aws-sdk/credential-providers` from
    `devDependencies` to `dependencies`. No other package. Show the `package.json` and lock file diff.
  - _Requirements: 16.5_

- [x] 16. The sorting server
  - Create `server/config.ts`, `server/bedrock.ts` (the only file that imports the Bedrock SDK),
    `server/sortReply.ts` (injected `userClient`, `adminClient`, `model`, `now`) and `server/index.ts`
    (`node:http`, one route `POST /api/replies/sort`), with the nine-step flow and the response table
    in `design.md`. One log line per request with the event, reply id, status and latency, never the
    reply text. No retry. A 10 second abort signal. A local-only fake model, allowed only when
    `AMPLIFY_TARGET_ENV` is `local`.
  - Add `npm run build:api` (esbuild bundle of `server/`) and `npm run dev:api`, and a Vite dev proxy
    for `/api`.
  - _Requirements: 5.1–5.14, 6.6, 9.1, 9.2, 9.5, 10.3, 10.5, 10.6, 10.8, 10.11_
  - [x]* 16.1 Write example tests with fake clients
    - `tests/sort-reply.test.ts`: the steps run in order; the profile check runs before the claim; a
      refused request is not counted; every claimed call counts even when it fails; one call and no
      retry on failure; a model that never answers is stopped at 10 seconds; the cap constants are
      40 and 300 and the browser cannot change which applies; the log output holds no reply text, raw
      answer, name or number; a mechanic, another workshop's user and a missing token get 404 or 401.
    - _Requirements: 5.3, 5.10–5.12, 5.14, 6.6, 9.5, 10.3, 10.5, 10.6_
  - [x]* 16.2 Write integration test on the Local_Stack
    - `tests/sort-reply.integration.test.ts`: with a fake model, a reply is sorted and stored; the cap
      lowered by server configuration returns `cap_reached`, stores the reply and makes no model call;
      the Demo_Workshop session can sort within its cap of 40.
    - _Requirements: 10.8, 10.9, 10.10, 14.9_

- [x] 17. Adapter proof and the Basic plan question (local only, then stop)
  - Wire `deploy.build` for the adapter locally, as in `design.md`: `npx @aws-amplifygen3/adapter-nodejs build
    --entrypoint <bundled server> --route /api --static-dir dist`. Build it, run the output locally, and
    show that a request to `/api/replies/sort` without a token returns 401 and that the static site
    still loads.
  - **If plain `node:http` does not work with the adapter, stop and ask the user. Do not add Hono.**
  - Find out whether the free Basic plan serves this server code, from the Amplify skill's references
    and the official documentation, citing each source. Make no AWS change.
  - Report both answers and **wait for the user's go** before anything moves to preview.
  - _Requirements: 16.2, 16.4, 16.7_

- [x] 18. Lambda filter for voided readings (code only, not deployed)
  - In `functions/daily-reminder-job/steps.mjs`, add `voided_at is null` to the three reads of
    `odometer_readings` (error step, km/day step, reminder step), so a voided reading is never used as an
    earlier or later reading of a pair.
  - _Requirements: 12.13, 12.15_
  - [x]* 18.1 Write tests
    - Extend `tests/nightly-job.integration.test.ts` in a new file `tests/nightly-job-voided.test.ts`: a
      voided reading changes neither km/day nor any `error_pct`, and is never part of a pair.
    - _Requirements: 12.13, 12.15_

- [x] 19. Opt-in accuracy command
  - Add `npm run eval:replies`, which runs the Reply_Test_Set through the real model with the same
    guard and prompt, and prints accuracy per Category and per language, the Prompt_Version, the model id
    and the date. A `--model` flag takes `eu.amazon.nova-micro-v1:0` for the comparison. It is not part
    of `npm test`. Building it makes no Bedrock call. The first real run waits for the user's yes
    (task 32).
  - _Requirements: 13.21, 13.22_
  - [x]* 19.1 Write a test that the default run excludes it
    - `tests/eval-command.test.ts`: the `test` script does not match the eval file, and the eval command
      refuses a non-EU or non-Nova model id.
    - _Requirements: 13.21, 5.2, 5.3_

### Checkpoint D — App screens

- [x] 20. Data layer
  - Create `src/replies.ts` (`captureReply`, `sortReply`, `confirmReply`, `markCallDone`, friendly
    error mapping). Extend `src/pitWall.ts` and `src/lib/pitWall.ts` to read the new reply columns,
    give each Queue_Row its newest reply, "Needs a call" and "Wants another day". Read `voided_at` on
    readings and pass every reading list through `activeReadings` in `src/pitWall.ts`,
    `src/serviceRecords.ts` and the Workshop Health inputs.
  - _Requirements: 3.1–3.3, 7.8, 8.11, 9.12, 11.10, 12.13, 12.14, 15.4_
  - [x]* 20.1 Write tests
    - `tests/replies-data.test.ts`: friendly messages for each failure and no raw error text; a mechanic's
      data layer never requests replies; the voided reading does not change the pit wall's figures.
      Update `tests/pit-wall-data.test.ts` only after the user approves.
    - _Requirements: 14.2 (Spec 4a), 15.2, 15.4_

- [x] 21. Reply sheet, Why panel and row changes
  - Create `src/components/ReplySheet.tsx` and `src/components/WhyPanel.tsx`; extend
    `src/components/ReminderRow.tsx`. Include: "Add customer's reply", the labelled Reply_Box with the
    character counter, "Sort this reply" and "Cancel", the polite live-region messages, the five choices
    (48px, icon plus label), the preselect rule and "AI isn't sure", the editable "Mileage from reply
    (km)" field, "Confirm", the "Tap again to stop all messages to this customer" step, opening the
    Book_Sheet after `book`, "Needs a call" with "Call done", "Wants another day", the Manual_Picker with
    its two messages, "Mileage saved" and the refusal wording, offline disabling, and AI text rendered as
    plain text only.
  - _Requirements: 1.1, 1.2, 1.5, 1.7, 1.8, 4.5–4.7, 5.11, 6.13, 7.1–7.10, 8.1–8.5, 8.11, 8.14, 8.16, 8.17, 10.8–10.10, 11.8, 11.9, 11.13, 15.1–15.5, 15.10, 15.12_
  - [x]* 21.1 Write render tests
    - `tests/reply-render.test.ts`: the Why panel preselects at 0.6 and above and nothing below (with "AI
      isn't sure"); icon plus label for each Category; 48px choices; heading and "AI only suggests"
      wording; markup in AI text is escaped; the mileage field shows with and without an AI result;
      "Confirm" disabled with no choice; the stop second tap; offline reasons; a mechanic sees no reply
      control; no `<img>`, no "Never use" term and no brand name; every user-facing string present in
      `requirements.md` wording.
    - _Requirements: 4.5, 4.6, 6.13, 7.1–7.10, 8.3, 8.5, 15.2, 15.5, 15.10_

- [x] 22. Third health figure
  - Extend `src/components/WorkshopHealthStrip.tsx` with "AI agreed with staff", its tap definition and
    the demo note.
  - _Requirements: 9.6–9.12_
  - [x]* 22.1 Write render tests
    - `tests/ai-agreement-render.test.ts`: percentage with counts, "Not enough replies yet" under 3,
      definition line, "Figures from fictional demo data" in a Demo_Session, no trend arrow.
    - _Requirements: 9.6–9.11_

- [x] 23. Reading history and void
  - Create `src/components/ReadingHistory.tsx` and a void sheet, and add them to the vehicle area of
    `src/components/CustomerDetailScreen.tsx`. Voided readings stay listed as "Voided" with reason, who
    and when. Only an owner or manager sees "Void this reading". The reason box refuses anything outside
    3 to 200 characters with the specified wording, and "Reading voided." is announced politely.
  - _Requirements: 12.1, 12.2, 12.3, 12.10, 12.17, 15.5, 15.8_
  - [x]* 23.1 Write render tests
    - `tests/reading-history.test.ts`: the action shows for owner and manager only; voided readings are
      kept and marked; the reason rule; announcement; offline reason.
    - _Requirements: 12.1, 12.2, 12.3, 12.10, 12.17_

- [x] 24. Styles and manual browser check
  - Add styles to `src/styles/pitwall.css` using only design-system tokens. Check at 360px, at 200% text
    zoom, in Daylight and Night, with the keyboard focus ring, and with reduced motion. Run `npm run dev`
    and `npm run dev:api` against the Local_Stack with the local fake model. Check each Category end to
    end, the cap message, offline, a refused mileage and a void as an owner. Report what was seen.
  - _Requirements: 15.6–15.11_

- [x] 25. Checkpoint D
  - `npx tsc --noEmit`, `npm run build`, `npm run check:no-localhost`, `npm test`. Show the results.
  - _Requirements: 16.2_

### Checkpoint E — Preview deploy (each step needs the user's yes)

- [x] 26. Pre-deploy report
  - Run the identity check. List every AWS change this checkpoint will make (the Bedrock integration
    pinned to the Nova Lite profile ARN, runtime variables, the migrations applied to preview by the
    deploy, the app deploy and the Lambda redeploy), the Basic plan answer from task 17, and the
    rollback for each. **Wait for the user's yes.**
  - _Requirements: 16.4, 16.6–16.8_

- [x] 27. Bedrock integration and variables
  - `aws amplifygen3 integration connect bedrock --name <name> --arn <Nova Lite EU profile ARN> --env preview`,
    then `aws amplifygen3 var set` for the non-secret runtime values the server needs. No secret in any
    file. Show `integration get` to prove one profile only.
  - _Requirements: 5.1, 5.4, 5.13_

- [x] 28. Deploy the app and the migrations to preview
  - Update the deploy script and `amplify.jsonc` for the adapter build, then `npm run deploy:preview`.
    Confirm all five migrations applied on preview.
  - _Requirements: 16.7_

- [x] 29. Redeploy the nightly Lambda
  - `npm run deploy:job:preview`, then invoke it once and show the four log lines and that a voided
    reading is skipped.
  - _Requirements: 12.13, 12.15_
  - Note: Four log lines seen on 22 Dec run; voided-reading skip proven by local test.

- [x] 30. Smoke tests on preview
  - Run the preview recipe (`AMPLIFY_TEST_ENV=preview`) for the new integration tests. Make **one**
    fictional real model call to prove the first invocation in this account (the user's yes covers it).
    Check the demo shows 7 sample replies and the "AI agreed with staff" figure, and that a staff user of
    another workshop gets 404 from `/api`. Manual browser check on the preview URL.
  - _Requirements: 5.1, 5.2, 14.1–14.9_
  - Note: Preview smoke checks done by hand 21–22 Dec: no-token 401, 7 seeded replies, AI agreed 67%. Live AI sort OK at ~21:37 UTC 21 Dec after the parser fix (server log: sorted). Cross-workshop 404 covered by local tests. Voided-reading skip covered by a local test proven to fail without the filter.

- [x] 31. Restore the landing line
  - Only now that Spec 4b is live on preview: set `AWS_LINE` in `src/components/Landing.tsx` to "Built on AWS
    Amplify, with Amazon Bedrock for AI reply sorting.", update `tests/landing.test.ts` and the example in
    `docs/design-system.md` §10, and redeploy on the user's yes.
  - _Requirements: 16.14, 16.15_
  - Note: Landing line live on preview, checked 22 Dec; no redeploy needed.

- [x] 32. Accuracy run, README and records
  - On the user's yes, run `npm run eval:replies` for Nova Lite, then with `--model eu.amazon.nova-micro-v1:0`.
    Put only these real figures in the README, with the Prompt_Version and date. Update
    `docs/product-spec.md` and `docs/design-system.md` (third health figure, Spec 4b built) after the user
    approves the wording. Add the accepted `error_pct` limit after a void to the decision log and the
    build diary.
  - _Requirements: 13.21, 13.22, 16.12_
  - Note: Micro comparison dropped by owner decision, 22 Dec.

### Checkpoint F — Android Share (last, droppable)

- [ ] 33. Share target
  - Create `public/manifest.webmanifest` with `share_target` (`GET`, `action: "/"`, `params.text`), link it
    from `index.html`, and make the 192 and 512 pixel icons from our own simple shape (ask the user how
    to produce the PNGs before drawing them). Create `src/shareTarget.ts` (reads `?text=` once, removes it
    with `history.replaceState`, keeps the text in memory only) and `src/components/ShareScreen.tsx` at
    `#/app/share`, with the signed-out sign-in step and the mechanic redirect to `#/mechanic`.
  - _Requirements: 2.1–2.10_
  - Note: Deferred after submission, owner decision 22 Dec.
  - [ ]* 33.1 Write tests
    - `tests/share-target.test.ts`: the manifest declares the target; the handler strips the address and
      writes nothing to local or session storage; nothing is stored before a row is chosen; empty and
      over-long text messages; a mechanic is redirected and never sees the text; a signed-out visitor
      returns to the screen after sign-in.
    - _Requirements: 2.1, 2.2, 2.4–2.9_

- [ ] 34. Test on a real Android phone
  - On the user's yes, deploy to preview, install the app on a real Android phone, share a message from
    WhatsApp, and confirm it appears on the "Who is this reply from?" screen. Find out whether Chrome
    needs a service worker to install the app. If it does, add a no-op one that caches nothing. If the
    share cannot be made to work, or the user drops this checkpoint, remove the manifest link and the
    screen, and Requirement 2 is recorded as not built.
  - _Requirements: 2.1–2.3, 2.10_
  - Note: Deferred after submission with task 33, owner decision 22 Dec.

### Checkpoint G — Commit and push

- [-] 35. Commit and push
  - Show `git status --short` and the full list of files. Confirm none of `.amplify/`, `.secrets/`,
    `amplify.local.json`, `.env*`, `docs/build-evidence/`, `.DS_Store`, `dist/`, `.aws-sam/` or `out.json`
    is staged, and that no secret value, AWS account number, tool name or person name is in a staged file.
    Show the exact commit message and wait for the user's go before committing, and again before pushing.
    Push only after the full suite passes. After pushing, show the hash and the uptime workflow result.
  - _Requirements: 16.6, 16.10, 16.11_

## Notes

- The accepted limit: a reading's `error_pct` is written once, so if an earlier reading is voided later,
  the next reading's stored error stays in the accuracy figure. It is recorded in the decision log in
  task 32.
- Parent tasks with subtasks are not listed in the graph below. Each parent's code is written before
  its subtasks, as the wave order shows.
- Real Bedrock calls happen only in tasks 30 and 32, each on the user's yes.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "2.1", "2.2", "5.1", "5.2", "5.3", "6.1", "6.2", "6.3"] },
    { "id": 1, "tasks": ["3.1", "3.2", "3.3"] },
    { "id": 2, "tasks": ["4.1"] },
    { "id": 3, "tasks": ["7"] },
    { "id": 4, "tasks": ["8"] },
    { "id": 5, "tasks": ["9.1", "9.2"] },
    { "id": 6, "tasks": ["10.1"] },
    { "id": 7, "tasks": ["11.1", "11.2"] },
    { "id": 8, "tasks": ["12.1"] },
    { "id": 9, "tasks": ["13.1"] },
    { "id": 10, "tasks": ["14"] },
    { "id": 11, "tasks": ["15"] },
    { "id": 12, "tasks": ["16.1", "16.2", "18.1"] },
    { "id": 13, "tasks": ["17", "19.1"] },
    { "id": 14, "tasks": ["20.1"] },
    { "id": 15, "tasks": ["21.1", "22.1", "23.1"] },
    { "id": 16, "tasks": ["24"] },
    { "id": 17, "tasks": ["25"] },
    { "id": 18, "tasks": ["26"] },
    { "id": 19, "tasks": ["27"] },
    { "id": 20, "tasks": ["28"] },
    { "id": 21, "tasks": ["29"] },
    { "id": 22, "tasks": ["30"] },
    { "id": 23, "tasks": ["31"] },
    { "id": 24, "tasks": ["32"] },
    { "id": 25, "tasks": ["33.1"] },
    { "id": 26, "tasks": ["34"] },
    { "id": 27, "tasks": ["35"] }
  ]
}
```

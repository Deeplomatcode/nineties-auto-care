# Requirements Document

## Introduction

Spec 4a (Pit Wall Queue) builds the signed-in home screen staff use every morning: a ranked list
of the reminders the nightly Reminder_Job (Spec 3) creates, with one obvious action per row. It
covers the first half of the demo path, reminder → WhatsApp → booking, and closes the loop on
outcomes: a customer who comes back is marked returned, one who does not is marked lost, and the
Workshop Health strip turns those outcomes and the mileage-estimate errors into two plain numbers.

It follows `docs/design-system.md` (the "Pit Wall" concept, §2 vocabulary, §3 status mapping, §5
components, §8 accessibility) and `docs/product-spec.md` (F4, §6 reminder rules, §8 security). It
builds on Spec 1's schema and RLS, Spec 2's app shell, session and customer screens, and Spec 3's
reminders and `error_pct`.

Out of scope (Spec 4b): capturing a customer's reply (Share or paste), AI reply sorting, turning a
"stop" reply into a consent withdrawal, and taking a mileage figure from a reply. Also out of
scope: the QR passport (Spec 5), an in-app "Add a team member" screen (after the competition),
and any change to the Reminder_Job Lambda.

Decisions already given by the user and reflected here:
- "Send on WhatsApp" is a click-to-chat (`wa.me`) link with a pre-filled message, never the
  WhatsApp Business API. It is a plain text button with the project's own neutral chat icon,
  never the WhatsApp logo or anything that looks like it.
- Consent is re-checked at send time, for the reminder's own channel: the customer's latest
  consent decision for that channel and service reminders must be `given` (latest decision wins).
  Only WhatsApp sends exist in this build, checked separately. If consent is not given, the button
  is disabled with a plain reason.
- Tapping "Send on WhatsApp" marks the reminder as contacted. "Book" sets `booked_for`. "Mark
  lost" sets `outcome = not_returned`, and "Reopen" sets it back to `pending`. A cycle becomes
  returned when a service is recorded for the vehicle. Lost-to-follow-up means no reply 7 days
  after the 0-day reminder was sent. Product-spec §5's "no visit 30 days after due" rule is dropped.
- A customer with no WhatsApp number: Send stays disabled, with a link to the customer's page.
- Return rate is all-time, with no trend arrows, worded as "came back for a service", never
  implying the reminder caused the visit.
- Reminder changes are recorded in `audit_log`, using the existing audit mechanism.
- One shared date formatter for every screen ("18 Dec 2026", "Thu 18 Dec, 10:00").
- Lucide's ISC licence is recorded in a `THIRD_PARTY_NOTICES` file.
- Mechanics never see the queue's customer contact or cost data. The design uses only what RLS
  already allows and asks before changing any policy.
- No new AWS service and no new library. Nigerian English throughout. No car brand names or
  third-party logos anywhere in the UI or the demo data.

## Glossary

- **Pit_Wall**: The signed-in home screen at `#/app`, titled "Today's reminders" with the eyebrow
  "Pit Wall" (`docs/design-system.md` §2).
- **Queue_Row**: One row of the Pit_Wall, standing for one Due_Cycle.
- **Due_Cycle**: As defined in Spec 3: a vehicle's latest `service_records` row whose `status` is
  not `cancelled`, by `last_service_date` then id. A vehicle has at most one Due_Cycle.
- **Cycle_Reminders**: Every `reminders` row whose `service_record_id` is a given Due_Cycle.
- **Lead_Reminder**: The Cycle_Reminder with the smallest `lead_days` (the most urgent one).
- **Queue_Status**: One of `overdue`, `due_soon`, `contacted`, `booked`, `lost`, shown as the chips
  Overdue, Due soon, Contacted, Booked and Lost.
- **Effective_Days**: Spec 3's effective days to due for a Due_Cycle (the smaller of the date and
  mileage figures, negative once passed), computed with the same `src/lib` functions the
  Reminder_Job uses.
- **Lost_To_Follow_Up**: A Due_Cycle whose 0-day Cycle_Reminder was sent more than 7 days ago, with
  no `customer_replies` row for any Cycle_Reminder, not booked, and not yet returned.
- **Channel_Consent**: The customer's row in `current_consents` for a given `channel` and
  `purpose = 'service_reminders'` (Spec 1's latest-decision-wins view). It is given when that
  row's `status` is `given`. **WhatsApp_Consent** is the Channel_Consent for `channel = 'whatsapp'`.
- **Send_Sheet**: The bottom sheet that opens from "Send on WhatsApp", showing the message preview
  ("Pit board — Message preview") and the final "Send on WhatsApp" action.
- **Book_Sheet**: The bottom sheet with a date and time picker that sets `booked_for`.
- **Workshop_Health_Strip**: The strip with two labelled numbers, Return rate ("Finish rate") and
  Mileage estimate accuracy ("Strategy accuracy").
- **Race_Control_Strip**: The top summary: "N cars need action today", plus filter chips.
- **Staff_Role**: `owner`, `manager` or `service_adviser`.
- **Demo_Session**, **Demo_Workshop**, **Demo_User**: As defined in Spec 2.
- **Lagos_Today**: Today's calendar date in Africa/Lagos, the same date the Reminder_Job uses.
- **Signed_In_User**, **Workshop**, **Role**, **Local_Stack**, **Preview_Environment**: As
  defined in Spec 1.

## Requirements

### Requirement 1: What the queue contains

**User Story:** As a service adviser, I want one row per car that needs my attention, so that I
work through cars, not a pile of duplicate reminders.

#### Acceptance Criteria

1. THE Pit_Wall SHALL show exactly one Queue_Row for each vehicle in the Signed_In_User's current
   Workshop whose Due_Cycle has at least one Cycle_Reminder.
2. THE Pit_Wall SHALL NOT show a Queue_Row for a Due_Cycle whose Cycle_Reminders all have
   `outcome = 'returned'`.
3. THE Pit_Wall SHALL NOT show a Queue_Row built from a `reminders` row whose `service_record_id`
   is not the vehicle's Due_Cycle.
4. THE Pit_Wall SHALL NOT show a Queue_Row for a Due_Cycle whose Lead_Reminder has
   `status = 'opted_out'`.
5. THE Pit_Wall SHALL read only rows of the Signed_In_User's current Workshop, through the Data
   API with the user's own session, so RLS applies to every read.

### Requirement 2: Status of each row

**User Story:** As a service adviser, I want each car's status to follow one clear rule, so that
two people looking at the same car always see the same thing.

#### Acceptance Criteria

1. WHEN any Cycle_Reminder has `outcome = 'not_returned'`, THE Pit_Wall SHALL show the Queue_Row
   as Lost.
2. WHEN the Due_Cycle is Lost_To_Follow_Up, THE Pit_Wall SHALL show the Queue_Row as Lost, with the
   reason "No response".
3. WHEN neither 2.1 nor 2.2 applies AND any Cycle_Reminder has `status = 'booked'`, THE Pit_Wall
   SHALL show the Queue_Row as Booked, with the day from that reminder's `booked_for` (for example
   "Booked Thursday 18 Dec, 10:00").
4. WHEN none of 2.1 to 2.3 applies AND the Lead_Reminder's `status` is `sent`, `delivered` or
   `replied`, THE Pit_Wall SHALL show the Queue_Row as Contacted.
5. WHEN none of 2.1 to 2.4 applies AND Effective_Days is below 0, THE Pit_Wall SHALL show the
   Queue_Row as Overdue.
6. WHEN none of 2.1 to 2.5 applies, THE Pit_Wall SHALL show the Queue_Row as Due soon.
7. THE Pit_Wall SHALL show every status with an icon, a text label and its position, never colour
   alone (`docs/design-system.md` §3).

### Requirement 3: Ranking and the Race Control strip

**User Story:** As a service adviser, I want the most urgent car at the top, so that I start with
the customer most likely to drift away.

#### Acceptance Criteria

1. THE Pit_Wall SHALL order Queue_Rows by Queue_Status in this order: Overdue, Due soon,
   Contacted, Booked, Lost.
2. WITHIN Overdue, Due soon and Contacted, THE Pit_Wall SHALL order Queue_Rows by Effective_Days
   ascending, then by customer name, then by vehicle id.
3. WITHIN Booked, THE Pit_Wall SHALL order Queue_Rows by `booked_for` ascending; WITHIN Lost, by
   Effective_Days ascending.
4. THE Pit_Wall SHALL give each shown Queue_Row a rank, "Priority 1", "Priority 2" and so on, with
   the eyebrow P1, P2…, numbered in the order shown within the active filter.
5. THE Race_Control_Strip SHALL show the number of Queue_Rows that are Overdue or Due soon as
   "N cars need action today", with "1 car needs action today" for one.
6. THE Race_Control_Strip SHALL offer the filters All, Overdue, Due soon, Contacted, Booked and
   Lost, each showing its count, and THE Pit_Wall SHALL show only the matching rows when a filter
   other than All is chosen.
7. WHEN the filter is All, THE Pit_Wall SHALL show Lost rows collapsed under a "No response / lost
   (N)" control that expands them on tap.

### Requirement 4: The row itself

**User Story:** As a service adviser on the workshop floor, I want each row to say who, which car,
why and what to do, so that I don't have to open anything to decide.

#### Acceptance Criteria

1. EACH Queue_Row SHALL show the customer's full name, the vehicle (model and plate), the vehicle's
   last known or estimated mileage, a plain-English reason, a signed delta in days, and the
   status chip.
2. THE reason SHALL name what triggered the due point, for example "Overdue by 12 days", "Due in 5
   days", "Due now by mileage (about 61,200 km)" or "Due in about 400 km".
3. THE signed delta SHALL be Effective_Days with an explicit sign, for example "+9 days" or
   "−12 days".
4. EACH Queue_Row SHALL have at most two visible actions, each at least 48 by 48 CSS pixels: the
   primary action for its status (Requirement 4.5) and "More", which expands the row in place.
5. THE primary action SHALL be "Bring customer in now" (eyebrow "Box, box") for Overdue, "Send on
   WhatsApp" for Due soon, "Book" for Contacted, and "Change booking" for Booked. Both "Bring
   customer in now" and "Send on WhatsApp" open the Send_Sheet. A Lost row SHALL have no primary
   action, only "More".
6. THE expanded row SHALL offer "Book" (or "Change booking"), "Mark lost" (not on a Lost row),
   "Reopen" (only on a row marked lost, Requirement 9.5), and "Open customer" linking to the
   customer's page.
7. EVERY racing term SHALL appear only as a small eyebrow, with its plain-English label beside it,
   at least as large and always visible (`docs/design-system.md` §1–2).
8. THE Pit_Wall SHALL NOT use any word on the design system's "Never use" list, any team or brand
   name, or any third-party logo.

### Requirement 5: The WhatsApp message and link

**User Story:** As a service adviser, I want a ready-written, polite message, so that sending a
reminder takes one tap and reads well.

#### Acceptance Criteria

1. THE Send_Sheet SHALL show the full message text before sending.
2. THE message SHALL include the customer's first name, the workshop's name, the vehicle (model
   and plate), the Due_Cycle's service type, and the due point: the due date ("due on 18 Dec 2026")
   when the trigger is the date, or the due mileage ("due at about 61,000 km") when the trigger is
   mileage.
3. WHEN the Queue_Row is Overdue, THE message SHALL say the service is overdue, with the due date
   or mileage it passed.
4. THE message SHALL end with the sentence "Reply with your current mileage and we'll keep your
   reminders accurate."
5. THE message SHALL contain no cost, no internal note, no technician name and no other customer's
   data.
6. THE final "Send on WhatsApp" action SHALL open `https://wa.me/<number>?text=<message>`, where
   `<number>` is the customer's `whatsapp_e164` without the leading `+`, and `<message>` is the
   message encoded with `encodeURIComponent`.
7. WHEN the customer has no `whatsapp_e164`, THE action SHALL be disabled with the reason "No
   WhatsApp number on file. Add one on the customer's page." and a link to that page.
8. THE "Send on WhatsApp" control SHALL be a plain text button with the project's own neutral chat
   icon (a rectangular speech bubble drawn in the current text colour), and SHALL NOT use the
   WhatsApp logo, its green, a phone-in-bubble shape, or any shape that resembles it.

### Requirement 6: Consent at send time

**User Story:** As a workshop owner, I want a reminder never sent to someone who has withdrawn
consent, even if they withdrew after the reminder was created.

#### Acceptance Criteria

1. WHEN the Send_Sheet opens, THE Pit_Wall SHALL read the customer's WhatsApp_Consent fresh from
   the backend, not from data loaded earlier.
2. IF the WhatsApp_Consent is not given (withdrawn, or no row), THEN THE Send_Sheet SHALL disable
   the final send action and show "This customer hasn't agreed to WhatsApp reminders, or has
   withdrawn. Check their consent on the customer's page." with a link to that page.
3. THE Data_Foundation SHALL reject an update that sets a `reminders` row's `status` to `sent`
   unless the customer's Channel_Consent for that row's own `channel` is given at that moment.
3a. THE Data_Foundation SHALL, as a separate check, reject an update that sets `status` to `sent`
   with a `channel` other than `whatsapp`, because only WhatsApp sends exist in this build.
4. IF that update is rejected for consent, THEN THE Pit_Wall SHALL NOT open the `wa.me` link and
   SHALL show the message from 6.2.
5. THE consent check SHALL use the reminder's own channel only: a `given` consent on another channel
   SHALL NOT allow the send.
6. A customer who withdrew and later gave WhatsApp consent again SHALL be treated as consenting,
   because the latest decision wins.

### Requirement 7: Marking a reminder as contacted

**User Story:** As a service adviser, I want the row to move to Contacted when I send, so that a
colleague doesn't message the same customer again.

#### Acceptance Criteria

1. WHEN the user taps the final "Send on WhatsApp" and the consent check passes, THE Pit_Wall SHALL
   update the Lead_Reminder to `status = 'sent'`, `channel = 'whatsapp'` and `sent_at = now()`
   before opening the `wa.me` link.
2. IF that update fails for a reason other than consent, THEN THE Pit_Wall SHALL NOT open the link
   and SHALL show "We couldn't mark this reminder as sent, so we haven't opened WhatsApp. Please
   try again."
3. WHEN the update succeeds, THE Queue_Row SHALL show as Contacted without a full page reload.
4. WHEN the browser does not navigate to the link, THE Send_Sheet SHALL show an "Open WhatsApp"
   link to the same URL as a fallback.

### Requirement 8: Booking

**User Story:** As a service adviser, I want to record the day and time the customer agreed, so
that the workshop can plan and the row shows "Booked Thursday".

#### Acceptance Criteria

1. THE Book_Sheet SHALL offer a date and a time, each control at least 48 CSS pixels tall.
2. IF the chosen date and time is before the current time in Africa/Lagos, THEN THE Book_Sheet
   SHALL refuse it with "Choose a time from now onwards."
3. IF no date is chosen, THEN THE Book_Sheet SHALL refuse it with "Choose a day for the booking."
4. WHEN a booking is saved, THE Pit_Wall SHALL set the Lead_Reminder's `booked_for` to the chosen
   moment (Africa/Lagos) and `status = 'booked'`.
5. THE Data_Foundation SHALL reject an update that sets `status = 'booked'` with a null
   `booked_for`.
6. WHEN a booked Queue_Row is booked again ("Change booking"), THE Pit_Wall SHALL replace
   `booked_for` with the new moment.
7. A booking SHALL be allowed on a Due soon, Overdue, Contacted or Lost row, and SHALL NOT need a
   WhatsApp send first (the customer may have phoned or walked in).
8. WHEN a row marked lost (any Cycle_Reminder `not_returned`) is booked, THE Pit_Wall SHALL first set
   every `not_returned` Cycle_Reminder back to `pending` (as Reopen does), then save the booking.
9. IF the reopen succeeds and the booking then fails, THEN THE Queue_Row SHALL show its reopened
   status (Due soon, Overdue or Contacted) and THE Pit_Wall SHALL show "We reopened this car but
   couldn't save the booking. Please try booking again." 

### Requirement 9: Mark lost

**User Story:** As a service adviser, I want to close a cycle when a customer clearly isn't coming
back, so that the queue stays honest.

#### Acceptance Criteria

1. "Mark lost" SHALL need a second tap to confirm, labelled "Tap again to mark lost", and SHALL NOT
   use a swipe gesture.
2. WHEN confirmed, THE Pit_Wall SHALL set `outcome = 'not_returned'` on every Cycle_Reminder whose
   `outcome` is `pending`.
3. WHEN that update succeeds, THE Queue_Row SHALL show as Lost.
4. THE wording SHALL stay calm and respectful about the customer ("No response", "needs a call"),
   never "lost cause".
5. A Staff_Role user SHALL be able to "Reopen" a row marked lost from "More". Reopen SHALL need no
   confirmation tap and SHALL set every Cycle_Reminder whose `outcome` is `not_returned` back to
   `pending`.
6. WHEN a reopen succeeds, THE Queue_Row SHALL show the status Requirement 2 gives it without the
   `not_returned` rule (for example Overdue, or Lost "No response" when that still applies).
7. "Reopen" SHALL NOT appear on a row that is Lost only because it is Lost_To_Follow_Up (nothing is
   stored to undo); booking such a row moves it out of Lost under Requirement 11.1.

### Requirement 10: Returned

**User Story:** As a workshop owner, I want a cycle to count as returned when the customer is
actually serviced again, so that the return rate measures real visits.

#### Acceptance Criteria

1. WHEN a `service_records` row with `status = 'completed'` is inserted for a vehicle, or an
   existing row's `status` changes to `completed`, THE Data_Foundation SHALL set
   `outcome = 'returned'` on every reminder of that vehicle's earlier service records whose
   outcome is not already `returned`.
2. "Earlier" SHALL mean a service record of the same vehicle, other than the new one, whose
   `last_service_date` is on or before the new record's `last_service_date` (a missing date counts
   as earliest).
3. A reminder with `outcome = 'not_returned'` SHALL become `returned` under 10.1: the customer did
   come back.
4. THE rule SHALL run inside the same transaction as the service record write, so
   `record_service`, the CSV import and any other writer get the same result.
5. THE rule SHALL NOT change any reminder of another vehicle or another Workshop.

### Requirement 11: Lost-to-follow-up

**User Story:** As a service adviser, I want customers who went quiet to drop into "No response"
automatically, so that I can give them a call.

#### Acceptance Criteria

1. THE Pit_Wall SHALL treat a Due_Cycle as Lost_To_Follow_Up when its 0-day Cycle_Reminder has a
   `sent_at` more than 7 days before now, no `customer_replies` row exists for any of its
   Cycle_Reminders, no Cycle_Reminder is booked, and none is returned.
2. THE Pit_Wall SHALL NOT treat a Due_Cycle as Lost_To_Follow_Up when its 0-day reminder was never
   sent (that row stays Overdue).
3. Lost_To_Follow_Up SHALL be computed when the queue loads and SHALL NOT be written to the
   database, so a reply captured later (Spec 4b) or a booking moves the row out of Lost on the
   next load.

### Requirement 12: Workshop Health strip

**User Story:** As a workshop owner, I want two honest numbers about how the reminders are doing,
so that I can see the value without reading a report.

#### Acceptance Criteria

1. THE Workshop_Health_Strip SHALL show "Return rate" as the share of resolved Due_Cycles that
   returned, where resolved means returned or Lost (Requirement 2.1 or 2.2), over the Workshop's
   whole history, with the counts beside it, for example "82% — 9 of 11 came back for a service".
2. WHEN fewer than 3 Due_Cycles are resolved, THE strip SHALL show "Not enough history yet" for
   Return rate instead of a percentage.
3. THE Workshop_Health_Strip SHALL show "Mileage estimate accuracy" as "within X%", where X is the
   median of the absolute `odometer_readings.error_pct` values with `read_at` in the last 30 days,
   rounded to a whole number.
4. WHEN fewer than 3 such readings exist, THE strip SHALL show "Not enough readings yet" for
   Mileage estimate accuracy.
5. Tapping either number SHALL show a one-line plain-English definition of it: for Return rate,
   "Of the cars whose reminders have finished, how many came back for a service."; for Mileage
   estimate accuracy, "How close our mileage estimates were to real readings in the last 30 days."
8. THE strip SHALL NOT state or imply that a reminder caused a visit (no "thanks to reminders",
   "won back" or similar).
9. THE strip SHALL show no trend arrows in this build.
6. WHILE in a Demo_Session, THE strip SHALL show "Figures from fictional demo data" beside both
   numbers.
7. THE strip SHALL show no decorative gauges.

### Requirement 13: Empty, loading, error and offline states

**User Story:** As a new workshop, I want the home screen to tell me what to do first, and to tell
me plainly when something goes wrong.

#### Acceptance Criteria

1. WHEN the Workshop has no vehicles, THE Pit_Wall SHALL show the "Getting started" state (eyebrow
   "Formation lap") with "Add a customer" and "Import a spreadsheet" actions, and the line
   "Reminders appear here the morning after a car's service is recorded."
2. WHEN the Workshop has vehicles but no Queue_Rows, THE Pit_Wall SHALL show "No cars need action
   today. New reminders are added every night."
3. WHILE the queue is loading, THE Pit_Wall SHALL show "Loading today's reminders…" in a polite
   live region.
4. IF loading fails, THEN THE Pit_Wall SHALL show "We couldn't load today's reminders. Check your
   connection and try again." with a "Try again" button, and SHALL NOT show a stack trace or raw
   error.
5. WHILE the browser reports it is offline, THE Pit_Wall SHALL show the amber banner "Offline —
   showing last saved data" when a list is already on screen, or "Offline — we'll load your list
   when you're back online" when none is.
6. WHILE offline, THE Pit_Wall SHALL disable "Send on WhatsApp", "Book" and "Mark lost" with the
   reason "You're offline."
7. EVERY failed action SHALL leave the row as it was and show a specific, friendly message naming
   the action.

### Requirement 14: Roles and privacy

**User Story:** As a workshop owner, I want mechanics to keep seeing vehicles only, so that
customer contact details stay with the front desk.

#### Acceptance Criteria

1. WHEN a Signed_In_User whose Role is `mechanic` opens `#/app`, THE App SHALL send them to
   `#/mechanic`.
2. THE Pit_Wall's data layer SHALL NOT request `reminders`, `customers`, `current_consents`,
   `consents` or `customer_replies` for a mechanic.
3. THE Pit_Wall SHALL NOT request `service_costs` for any role.
4. THE Data_Foundation SHALL keep returning zero `reminders`, `customers` and `customer_replies`
   rows to a mechanic, and SHALL reject a mechanic's update of a `reminders` row (Spec 1's policies,
   unchanged).
5. THIS spec SHALL NOT change any existing RLS policy or grant.

### Requirement 15: Look, feel and accessibility

**User Story:** As a mechanic or adviser with one hand free in bright sunlight, I want big, clear
controls that work on my phone.

#### Acceptance Criteria

1. THE Pit_Wall SHALL work at a 360 CSS pixel viewport width with no sideways scrolling.
2. EVERY interactive control SHALL be at least 48 by 48 CSS pixels.
3. THE Pit_Wall SHALL use only the design-system tokens and SHALL work in both Daylight and Night,
   with text contrast of at least 4.5:1 in each.
4. EVERY interactive control SHALL show the design system's visible focus ring when focused by
   keyboard.
5. THE Pit_Wall SHALL use semantic HTML (`main`, `ul`/`li` for the list, `button`, `a`), with each
   bottom sheet as a labelled dialog that returns focus to the control that opened it.
6. WHEN a row's status changes, THE Pit_Wall SHALL announce the change in an `aria-live="polite"`
   region, for example "Ada Okafor's reminder marked as sent".
7. THE Pit_Wall SHALL work at 200% text zoom without sideways scrolling.
8. THE Pit_Wall's motion SHALL follow `docs/design-system.md` §7, and under reduced motion SHALL
   change instantly.

### Requirement 16: Demo data for the queue

**User Story:** As a judge trying the live demo, I want the queue to show every status and both
health numbers, so that the product makes sense in under a minute.

#### Acceptance Criteria

1. AFTER each demo reset and the Reminder_Job run that follows it, THE Demo_Workshop SHALL show at
   least one Queue_Row with each status: Overdue, Due soon, Contacted, Booked and Lost (one
   marked lost and one "No response").
2. THE Demo_Workshop SHALL have at least 3 resolved Due_Cycles after a reset, so Return rate shows
   a percentage.
3. THE demo data SHALL stay fictional: names already in the seed, `+234 800 000 0xxx` numbers,
   `DEM` plates and the make "Demo"; no brand names.
4. THE Demo_Workshop's withdrawn-consent customer SHALL still have no reminder sent, and the Send
   action for any of their rows SHALL be disabled under Requirement 6.

### Requirement 17: Delivery rules

**User Story:** As the project owner, I want this spec to follow the same rules as the others.

#### Acceptance Criteria

1. THE Delivery_Process SHALL NOT add any AWS service or any new npm package (runtime or
   development).
2. ANY database change SHALL be a new migration file, shown in full in the design and applied only
   after the user approves it; no applied migration SHALL be edited.
3. THE Delivery_Process SHALL NOT change the Reminder_Job Lambda in this spec.
4. ANY change to an existing Spec 1, Spec 2 or Spec 3 test SHALL be listed in the design and made
   only after the user approves it.
7. THE repository SHALL include a `THIRD_PARTY_NOTICES` file naming Lucide and carrying its ISC
   licence text, because the icons are Lucide shapes.
8. `docs/product-spec.md` SHALL drop the "no visit 30 days after due → not_returned" rule, and
   `docs/design-system.md` SHALL note that the Workshop Health strip shows all-time figures with
   no trend arrows in this build.
5. Deployment SHALL be to `preview` only, through `npm run deploy:preview`, after the user's
   go-ahead.
6. Every user-facing string SHALL be clear Nigerian English and SHALL be checked against this
   document before release.

### Requirement 18: Tests

**User Story:** As a developer, I want the rules above proven by tests, so that they keep holding
as later specs build on them.

#### Acceptance Criteria

1. Property tests (fast-check, at least 100 runs locally) SHALL cover status selection
   (Requirement 2), ordering and ranking (Requirement 3), message building (Requirement 5.2–5.5),
   the `wa.me` URL (Requirement 5.6), Lost_To_Follow_Up (Requirement 11) and both health numbers
   (Requirement 12.1–12.4).
2. Integration tests against the Local_Stack SHALL cover the consent-at-send rule (6.3, 6.5), the
   booking rule (8.5), the returned rule (10.1–10.5) and the mechanic boundary (14.2, 14.4).
3. A rendering test SHALL prove that the rendered Pit_Wall contains no `<img>` element, no
   design-system "Never use" term and no brand name, that the chat icon is the project's own
   inline SVG drawn with `stroke="currentColor"` and no `fill` colour, and that every Queue_Row has
   an icon, a text label and a rank.
4. An integration test SHALL prove that, after a demo reset followed by a scoped Reminder_Job run
   on the Local_Stack, every Queue_Status appears in the Demo_Workshop and Return rate shows a
   percentage (Requirement 16.1, 16.2).
5. Integration tests SHALL cover Reopen and booking a marked-lost row (Requirements 8.8, 9.5),
   and the audit rows for reminder writes (Requirement 19).
6. Property tests SHALL cover the shared date formatter (Requirement 20).

### Requirement 19: Audit of reminder changes

**User Story:** As a workshop owner, I want every change to a reminder recorded, so that I can see
who sent, booked, marked lost or reopened a customer's reminder.

#### Acceptance Criteria

1. WHEN a `reminders` row is inserted, updated or deleted, THE Data_Foundation SHALL insert one
   `audit_log` row with the workshop id, actor, action, `entity = 'reminders'`, the reminder id and
   the time, using Spec 1's existing `private.write_audit_log()` function unchanged.
2. THE actor SHALL be the Signed_In_User's id for a staff action, and `system` for the
   Reminder_Job, the demo reset and the returned rule when run by `service_role`.
3. THE audit row SHALL record only identifiers and the action, never a reminder's dates, status,
   channel or outcome (Spec 1, Requirement 14.3).
4. THE audit SHALL be inside the same transaction as the reminder change.

### Requirement 20: One date format everywhere

**User Story:** As a service adviser, I want every date to read the same way, so that "Sept" and
"Dec" never sit side by side.

#### Acceptance Criteria

1. THE App SHALL format a calendar date as day, three-letter month and four-digit year, for example
   "18 Dec 2026" and "1 Sep 2026", with no other month spelling.
2. THE App SHALL format a booking moment as three-letter weekday, day, three-letter month and 24-hour
   time in Africa/Lagos, for example "Thu 18 Dec, 10:00".
3. THE App SHALL format the header date as three-letter weekday, day, three-letter month and year,
   for example "Mon 15 Dec 2026".
4. Every screen, the WhatsApp message and the header SHALL use the same shared formatter functions,
   and no component SHALL call `Intl.DateTimeFormat` or `toLocaleDateString` for a user-facing date.
5. THE formatter SHALL return "no date" for a missing or invalid value, never throw.

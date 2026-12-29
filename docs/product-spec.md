# Nineties Auto Care — Product Spec (competition build)

*Built for the AWS "Amplify Your Ideas" competition · Category: Commercial Potential · All people and data in this project are fictional.*

## 1. The problem and who it's for
**Nineties Auto Care helps a Lagos workshop bring customers back on time — and catch the ones about to leave.**

- **Tunde** (fictional) is a service adviser at a long-established workshop in Lagos. Services are tracked in a paper book, so reminders depend on memory, and he only notices a customer has gone elsewhere when they stop coming.
- **Bola** (fictional) lives in Ogun State and drives into Lagos for work every day. Her car reaches its service mileage weeks before a date-based reminder would fire.

**Market:** Greater Lagos — Lagos and nearby Ogun towns — where long daily drives make mileage-based reminders essential. Made for Lagos workshops. Designed for any workshop.

## 2. How it works: a closed loop
**Remind → Reply → AI understands → Action → Customer returns (or not) → System learns → Remind…**

## 3. Features in this build
| # | Feature | What it does |
|---|---|---|
| F1 | Sign-in, roles, workshop separation | Staff sign in; roles (owner, manager, service adviser, mechanic) control what each person sees; each workshop's data is separated inside the database with row-level security, so many workshops can share the app safely. |
| F2 | Customer & vehicle records + CSV import | Add, edit and search customers, vehicles and service records; import a spreadsheet; phone numbers and plates are tidied automatically; possible duplicates (same phone, plate or VIN) are shown for staff to decide — never merged automatically. |
| F3 | Daily reminder engine | Every night (02:00 Lagos time, so the day's list is ready before the workshop opens) a scheduled job finds vehicles due by **date** or by **estimated mileage**, at 30, 14, 7 and 0 days before; never creates a duplicate; skips anyone without consent or who opted out. |
| F4 | Pit Wall queue, one-tap WhatsApp and booking *(built)*; AI reply sorting *(built, Spec 4b)* | **Built:** the queue lists overdue, due soon, contacted, booked and lost rows; each row opens WhatsApp with a ready-written message, but only when the customer has given consent for WhatsApp; staff can book, change a booking, mark a row lost and reopen it. **Spec 4b, built:** the customer's reply comes back in via **paste**; AI sorts it into book / reschedule / unhappy / stop / other and picks out any mileage mentioned; a person always confirms; unhappy customers are flagged for a call-back. The Workshop Health strip shows a third figure, "AI agreed with staff". |
| F5 | QR service passport *(built, Spec 5)* | A public page per vehicle, reachable by a QR sticker, laid out as in `docs/design-system.md` §6 — useful when the car is sold. It shows the next service due (date or mileage, with how much of the interval is used and the word On schedule, Due soon or Overdue), the vehicle's make, model, year, fuel type and masked plate with a generic car drawing, and a "Service history" of completed services newest first (date, mileage, plain-English service type and a record reference), each carrying a "Recorded by [workshop]" stamp. The stamp says only that the workshop recorded the entry, and makes no other claim about it. A "Contact workshop" button and a per-entry "Report an error" link go to the **workshop's** number only. It never shows the owner's name, phone, email or address, the VIN, the full plate, prices, technician, notes or internal codes. The footer reads "This passport shows the workshop's own records only. No owner contact details or prices are published." See "Passport rules" under §5 for how the records are protected and corrected. |
| S1 | Works during network drops *(stretch goal)* | Today's list opens with no signal; logged replies sync later. |

**Not in this build (roadmap):** fully automatic WhatsApp messaging (WhatsApp Business API), SMS/email/voice, online payments, photo uploads, Excel import. The data model leaves room for each.

**Why click-to-chat WhatsApp:** it works today with no approvals or fees, on the WhatsApp every Lagos customer already uses. Fully automatic messaging is the next roadmap step.

## 4. Architecture
```
Staff phone/laptop (browser, mobile-first, installable on Android)
        │
        ▼
AWS Amplify (new Amplify, free Basic plan, eu-west-1)
 ├─ Hosting: React single-page app
 ├─ Small server API (/api/*) — only for the AI call
 │     └─ Amazon Bedrock (Amazon Nova) via Amplify's Bedrock integration, permission for one model only
 └─ Backend: PostgreSQL + sign-in + Data API, row-level security on every table
        ▲
        │ server-side only
AWS Lambda daily reminder job ◄── Amazon EventBridge Scheduler (daily, 02:00 Africa/Lagos)
        (defined as infrastructure as code with AWS SAM)
```
New Amplify has no built-in scheduled jobs, so the daily job runs as a Lambda function triggered by EventBridge Scheduler.

## 5. Data model
Every business table includes `workshop_id` and is protected by row-level security.

| Table | Key fields |
|---|---|
| `workshops` | id, name, city, whatsapp_number, default_km_per_day (starts at 30), created_at |
| `workshop_members` | workshop_id, user_id, role (`owner` / `manager` / `service_adviser` / `mechanic`) |
| `customers` | id, workshop_id, full_name, phone_e164, whatsapp_e164, email, address, customer_type, preferred_channel, notes, created_at |
| `consents` | id, customer_id, channel, purpose (`service_reminders` / `marketing`), status (`given` / `withdrawn`), captured_at, captured_by, source |
| `vehicles` | id, workshop_id, customer_id, make, model, year, vehicle_use (`private` / `ride_hailing` / `fleet` / `commercial`), plate_normalised, vin, fuel_type, body_type (`saloon` / `suv` / `pickup` / `hatchback`, optional; picks the passport's car drawing), current_mileage, mileage_updated_at, km_per_day, km_per_day_source (`own_history` / `workshop_average` / `default`), notes |
| `odometer_readings` | id, workshop_id, vehicle_id, reading_km, read_at, source (`service_visit` / `customer_reply` / `staff`), confirmed_by, estimate_at_time, error_pct |
| `service_records` | id, workshop_id, vehicle_id, last_service_date, service_interval_days, last_service_mileage, mileage_interval, next_due_date, next_due_mileage, service_type, parts_used, labour_cost, total_cost, technician, status, notes, invoice_reference, photos, warranty_period_days, recorded_at, replaced_at, corrects_record_id |
| `reminders` | id, workshop_id, vehicle_id, service_record_id, trigger (`date` / `mileage`), lead_days (30/14/7/0), due_on, status (`queued` / `sent` / `delivered` / `failed` / `replied` / `booked` / `opted_out`), channel, sent_at, outcome (`returned` / `not_returned` / `pending`); unique (service_record_id, lead_days) |
| `customer_replies` | id, reminder_id, reply_text, capture_method (`share` / `paste`), ai_category, ai_confidence, ai_reason, ai_extracted_mileage, needs_callback, reviewed_by, reviewed_at |
| `vehicle_passports` | vehicle_id, workshop_id, public_token (random, 32 hex characters), active, issued_at |
| `service_record_corrections` | id, workshop_id, record_id (unique: a record is corrected once), kind (`replaced` / `withdrawn`), corrected_by, corrected_at, reason (3 to 200 characters) |
| `audit_log` | id, workshop_id, actor, action (`insert` / `update` / `delete` / `correct` / `reissue`), entity, entity_id, at |

- `next_due_date = last_service_date + service_interval_days`; `next_due_mileage = last_service_mileage + mileage_interval`.
- When a new service record is saved, every open reminder in the previous cycle becomes `outcome = returned`. `not_returned` is written only when staff tap **Mark lost** (and **Reopen** sets it back to `pending`). A cycle with no reply, no booking and no return, whose 0-day message was sent more than 7 days ago, shows on the Pit Wall as "No response"; that status is worked out when the queue loads and is never stored. The Pit Wall shows the all-time return rate: cycles that came back for a service, out of those that came back or are lost.
- The public passport is served by a database function (`get_vehicle_passport`) readable by anonymous users with the token. It returns the workshop's name and WhatsApp number, the vehicle's make, model, year, fuel type, body type and masked plate, and for each current completed service its date, type, mileage, next-due figures, a record reference and the date of any correction. It returns no owner detail, no VIN, no full plate, no cost, no technician and no note. A wrong, malformed, re-issued or switched-off token returns nothing, and the page shows "This passport link is no longer valid".
### Passport rules
- **Creating a passport:** owners, managers and service advisers can create a vehicle's passport; mechanics cannot see it. The token is random (32 hex characters). The staff panel shows the link, a copy button and a QR sticker to print. Creating the passport locks the vehicle's completed service records from that moment.
- **Record reference:** `upper(left(md5(service_record.id::text), 8))`, shown on each passport entry as "Record XXXXXXXX". It is stable for one record, differs between records and does not reveal the id.
- **The lock:** a completed service record of a vehicle that has a passport cannot be edited in place by any user or Data API role. What the passport shows or derives is locked: vehicle, date, mileage, interval in days and in km, service type, and the record's own bookkeeping values. Technician, notes, parts, photos, warranty and costs stay editable. No Data API role has permission to delete a service record (see the decision on deletion below). The staff screen shows "Locked: on the vehicle passport".
- **Corrections:** only an owner or manager can correct a locked record, through `correct_service_record`, with a reason of 3 to 200 characters. A record can be corrected once. There are two kinds, written in one database transaction:
  - **Replace:** the corrected details become a new completed record (service type and date are required). It copies the old record's private fields, but not its cost, which stays with the original. The old record becomes `cancelled`, is stamped `replaced_at` and is frozen for good.
  - **Withdraw:** the old record is frozen the same way and nothing replaces it. It no longer appears on the public passport.
  - A correction is not a visit: it writes no odometer reading, does not change the vehicle's current mileage and does not mark any reminder as returned. It writes one `correct` row to the audit log (identifiers only, never the reason).
- **What each role sees of a correction:** every role sees the "Corrected" label on the old record in the staff service history. Only an owner or manager sees the reason, who corrected it and when (the `service_record_corrections` table is readable by owners and managers only, and no Data API role can write to it). The public passport shows a replacement as "Corrected on [date]" and never shows the reason or who.
- **Re-issue:** an owner or manager can re-issue a passport. The token is replaced in one step, the old link and sticker stop working at once, the old token is stored nowhere, and one `reissue` row goes to the audit log. A new sticker must be printed.
- **Demo passport rule:** the demo vehicle's passport (fixed token, always active) cannot be changed or re-issued by anyone, and no other token can be created for that vehicle. The nightly demo reset deletes and recreates it with the same token, using no exemption. The demo vehicle is the made-up "Orbit Crossover Two" (fictional make and model); its latest record is an oil and filter change, with a tyre rotation and a brake pads replacement before it.

## 6. Reminder rules
1. Daily at 02:00 Lagos time, for each vehicle's latest service record that is not cancelled (older records never trigger a reminder):
   - **Date trigger:** days until `next_due_date` is 30, 14, 7 or 0 (or overdue).
   - **Mileage trigger:** estimated mileage today = last known reading + `km_per_day` × days since that reading; trigger at the same lead points by estimated distance to `next_due_mileage`.
2. Whichever comes first wins; never twice for the same record and lead point.
3. Skip if there is no `given` consent for `service_reminders` or the customer opted out.
4. New reminders are `queued` and shown as "Today's reminders"; staff tap **Send on WhatsApp** → `sent`. The message ends: *"Reply with your current mileage and we'll keep your reminders accurate."*
5. Reply captured → AI suggests a category → staff confirm → status updates; unhappy sets `needs_callback`.
6. No reply 7 days after the 0-day reminder → lost-to-follow-up list.

### Self-correcting mileage
- Every real reading (service visit, staff entry, or a mileage from a reply that staff confirmed) is stored with what the system had estimated and the % error.
- Each vehicle's `km_per_day` is recalculated every night from its own readings: the distance between its earliest and latest confirmed readings, divided by the days between them. This needs at least two readings at least 14 days apart, and a result below 0 or above 1,000 km a day is rejected as implausible.
- Vehicles without that history use the workshop's average for the same vehicle use (once 5+ other vehicles of that use have their own history), otherwise a default by vehicle use (decision D23; see §10).
- Dashboard card: "Mileage estimates are now within X% of actual readings" (median error, last 30 days).

### AI reply sorting
- Output: one of `book | reschedule | unhappy | stop | other`, a confidence, a one-line reason, and any odometer figure mentioned (e.g. "48k" → 48,000).
- Handles English, Nigerian Pidgin and mixed text. A person always confirms before anything changes.
- Only the reply text is sent to the model — never names or phone numbers.
- A test set of at least 30 fictional replies (English, Pidgin, mixed) with expected labels; accuracy reported in the README.

## 7. CSV import
Template columns: customer name, phone, WhatsApp, email, plate, VIN, make, model, year, vehicle use, last service date, last service mileage, service type, interval days, interval km, consent (Y/N).
Validation: required fields; Nigerian phone normalisation (080… → +23480…); plates upper-case without spaces; dates DD/MM/YYYY. Possible duplicates (phone, then plate, then VIN) are shown for staff to merge or skip.

## 8. Security and privacy
- Row-level security on every table; deny by default.
- Role-appropriate access: owners/managers see everything in their workshop; service advisers manage customers and reminders; mechanics see vehicles and records and can add mileage readings.
- No secrets in code; the AI permission covers one model only; the Lambda has least privilege; an audit log records changes and consent updates.
- Consent per customer and purpose; one-tap opt-out; no marketing messages; privacy notice page in the app.
- Designed with the Nigeria Data Protection Act 2023 in mind.

## 9. Build order
1. Data foundation — tables, row-level security, roles, fictional demo data, isolation tests.
2. Records and CSV import.
3. Reminder engine with self-correcting mileage and outcomes (Lambda + EventBridge Scheduler, AWS SAM).
4a. Pit Wall queue, WhatsApp links and booking (built).
4b. Paste reply capture and AI (built).
5. QR service passport (built).
6. *(Stretch)* Offline list.
7. Polish, tests and README.
## 10. Key decisions

Short, public-safe record of decisions later specs need to find without re-deriving them. No costs or other commercially sensitive figures here — see the project's own decision log for those.

### D9 — One AI feature, one scheduled daily job, no other new AWS services

One AI feature via Amplify's Bedrock integration plus one scheduled daily job (Lambda +
EventBridge Scheduler); no other new AWS services.
The Lambda's own deployment plumbing (CloudFormation stack, SAM artifact bucket, log group) comes with any Lambda deploy and is not a new service.

### D23 — Default km/day by vehicle use (approved 11 Dec)

A vehicle's estimated daily mileage (`vehicles.km_per_day`) comes from a three-tier fallback:

1. The vehicle's own odometer history, once it has enough readings.
2. The workshop's own average for vehicles of the same `vehicle_use`, once 5+ such vehicles have history.
3. A default by vehicle use (this decision), used only when neither of the above applies yet.

The tier-3 defaults, by `vehicles.vehicle_use`:

| Vehicle use | Default km/day |
|---|---|
| Private (`private`) | 12 |
| Ride-hailing / taxi (`ride_hailing`) | 30 |
| Commercial — delivery, business (`commercial`) | 30 |
| Company / fleet (`fleet`) | 90 |

These replace the single workshop-wide default that an earlier build kept as a `workshops.default_km_per_day` column. That column still exists in the database (unused by this fallback) as a possible future per-workshop override, not removed, and not written to by the app. The constants themselves live in code (`src/lib/kmPerDay.ts`), read by the reminder engine that computes `km_per_day` — not by this build, which only writes odometer readings.

### Phone normalisation rule (confirmed with D23)

`normalisePhone` (`src/lib/normalisePhone.ts`) reads a locally- or internationally-formatted phone number and returns E.164 (`^\+[1-9]\d{7,14}$`) or a typed error:

- A leading `+` or `00` means international, the same as actually dialling it (`00` is the standard ITU prefix for Nigeria, the UK and most of the world outside North America).
- Whatever is left after removing the trunk prefix (domestic reading) or `+`/`00` and the calling code (international reading) — the national number — must start with a non-zero digit (`1`-`9`) and fit the country's expected length. No supported country's national numbers start with `0`, so a candidate that starts with `0` under every reading is rejected outright (e.g. `000000000` is invalid for every supported country, never guessed at as a plausible domestic number).

Supported countries and their rules live in a small table (`COUNTRY_RULES`), starting with Nigeria (`NG`), the United Kingdom (`GB`) and the United States (`US`); a new country is one more table entry, not a new code path.

### D47 — Accepted limit: mileage accuracy after a void (accepted 16 Dec 2026)
A reading's error_pct is written once and never changes. If an earlier reading is voided later, the error_pct of the next reading, which was measured against it, stays in the Mileage estimate accuracy figure. Only the voided reading's own error_pct is left out. Removing it would need a new link between the two readings.
### D53 — Accepted limit: no delete guard on locked service records (accepted 29 Dec 2026)
A completed service record of a vehicle with a passport is locked against in-place changes by a database trigger. No guard is added against deleting such a record. A delete guard would have to exempt the nightly demo reset, which deletes and recreates the demo records, and an exemption is a way round the lock that any caller could copy. Deletion stays closed by privileges instead: no Data API role holds DELETE on `service_records`, and `reset_demo_workshop()` can be run by `service_role` only. A `service_role` caller can still delete rows, as it can for every table. That is the same trust boundary as the nightly reminder job and the demo reset. The lock covers in-place changes by users and by any role through the Data API. It does not cover a holder of service credentials deleting rows.

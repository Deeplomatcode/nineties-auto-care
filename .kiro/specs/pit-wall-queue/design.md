# Design Document

## Overview

Spec 4a replaces the `#/app` placeholder ("The reminders queue is coming in a later spec") with the
Pit Wall: a ranked list built from the reminders the nightly Reminder_Job creates, one row per car,
each with one obvious action. Staff send a ready-written WhatsApp message through a `wa.me` link,
book the customer in, or mark the cycle lost. A service recorded for the car closes the cycle as
returned. The Workshop Health strip turns those outcomes and Spec 3's `error_pct` into two numbers.

Almost everything is client-side code over data the Signed_In_User can already read. Four small
migrations, approved by the user on 15 Dec (M4 is new in this revision; each final file is shown
again before it is applied):

1. **M1 — returned on service.** A trigger on `service_records` that marks the vehicle's earlier
   cycles' reminders `returned` when a completed service is written (Requirement 10).
2. **M2 — reminder update rules.** A `BEFORE UPDATE` trigger on `reminders` that refuses
   `status = 'sent'` unless the customer's consent for the reminder's own channel is given, refuses
   a send on any channel other than WhatsApp as a separate check, and refuses `status = 'booked'`
   without `booked_for` (Requirements 6.3, 6.3a, 8.5).
3. **M3 — demo history.** `reset_demo_workshop()` gains a block that seeds a short, fictional
   reminder history, so the demo shows every status and a real Return rate (Requirement 16).
4. **M4 — audit reminders.** One trigger that sends `reminders` writes to Spec 1's existing
   `private.write_audit_log()` (Requirement 19).
5. **M5 — booking rule on transition (15 Dec).** Replaces M2's function so the booking rule fires
   only when a reminder moves into `booked` without a time, or a booked reminder loses its
   `booked_for`. Everything else in M2 is unchanged.
6. **M6 — recent demo readings (15 Dec).** `reset_demo_workshop()` gains three recent staff
   readings, and the matching `current_mileage`, for the demo cars whose only reading was months
   old, so every demo mileage estimate is plausible.

No RLS policy or grant changes. No new AWS service or npm package. The Reminder_Job Lambda is not
touched.

## What exists today (facts checked in the repo)

| Fact | Where |
|---|---|
| Staff (`owner`, `manager`, `service_adviser`) can `SELECT` reminders and `UPDATE` only `status`, `outcome`, `sent_at`, `channel`, `booked_for`; mechanics have no reminders policy at all | `migrations/20261210230307_reminders_and_replies.sql` |
| Mechanics have no `SELECT` on `customers`, `consents`, `customer_replies` or `service_costs`; all roles can read `vehicles`, `service_records`, `odometer_readings` | Spec 1 access matrix, `data-foundation/design.md` |
| `current_consents` is a `security_invoker` view, "latest decision wins" per customer, channel and purpose | `migrations/20261210212228_customers_and_consents.sql` |
| `record_service` writes a completed service record but never touches `reminders`; nothing sets `outcome = 'returned'` today | `migrations/20261213090235_record_service_function.sql` |
| The Reminder_Job queues at most one reminder per Due_Cycle per run, never back-fills, and skips existing smaller lead times (a 23505 duplicate is not a failure) | Spec 3, `functions/daily-reminder-job/steps.mjs` |
| `effectiveDaysToDue`, `estimatedCurrentMileage`, `selectDueCycle` and the D23 defaults are pure functions in `src/lib/` | Spec 3 |
| After a reset the Demo_Workshop has 12 customers (one with WhatsApp consent withdrawn), 15 vehicles and 22 service records, and no contacted, booked, lost or returned reminders | `reset_demo_workshop()` |
| `#/app` renders `Home.tsx`, a placeholder; `tests/home.test.ts` asserts it links to Customers | Spec 2 |
| **Reminder changes do not reach `audit_log` today.** The audit trigger is on exactly 8 tables (workshops, workshop_members, customers, consents, vehicles, service_records, service_costs, vehicle_passports); `reminders` and `customer_replies` are not among them. `private.write_audit_log()` already handles any table with plain `id` and `workshop_id` columns in its default branch, so `reminders` needs only a trigger | local catalog, `migrations/20261210232943_audit_log.sql`, `20261211193736_audit_log_actor_fix.sql` |
| `formatDisplayDate` uses `Intl.DateTimeFormat('en-GB', { month: 'short' })`, which gives "Sept" for September in current ICU data; `Header.tsx` formats its own date separately | `src/lib/display.ts`, `src/components/Header.tsx`, `tests/vehicles-history.test.ts` ("1 Sept 2026") |

## Key decisions

| Decision | Why |
|---|---|
| The queue is assembled in the browser from 7 plain Data API reads, by one pure function `buildPitWall()` | No new database surface to secure, and RLS applies to every read as it is. A pure function can be property-tested at hundreds of cases with no database. Workshop sizes in scope (hundreds of vehicles) fit comfortably in a few paged reads |
| One row per Due_Cycle, with a fixed precedence: Lost → Booked → Contacted → Overdue → Due soon | The Reminder_Job can add a 7-day or 0-day reminder to a cycle that was already contacted or booked. Rolling the cycle up by precedence means a booked car never re-appears as "Due soon" just because the job added a newer row |
| Effective_Days in the UI uses the same `src/lib` functions and the same rate rule as the Reminder_Job (stored `km_per_day`, else the vehicle use's D23 default, else private's) | The row's reason and the job's decision can never disagree about whether a car is due |
| Consent is checked twice at send time: read fresh when the Send_Sheet opens (to disable the button with a reason), and enforced by the database on the `sent` update (M2) | The fresh read gives a plain reason before the user taps. The trigger makes "no send without consent" a database fact, not trust in the UI, matching the project rule that permissions are enforced server-side |
| The reminder is marked `sent` before the `wa.me` link opens, and the link opens only if that update succeeds | A refused update (consent withdrawn a second ago, or no connection) must never be followed by a message going out |
| Lost_To_Follow_Up is computed on load, not stored | A reply captured in Spec 4b, or a booking, takes the row out of Lost with no clean-up job. Only an explicit "Mark lost" writes `not_returned` |
| `returned` is set by a database trigger on `service_records` (M1), not by app code | `record_service`, the CSV import and any later writer all get the same result, inside the same transaction as the service record |
| Return rate counts resolved cycles only: returned ÷ (returned + Lost), all-time, with the counts shown and the words "came back for a service" | An honest number that does not reward cycles still in progress, shows how small the sample is, and claims only that the car came back, not that the reminder caused it. No trend arrows in this build (user decision, 15 Dec) |
| "Reopen" undoes "Mark lost" (`not_returned` → `pending`), and booking a marked-lost row reopens it first | A mistaken Mark lost, or a customer who calls back, is put right in one tap; nothing is deleted, and the audit log keeps both changes |
| Consent at send is checked for the reminder's own `channel`, and "WhatsApp only in this build" is a separate check | When SMS or another channel arrives later, the consent rule already holds for it; only the second check needs relaxing |
| One shared, ICU-independent date formatter (`src/lib/display.ts`) with fixed English month and weekday names, and Africa/Lagos as a fixed UTC+1 offset | Every screen reads the same ("1 Sep 2026", never "1 Sept 2026"), the output does not depend on the runtime's ICU version, and it is trivially property-testable |
| Reminder writes are audited by adding one trigger that calls the existing `private.write_audit_log()` | Same mechanism, same identifiers-only rule and same `system` actor for `service_role` as every other audited table; no new function |
| The Reminder_Job skipping booked cycles is deferred to polish (a small Lambda change) | The queue already hides a booked cycle's extra reminder by precedence (Requirement 2.3), so nothing is wrong in the meantime |
| The offline banner is in scope | It costs one `online`/`offline` listener and a CSS class |
| Icons are inline SVG drawn with `stroke="currentColor"`, Lucide shapes (ISC licence), the same way `Header.tsx` already draws its settings icon | No new package; the chat icon is Lucide's rectangular `message-square`, which looks nothing like the WhatsApp mark |

## Architecture

```mermaid
flowchart TD
    subgraph Browser["Browser (React SPA)"]
        Screen["PitWallScreen (#/app)"]
        Data["src/pitWall.ts — loadPitWall(client, workshopId)"]
        Pure["src/lib/pitWall.ts — buildPitWall(input, now)"]
        Msg["src/lib/whatsappMessage.ts"]
        Health["src/lib/workshopHealth.ts"]
        Sheets["SendSheet / BookSheet"]
    end
    subgraph Backend["Amplify Gen 3 backend (Postgres + Data API, RLS)"]
        R[(reminders)]
        SR[(service_records)]
        V[(vehicles)]
        C[(customers)]
        CC[(current_consents)]
        OR[(odometer_readings)]
        CR[(customer_replies)]
        M1["M1 trigger: mark returned"]
        M2["M2 trigger: send/book rules"]
    end
    Job["Reminder_Job (Spec 3, unchanged)"] -->|inserts queued| R
    Screen --> Data --> R & SR & V & C & CC & OR & CR
    Data --> Pure --> Screen
    Pure --> Health
    Screen --> Sheets
    Sheets -->|fresh consent read| CC
    Sheets -->|update status/booked_for/outcome| R
    R --- M2
    SR --- M1
    M1 -->|outcome = returned| R
```

## Components and interfaces

### Pure functions (`src/lib/`, new)

**`pitWall.ts`**

```ts
export type QueueStatus = 'overdue' | 'due_soon' | 'contacted' | 'booked' | 'lost'

export interface PitWallInput {
  reminders: ReminderRow[]          // all reminders of the workshop
  serviceRecords: ServiceRecordRow[] // id, vehicle_id, status, last_service_date, next_due_date, next_due_mileage, service_type
  vehicles: VehicleRow[]            // id, customer_id, model, plate_normalised, vehicle_use, km_per_day, current_mileage
  customers: CustomerRow[]          // id, full_name, whatsapp_e164
  consents: ConsentRow[]            // current_consents, purpose = service_reminders
  readings: ReadingRow[]            // vehicle_id, reading_km, read_at, error_pct
  replyReminderIds: string[]        // reminder_id of every customer_replies row
}

export interface QueueRow {
  vehicleId: string; customerId: string; serviceRecordId: string
  leadReminderId: string            // the reminder actions write to
  cycleReminderIds: string[]
  status: QueueStatus
  rank: number                      // 1-based within the shown list (set by rankRows)
  customerName: string; vehicleLabel: string; plate: string
  mileageKm: number | null          // estimated current mileage, or last reading
  effectiveDays: number | null
  trigger: 'date' | 'mileage' | null
  reason: string                    // plain English, Requirement 4.2
  delta: string                     // "+9 days" / "−12 days" / ""
  bookedFor: string | null
  whatsappE164: string | null
  whatsappConsentGiven: boolean     // from the loaded list (display only; re-read at send)
  dueDate: string | null; dueMileage: number | null; serviceType: string
}

export function buildPitWall(input: PitWallInput, now: Date): QueueRow[]
export function cycleStatus(cycle: CycleFacts, now: Date): QueueStatus   // Requirement 2
export function isLostToFollowUp(cycle: CycleFacts, now: Date): boolean   // Requirement 11
export function sortRows(rows: QueueRow[]): QueueRow[]                    // Requirement 3.1–3.3
export function rankRows(rows: QueueRow[]): QueueRow[]                    // Requirement 3.4
export function countByStatus(rows: QueueRow[]): Record<QueueStatus, number> & { needsAction: number }
export function rateForEstimate(kmPerDay: number | null, vehicleUse: string | null): number
```

`buildPitWall` does, in order:
1. For each vehicle, pick its Due_Cycle with Spec 3's `selectDueCycle` over its service records.
2. Keep the Due_Cycle only if it has Cycle_Reminders and not all of them are `returned`, and its
   Lead_Reminder is not `opted_out` (Requirement 1).
3. Compute Effective_Days with `estimatedCurrentMileage` (latest reading, `rateForEstimate`,
   whole Lagos days since the reading) and `effectiveDaysToDue` (Lagos_Today, `next_due_date`,
   `next_due_mileage`).
4. Compute the status with `cycleStatus`, the reason, the delta and the row fields.
5. Sort with `sortRows`. Ranking is applied after filtering, by the screen.

`cycleStatus` precedence, exactly Requirement 2: any `not_returned` → lost; `isLostToFollowUp` →
lost ("No response"); any `booked` → booked; Lead_Reminder `sent`/`delivered`/`replied` →
contacted; Effective_Days < 0 → overdue; otherwise due_soon. A cycle with no Effective_Days (no
date and no mileage figure) is due_soon, with the reason "Due — no date or mileage on file".

`rateForEstimate` returns the stored `km_per_day` when present, else `defaultKmPerDay(use)`, else
`defaultKmPerDay('private')`. It is the same rule as `effectiveRate` in
`functions/daily-reminder-job/steps.mjs`; that copy is not changed in this spec (no Lambda
change), and a test asserts the two give the same result for every vehicle use and a null rate.

Reasons (Requirement 4.2), with `n` = |Effective_Days| and mileage figures formatted `en-NG`:

| Status / trigger | Reason |
|---|---|
| overdue, date | "Overdue by n days" (`1 day` singular) |
| overdue, mileage | "Due now by mileage (about 61,200 km)" |
| due_soon, date | "Due in n days", or "Due today" when n = 0 |
| due_soon, mileage | "Due in about 400 km" |
| contacted | "Contacted 3 days ago — " + the date/mileage reason |
| booked | "Booked Thu 18 Dec, 10:00" (Africa/Lagos, shared formatter) |
| lost, marked | "Marked lost" |
| lost, computed | "No response" |

**`whatsappMessage.ts`**

```ts
export interface MessageInput {
  customerName: string; workshopName: string; vehicleLabel: string; plate: string
  serviceType: string; trigger: 'date' | 'mileage' | null
  dueDate: string | null; dueMileage: number | null; overdue: boolean
}
export function buildReminderMessage(input: MessageInput): string
export function buildWaMeUrl(whatsappE164: string, message: string): string
export const MILEAGE_SENTENCE = "Reply with your current mileage and we'll keep your reminders accurate."
```

Message (first name = first word of `full_name`; service type with a lower-case first letter;
"your car" when the model is missing):

| Case | Middle sentence |
|---|---|
| Due, date | "Your {Saloon} ({DEM101AA}) is due for its {oil and filter change} on {18 Dec 2026}." |
| Due, mileage | "Your … is due for its … at about {61,000} km." |
| Overdue, date | "Your … was due for its … on {16 Nov 2026} and is now overdue." |
| Overdue, mileage | "Your … was due for its … at about {61,000} km and is now overdue." |

Full text: `Hello {First}, this is {Workshop}. {Middle} Reply to book a day and time that suits
you. {MILEAGE_SENTENCE}`. No cost, note, technician or other customer's data is ever an input.

`buildWaMeUrl` returns `https://wa.me/` + the E.164 digits without `+` + `?text=` +
`encodeURIComponent(message)`. It throws for a value that is not E.164, so a malformed number can
never produce a link.

**`workshopHealth.ts`**

```ts
export function returnRate(cycles: ResolvedCycleFacts[]):
  { kind: 'rate'; percent: number; returned: number; resolved: number } | { kind: 'not_enough' }
export function mileageAccuracy(readings: ReadingRow[], now: Date):
  { kind: 'within'; percent: number; count: number } | { kind: 'not_enough' }
```

- Return rate groups reminders by `service_record_id` (one group = one cycle, current or past). A
  group is returned if any reminder is `returned`, lost if any is `not_returned` or the cycle is
  Lost_To_Follow_Up. Fewer than 3 resolved → `not_enough`. Percent is rounded to a whole number.
- Mileage accuracy takes readings with a non-null `error_pct` and `read_at` within the last 30
  days, and returns the median of `|error_pct|`, rounded. Fewer than 3 → `not_enough`.

**Shared date formatter (`src/lib/display.ts`, changed).** `formatDisplayDate(iso)` keeps its name
and signature so existing callers are untouched, but no longer calls `Intl`: it builds the string
from fixed arrays `MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec']`
and `WEEKDAYS = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat']`. New beside it:
`formatLagosDateTime(isoTimestamp)` → "Thu 18 Dec, 10:00" and `formatLagosHeaderDate(now)` → "Mon
15 Dec 2026", both shifting the instant by +1 hour (Africa/Lagos has no daylight saving) and
reading UTC fields. A calendar date (`YYYY-MM-DD`) is never shifted. Every one returns "no date" for
null or invalid input. `Header.tsx`, the Pit Wall, the Book sheet and the WhatsApp message all use
these; a test fails if any `src/components` file calls `Intl.DateTimeFormat` or
`toLocaleDateString` for a date.

**`bookingTime.ts`**: `toLagosTimestamp(date: string, time: string): string` returns
`${date}T${time}:00+01:00` (Africa/Lagos is UTC+1 all year, no daylight saving).
`validateBooking(date, time, now)` returns the plain errors in Requirement 8.2–8.3.

### Data layer (`src/pitWall.ts`, new)

`loadPitWall(client, workshopId)` issues, in parallel and paged by 1,000 like Spec 3's `fetchAll`:

| Read | Columns |
|---|---|
| `reminders` | `id, vehicle_id, service_record_id, trigger, lead_days, due_on, status, outcome, sent_at, channel, booked_for, created_at` |
| `service_records` | `id, vehicle_id, status, last_service_date, next_due_date, next_due_mileage, service_type` |
| `vehicles` | `id, customer_id, model, plate_normalised, vehicle_use, km_per_day, current_mileage` |
| `customers` | `id, full_name, whatsapp_e164` |
| `current_consents` | `customer_id, channel, status` where `purpose = 'service_reminders'` |
| `odometer_readings` | `vehicle_id, reading_km, read_at, error_pct` |
| `customer_replies` | `reminder_id` |

Every read is filtered by `workshop_id`. It never reads `service_costs`, `consents` directly,
`phone_e164`, `email`, `address`, `notes`, `vin` or `technician`. It is never called for a
mechanic (Requirement 14.2): the screen redirects first, and `loadPitWall` also returns early if
the session role is `mechanic`.

Writes, all through the user's own session:

| Action | Update | Filter |
|---|---|---|
| Send | `{ status: 'sent', channel: 'whatsapp', sent_at: new Date().toISOString() }` | `id = leadReminderId` |
| Book / Change booking | `{ status: 'booked', booked_for }` | `id = leadReminderId` |
| Mark lost | `{ outcome: 'not_returned' }` | `id in cycleReminderIds and outcome = 'pending'` |
| Reopen | `{ outcome: 'pending' }` | `id in cycleReminderIds and outcome = 'not_returned'` |
| Book a marked-lost row | first Reopen, then Book | as above; if the second write fails the row stays reopened and the user sees Requirement 8.9's message |

`readWhatsAppConsent(client, workshopId, customerId)` reads one `current_consents` row fresh
(Requirement 6.1).

### Screens and components (`src/components/`)

- **`PitWallScreen.tsx`** replaces `Home.tsx` at `#/app`. It loads, holds the rows, the filter
  and the offline flag, and renders the parts below. A mechanic is redirected to `#/mechanic` by
  `App.tsx`'s existing guard pattern.
- **`RaceControlStrip.tsx`**: eyebrow "Race control" beside "Manager alerts"; hero "N cars need
  action today"; filter chips All, Overdue, Due soon, Contacted, Booked, Lost, each with its count,
  as a `role="group"` of toggle buttons with `aria-pressed`.
- **`WorkshopHealthStrip.tsx`**: "Finish rate — Return rate" ("82% — 9 of 11 came back for a
  service") and "Strategy accuracy — Mileage estimate accuracy" ("within 6%"); tap shows the
  definition in place (Requirement 12.5); "Figures from fictional demo data" when
  `isDemoSession()`. All-time, no trend arrows (user decision, 15 Dec).
- **`ReminderRow.tsx`** (min 88px): 4px status bar; "P1 · Priority 1"; customer name; vehicle and
  mileage; reason; signed delta; status chip (icon + label); primary action and "More". The
  expanded area holds Book or Change booking, Mark lost (two-tap) on rows not already lost, Reopen
  (one tap) only on a row marked lost, and Open customer.
- **`SendSheet.tsx`**: opened by "Bring customer in now" (Overdue) or "Send on WhatsApp" (Due soon); bottom sheet `role="dialog"` with `aria-labelledby`, eyebrow "Pit board —
  Message preview", the message, and the final "Send on WhatsApp". On open it calls
  `readWhatsAppConsent`. Disabled states per Requirements 5.7 and 6.2. On tap: update the reminder
  (`sent`), then `window.location.assign(waMeUrl)`. If the page is still visible 1.5 s later, it
  shows an "Open WhatsApp" link to the same URL (Requirement 7.4).
- **`BookSheet.tsx`**: `<input type="date">` and `<input type="time">`, 48px; Save; plain errors.
- **`OfflineBanner.tsx`**: amber (`--status-due` on `--color-surface`, never the demo banner's
  colours), shown from `navigator.onLine` and the `online`/`offline` events.
- **`ChatIcon.tsx`**: inline SVG, Lucide `message-square`, `fill="none"`,
  `stroke="currentColor"`, 24px, `aria-hidden="true"`; the button's text carries the meaning.

Status chips use the existing tokens and Lucide shapes: Overdue `--status-overdue` + flag; Due soon
`--status-due` + clock; Contacted `--status-contacted` + send (paper plane); Booked
`--status-booked` + check; Lost `--status-lost` + minus. Chip text is `--status-on` on the status
colour, which already passes 4.5:1 for every status token (`docs/design-system.md` §8).

Vocabulary used (eyebrow — plain label): Pit Wall — Today's reminders; P1 — Priority 1; Red flag —
Overdue; Pit window — Due soon; Out lap — Contacted; In pit — Booked; Retired — No response / lost;
Box, box — Bring customer in now (the Overdue row's primary button, which opens the Send_Sheet);
Race control — Manager alerts; Finish rate — Return rate; Strategy accuracy — Mileage estimate
accuracy; Formation lap — Getting started; Pit board — Message preview. Nothing from the "Never
use" list. Primary actions by status: Overdue "Bring customer in now", Due soon "Send on WhatsApp",
Contacted "Book", Booked "Change booking", Lost none. The Send_Sheet's final button is always
"Send on WhatsApp".

## Migrations (SQL shown in full; none applied until approved)

### M1 — `<timestamp>_reminders_returned_on_service.sql`

```sql
-- migrations/<timestamp>_reminders_returned_on_service.sql
--
-- When a completed service is recorded for a vehicle, every reminder of that vehicle's earlier
-- service records becomes outcome = 'returned' (Spec 4a, Requirement 10): the customer came back.
-- A reminder marked 'not_returned' also becomes 'returned', because the visit is the stronger fact.
--
-- SECURITY INVOKER: everyone who can write a completed service record (owner, manager,
-- service_adviser; mechanics have no service_records INSERT policy) already has UPDATE on
-- reminders.outcome under Spec 1's reminders_update_staff policy, so no privilege is borrowed.
-- service_role and SECURITY DEFINER callers (reset_demo_workshop) bypass RLS as before.
create or replace function private.mark_reminders_returned()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.status = 'completed'
     and (tg_op = 'INSERT' or old.status is distinct from 'completed') then
    update public.reminders r
    set outcome = 'returned'
    from public.service_records s
    where s.id = r.service_record_id
      and s.workshop_id = new.workshop_id
      and r.workshop_id = new.workshop_id
      and s.vehicle_id = new.vehicle_id
      and s.id <> new.id
      and r.outcome <> 'returned'
      and coalesce(s.last_service_date, '-infinity'::date)
          <= coalesce(new.last_service_date, current_date);
  end if;
  return null;
end;
$$;

revoke all on function private.mark_reminders_returned() from public;

create trigger service_records_mark_reminders_returned
  after insert or update of status on public.service_records
  for each row execute function private.mark_reminders_returned();
```

### M2 — `<timestamp>_reminders_send_and_book_rules.sql`

```sql
-- migrations/<timestamp>_reminders_send_and_book_rules.sql
--
-- Three rules on reminder updates (Spec 4a, Requirements 6.3, 6.3a, 6.5, 8.5), enforced by the
-- database so the UI cannot be bypassed:
--   1. Moving a reminder to status 'sent' needs a channel, and the customer's current consent
--      (latest decision wins, Spec 1's current_consents view) for THAT channel and service
--      reminders to be 'given' at that moment. A 'given' consent on another channel does not count.
--   2. Separately: only WhatsApp sends exist in this build, so 'sent' on any other channel is
--      refused even if that channel's consent is given. Relaxing this later touches only rule 2.
--   3. status 'booked' needs a booked_for time.
-- Only the move INTO 'sent' is checked, so later updates of a sent reminder (booking it, marking it
-- lost, reopening it) are not blocked by a consent withdrawn after the message went out.
--
-- SECURITY INVOKER: staff can read vehicles and current_consents under Spec 1's policies; mechanics
-- can never reach this trigger because they have no UPDATE policy on reminders.
create or replace function private.check_reminder_update()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_customer_id uuid;
  v_status      text;
begin
  if new.status = 'sent' and old.status is distinct from 'sent' then
    if new.channel is null then
      raise exception 'reminder_send_channel_required'
        using errcode = 'P0001',
              hint = 'A reminder marked as sent needs the channel it was sent on.';
    end if;
    select v.customer_id into v_customer_id
    from public.vehicles v
    where v.id = new.vehicle_id and v.workshop_id = new.workshop_id;
    select c.status into v_status
    from public.current_consents c
    where c.customer_id = v_customer_id
      and c.workshop_id = new.workshop_id
      and c.channel = new.channel
      and c.purpose = 'service_reminders';
    if v_status is distinct from 'given' then
      raise exception 'channel_consent_required'
        using errcode = 'P0001',
              hint = 'The customer has not given consent for service reminders on this channel.';
    end if;
    if new.channel <> 'whatsapp' then
      raise exception 'reminder_channel_not_supported'
        using errcode = 'P0001',
              hint = 'Only WhatsApp reminders can be sent in this build.';
    end if;
  end if;
  if new.status = 'booked' and new.booked_for is null then
    raise exception 'booking_time_required'
      using errcode = 'P0001',
            hint = 'A booked reminder needs a booking day and time.';
  end if;
  return new;
end;
$$;

revoke all on function private.check_reminder_update() from public;

create trigger reminders_check_update
  before update on public.reminders
  for each row execute function private.check_reminder_update();
```

**Superseded in part by M5 (15 Dec).** As written above, rule 3 checked every update of a booked
row. The enum property test then found that a booked reminder with no time (which only
`service_role` can create) blocked unrelated updates of that row, including M1 marking it
returned, so recording a completed service for that car failed. M5 keeps rules 1 and 2 exactly
and narrows rule 3 to the transition; see M5 below.

The UI maps the messages to plain text: `channel_consent_required` → Requirement 6.2's message;
`reminder_send_channel_required`, `reminder_channel_not_supported` and `booking_time_required` →
"We couldn't save that. Please try again." (they can only happen through a bug, since the UI always
sends `channel = 'whatsapp'` and a `booked_for`).

### M3 — `<timestamp>_reset_demo_workshop_history.sql`

`create or replace function public.reset_demo_workshop()` with the body of
`migrations/20261214160914_reset_demo_workshop_fk_order.sql` copied unchanged, plus the block below
inserted immediately before the function's final `end;`, followed by the same two `revoke`
statements. The task phase writes the full file and proves with `diff` that the only difference
from the applied function is this block.

```sql
  -- Spec 4a demo history (Requirement 16): a short, fictional reminder history so the Pit Wall
  -- shows every status and Return rate has resolved cycles. Fixed ids (d7...), dates relative to
  -- now(), only seeded customers with WhatsApp consent given. Inserted after service_records, so
  -- the M1 trigger (which only fires on service_records writes) has nothing to act on here.
  insert into public.reminders
    (id, workshop_id, vehicle_id, service_record_id, trigger, lead_days, due_on,
     status, channel, sent_at, booked_for, outcome)
  values
    -- Earlier cycles followed by a newer service: returned (9).
    ('d7000000-0000-4000-9000-000000000001', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000001', 'd4000000-0000-4000-9000-000000000001', 'date', 7, current_date - 70,  'sent', 'whatsapp', now() - interval '77 days',  null, 'returned'),
    ('d7000000-0000-4000-9000-000000000002', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000003', 'd4000000-0000-4000-9000-000000000004', 'date', 7, current_date - 60,  'sent', 'whatsapp', now() - interval '67 days',  null, 'returned'),
    ('d7000000-0000-4000-9000-000000000003', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000004', 'd4000000-0000-4000-9000-000000000006', 'date', 7, current_date - 110, 'sent', 'whatsapp', now() - interval '117 days', null, 'returned'),
    ('d7000000-0000-4000-9000-000000000004', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000004', 'd4000000-0000-4000-9000-000000000007', 'date', 7, current_date - 30,  'sent', 'whatsapp', now() - interval '37 days',  null, 'returned'),
    ('d7000000-0000-4000-9000-000000000005', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000006', 'd4000000-0000-4000-9000-000000000010', 'date', 7, current_date - 230, 'sent', 'whatsapp', now() - interval '237 days', null, 'returned'),
    ('d7000000-0000-4000-9000-000000000006', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000006', 'd4000000-0000-4000-9000-000000000011', 'date', 7, current_date - 140, 'sent', 'whatsapp', now() - interval '147 days', null, 'returned'),
    ('d7000000-0000-4000-9000-000000000007', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000006', 'd4000000-0000-4000-9000-000000000012', 'date', 7, current_date - 50,  'sent', 'whatsapp', now() - interval '57 days',  null, 'returned'),
    ('d7000000-0000-4000-9000-000000000008', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000008', 'd4000000-0000-4000-9000-000000000015', 'date', 7, current_date - 190, 'sent', 'whatsapp', now() - interval '197 days', null, 'returned'),
    ('d7000000-0000-4000-9000-000000000009', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000008', 'd4000000-0000-4000-9000-000000000016', 'date', 7, current_date - 100, 'sent', 'whatsapp', now() - interval '107 days', null, 'returned'),
    -- Current cycles, one per status the job cannot create on its own.
    -- Contacted: DEM111FF, due in 3 days, 7-day reminder sent 2 days ago.
    ('d7000000-0000-4000-9000-000000000010', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000011', 'd4000000-0000-4000-9000-000000000020', 'date', 7, current_date + 3,  'sent',   'whatsapp', now() - interval '2 days', null, 'pending'),
    -- Booked: DEM109EE, due in 7 days, booked for the day after tomorrow at 10:00 Lagos.
    ('d7000000-0000-4000-9000-000000000011', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000009', 'd4000000-0000-4000-9000-000000000018', 'date', 7, current_date + 7,  'booked', 'whatsapp', now() - interval '3 days', ((current_date + 2)::timestamp + time '10:00') at time zone 'Africa/Lagos', 'pending'),
    -- Marked lost: DEM107DD, overdue by 25 days, 0-day reminder sent 24 days ago.
    ('d7000000-0000-4000-9000-000000000012', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000007', 'd4000000-0000-4000-9000-000000000014', 'date', 0, current_date - 25, 'sent',   'whatsapp', now() - interval '24 days', null, 'not_returned'),
    -- No response (computed Lost_To_Follow_Up): DEM112FF, overdue by 28 days, 0-day sent 20 days ago, no reply.
    ('d7000000-0000-4000-9000-000000000013', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000012', 'd4000000-0000-4000-9000-000000000021', 'date', 0, current_date - 28, 'sent',   'whatsapp', now() - interval '20 days', null, 'pending');
```

How this meets Requirement 16, after the 02:00 job run that follows each reset:
- **Returned:** 9 earlier cycles. **Lost:** 1 marked, 1 "No response". Return rate = 9 of 11 = 82%.
- **Contacted / Booked:** the two current-cycle rows above. The job adds no new reminder for
  either: Contacted has a 7-day reminder, so the smallest unreached lead time (7) already exists.
  For Booked, DEM109EE is mileage-overdue at the fleet default of 90 km a day, so the job may add a
  0-day `queued` reminder; the row still shows Booked by precedence (Requirement 2.3).
- **Overdue / Due soon:** the job's own queued reminders for the remaining cycles (for example
  DEM106CC and DEM108DD, overdue by 10 days).
- **Withdrawn consent:** no row above belongs to the withdrawn customer (`d1…002`, vehicle
  `d3…002`), and the job never queues one for them because it checks consent, so their car never
  appears in the queue.
- **Mileage accuracy:** the job writes `error_pct` for the reseeded readings each night; the
  value shown is from fictional data and labelled so (Requirement 12.6).

### M4 — `<timestamp>_reminders_audit_log.sql`

```sql
-- migrations/<timestamp>_reminders_audit_log.sql
--
-- Sends every insert, update and delete on reminders to Spec 1's existing audit trigger function
-- (Spec 4a, Requirement 19). private.write_audit_log() is NOT changed: its default branch already
-- reads new.id / old.id and workshop_id, which reminders has, records only identifiers and the
-- action (never dates, status, channel or outcome), and records 'system' for service_role callers
-- (the Reminder_Job, the demo reset and the M1 rule when service_role writes). It is SECURITY
-- DEFINER, so the AFTER trigger writes the audit row inside the same transaction whatever role
-- made the change.
create trigger reminders_write_audit_log
  after insert or update or delete on public.reminders
  for each row execute function private.write_audit_log();
```

Volume: about one audit row per reminder the nightly job creates, one per staff action, and 26 a
night for the demo reset (13 deletes, 13 inserts). `customer_replies` is left for Spec 4b, which
is the spec that writes to it.

### M5 — `20261215161913_reminders_booking_rule_on_transition.sql`

`create or replace function private.check_reminder_update()` with M2's body unchanged except the
booking condition, which becomes:

```sql
  if new.status = 'booked' and new.booked_for is null
     and (old.status is distinct from 'booked' or old.booked_for is not null) then
    raise exception 'booking_time_required'
      using errcode = 'P0001',
            hint = 'A booked reminder needs a booking day and time.';
  end if;
```

So `booking_time_required` is raised when a reminder moves into `booked` with no time, or when a
booked reminder's `booked_for` is cleared, and never for an unrelated update (outcome, sent_at,
channel) of a row that is already booked. The trigger `reminders_check_update` already calls the
function, so it is not recreated; the `revoke` is repeated. Tests: recording a completed service
succeeds for a car with a booked reminder, with or without a time, and M1 still marks it
returned; an unrelated update of a booked row with no time succeeds; queued → booked with no time
and clearing a booked row's time are still refused.

### M6 — `20261215153507_reset_demo_workshop_recent_readings.sql`

`reset_demo_workshop()` as M3 left it, plus, straight after the existing odometer readings:
three fictional staff readings (DEM108DD 312,100 km 5 days ago, DEM109EE 288,900 km 3 days ago,
DEM111FF 166,800 km 2 days ago) and three `update public.vehicles` statements moving those cars'
`current_mileage` and `mileage_updated_at` to match, as `record_service` would. Why these three:
each had one months-old reading and a high D23 default rate (fleet 90, ride-hailing 30 km a day),
so its estimate ran thousands of km past its due mileage (DEM109EE showed −50 days while booked;
DEM108DD −67 days while 10 days overdue by date). With them, the date figure wins for all three.
The other demo cars' estimates were already plausible and are unchanged. M6 was never deployed,
so it was amended in place on 15 Dec to add the `current_mileage` updates.

## Data models

No new table or column.

| Table | Read by this spec | Written by this spec |
|---|---|---|
| `reminders` | the columns listed in the data layer | `status`, `channel`, `sent_at`, `booked_for`, `outcome` (existing grant); `outcome` also by M1 |
| `audit_log` | never | one row per reminder write, by M4 through the existing trigger function |
| `service_records` | `id, vehicle_id, status, last_service_date, next_due_date, next_due_mileage, service_type` | none (M1 reacts to writes by others) |
| `vehicles` | `id, customer_id, model, plate_normalised, vehicle_use, km_per_day, current_mileage` | none |
| `customers` | `id, full_name, whatsapp_e164` | none |
| `current_consents` | `customer_id, channel, status` (purpose `service_reminders`) | none |
| `odometer_readings` | `vehicle_id, reading_km, read_at, error_pct` | none |
| `customer_replies` | `reminder_id` | none |
| `service_costs` | never | never |

## Error handling

| Situation | What the user sees | What happens to data |
|---|---|---|
| Queue load fails (any read) | "We couldn't load today's reminders. Check your connection and try again." + Try again | nothing written |
| Offline | amber banner; Send, Book and Mark lost disabled with "You're offline." | nothing written |
| No `whatsapp_e164` | Send disabled: "No WhatsApp number on file. Add one on the customer's page." + link | nothing written |
| Consent not given when the sheet opens | final Send disabled with Requirement 6.2's message + link | nothing written |
| Consent withdrawn between opening and tapping | M2 rejects `channel_consent_required`; same message; link not opened | reminder unchanged |
| Reopen fails | "We couldn't reopen this car. Please try again." | reminders unchanged (single update statement) |
| Book on a marked-lost row: reopen works, booking fails | Requirement 8.9's message | row reopened, not booked |
| Send update fails otherwise | "We couldn't mark this reminder as sent, so we haven't opened WhatsApp. Please try again." | reminder unchanged |
| Browser did not leave the page after send | "Open WhatsApp" fallback link in the sheet | reminder already `sent` |
| Booking in the past / no date | "Choose a time from now onwards." / "Choose a day for the booking." | nothing written |
| Booking save fails | "We couldn't save the booking. Please try again." | reminder unchanged |
| Mark lost fails | "We couldn't mark this as lost. Please try again." | reminders unchanged (single update statement) |
| Mechanic opens `#/app` | sent to `#/mechanic` | no reminder or customer read |

## Correctness properties

Each is a fast-check property, at least 100 runs locally.

1. **Status precedence.** For any generated set of Cycle_Reminders, reply ids and Effective_Days,
   `cycleStatus` equals the first matching rule of Requirement 2 in order. *Validates 2.1–2.6.*
2. **One row per Due_Cycle.** For any generated workshop, `buildPitWall` returns at most one row per
   vehicle, only for the vehicle's Due_Cycle, and none for a cycle that is all `returned` or whose
   Lead_Reminder is `opted_out`. *Validates 1.1–1.4.*
3. **Ordering and ranks.** `sortRows` output is a permutation of its input, ordered by
   Requirement 3.1–3.3; `rankRows` gives ranks 1..n with no gaps. *Validates 3.1–3.4.*
4. **Needs-action count.** `countByStatus(rows).needsAction` equals the number of overdue plus
   due_soon rows, and the per-status counts sum to the row count. *Validates 3.5–3.6.*
5. **Lost to follow up.** `isLostToFollowUp` is true exactly when the 0-day reminder's `sent_at` is
   more than 7 days before `now`, no reply id matches any Cycle_Reminder, none is booked and none
   is returned; it is false whenever the 0-day reminder has no `sent_at`. *Validates 11.1–11.2.*
6. **Message content.** For any generated input, `buildReminderMessage` contains the first name,
   workshop name, vehicle, plate and service type, contains the due date when the trigger is date
   and the due mileage when it is mileage, contains "overdue" exactly when `overdue`, and ends
   with `MILEAGE_SENTENCE`. *Validates 5.2–5.4.*
7. **No leakage in the message.** For any input carrying extra fields (cost, note, technician,
   another customer's name), the message contains none of them. *Validates 5.5.*
8. **`wa.me` URL.** For any valid E.164 number and any message, `buildWaMeUrl` starts with
   `https://wa.me/` + the digits, has no `+`, and `decodeURIComponent` of its `text` parameter
   equals the message; for any non-E.164 input it throws. *Validates 5.6.*
9. **Return rate.** For any generated cycles, the percent equals round(100 × returned ÷ resolved)
   when resolved ≥ 3, and the result is `not_enough` otherwise. *Validates 12.1–12.2.*
10. **Mileage accuracy.** For any generated readings, the result equals the rounded median of
    `|error_pct|` over readings in the last 30 days with a non-null error, or `not_enough` when there
    are fewer than 3. *Validates 12.3–12.4.*
11. **Booking time.** `toLagosTimestamp(d, t)` parses to the same instant as `d t` in
    Africa/Lagos, and `validateBooking` rejects every moment before `now`. *Validates 8.2, 8.4.*
12. **Estimate rate parity.** `rateForEstimate` equals the Reminder_Job's rule for every vehicle
    use and for null, zero and positive stored rates. *Supports the key decision on Effective_Days.*
13. **Date formats.** For any date from 1990 to 2100, `formatDisplayDate` matches
    `^\d{1,2} (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4}$` and round-trips to the
    same calendar date; for any instant, `formatLagosDateTime` matches
    `^(Sun|Mon|Tue|Wed|Thu|Fri|Sat) \d{1,2} (Jan|…|Dec), \d{2}:\d{2}$` and equals the instant + 1 hour
    read in UTC; null and invalid input give "no date". *Validates 20.1–20.3, 20.5.*
14. **Reopen.** For any cycle, Reopen then `cycleStatus` equals `cycleStatus` computed as if no
    reminder were `not_returned`. *Validates 9.5–9.6.*

## Testing strategy

- **Pure functions:** properties 1–12 above, plus fixed examples: each reason string, the Lost
  reasons, "1 car needs action today", the Booked label in Lagos time, a name with one word, a
  missing model ("your car").
- **Integration, Local_Stack:**
  - M2: a `sent` update on WhatsApp with WhatsApp consent given succeeds; with WhatsApp withdrawn,
    with no consent row, and with only `sms` consent given, it is rejected with
    `channel_consent_required`; withdrawn then given again (latest wins) succeeds; `channel = 'sms'`
    with SMS consent given is rejected with `reminder_channel_not_supported`; a null channel is
    rejected with `reminder_send_channel_required`; `booked` with null `booked_for` is rejected;
    booking, marking lost and reopening a reminder that was sent before consent was withdrawn
    still succeed.
  - Reopen and book-on-lost: Mark lost then Reopen leaves every Cycle_Reminder `pending`; booking a
    marked-lost row leaves it `pending` and booked.
  - M4: a staff send, book, mark lost and reopen each add one `audit_log` row (`entity =
    'reminders'`, the reminder id, the user's id as actor, `action = 'update'`); a `service_role`
    insert adds one with actor `system`; no audit row contains a date, status, channel or outcome.
  - M1: `record_service` on a vehicle with pending and not_returned reminders on earlier cycles sets
    them `returned`; reminders of another vehicle and another workshop are unchanged; a backdated
    record (older `last_service_date`) does not close a newer cycle; a non-completed status does
    nothing; an update from `scheduled` to `completed` does.
  - Mechanic boundary: a mechanic's client reads zero reminders, customers and replies, and its
    reminder update affects zero rows (Spec 1 policies, re-asserted for this screen's exact
    queries).
  - The data layer, against a seeded workshop, returns rows `buildPitWall` turns into the expected
    statuses.
  - M3: after `reset_demo_workshop()` and a scoped `runNightlyJob` for the Demo_Workshop, every
    Queue_Status appears and Return rate is 82%.
- **Rendering (`react-dom/server`, as Spec 2's UI tests do):** chips carry icon, text and rank;
  no `<img>`; chat icon is stroke-only `currentColor`; no "Never use" term; offline banner text;
  empty states; disabled-send reasons; the dialog has a label.
- **Browser check (manual, at the checkpoint):** 360px Android-size viewport, Daylight and Night,
  200% zoom, keyboard focus, the `wa.me` hand-off on an Android phone and on desktop.

### Existing tests this spec changes (each needs the user's approval before it is edited)

| Test | Owner | Why it changes | Proposed change |
|---|---|---|---|
| `tests/home.test.ts`, "#/app links to Customers until the real queue exists" | Spec 2 | The placeholder it checks is replaced | Replace with a test that `#/app` renders the Pit Wall's loading state |
| `tests/migration-0005.properties.test.ts`, Property 12 "reminders update scope" | Spec 1 | It generates `status = 'sent'` with any channel and `status = 'booked'` with no `booked_for`, and expects success; M2 rejects those | Keep the property (only the five columns are updatable), but generate `channel = 'whatsapp'` whenever `status = 'sent'`, seed a given WhatsApp consent for the test customer, and generate `booked_for` whenever `status = 'booked'`. M2's rejections get their own new tests |
| `tests/reset-demo-workshop.test.ts`, "the reseed creates no reminders" | Spec 3 | M3 seeds 13 reminders | Assert the 13 seeded ids instead |
| `tests/migration-0007.test.ts`, "audit triggers exist on exactly the 8 audited tables" | Spec 1 | M4 adds a ninth audited table | Add `reminders` to the `AUDITED` list (9 tables) — **new in this revision, not yet approved** |
| `tests/vehicles-history.test.ts`, `Next due: 1 Sept 2026 or 51,000 km` | Spec 2 | The shared formatter writes "Sep" | Expect `1 Sep 2026` — **new in this revision, not yet approved** |

The first three changes were approved on 15 Dec. The last two are new and wait for approval.

## Decisions recorded (15 Dec)

1. **Consent:** latest decision wins; a customer who withdrew and later agreed again can be
   messaged. Consent is checked for the reminder's own channel; WhatsApp-only is a separate rule.
2. **No WhatsApp number:** Send stays disabled, with a link to the customer's page. No fallback to
   `phone_e164`.
3. **Booked cycles and the nightly job:** the job skipping booked cycles is a small Lambda change
   for polish, not this spec.
4. **30-day rule:** dropped from `docs/product-spec.md`; lost means Mark lost or Lost_To_Follow_Up.
5. **Return rate:** all-time, no trend arrows; noted in `docs/design-system.md`.
6. **Same-tab hand-off:** accepted; confirmed in the browser check (Checkpoint E).
7. **Undo:** "Reopen" for a row marked lost; booking a marked-lost row reopens it; no cancel-booking.
8. **Lucide:** `THIRD_PARTY_NOTICES` with Lucide's ISC licence.
9. **Approvals:** M1, M2 (with the channel change), M3 and the first three test changes are
   approved. M4 and the last two test changes are new in this revision. Each final migration file
   is shown again before it is applied.

## Open questions

1. **M4 and its two test changes** (`migration-0007.test.ts`, `vehicles-history.test.ts`) need your
   approval; they are listed above.
2. **Booking a marked-lost row takes two writes** (reopen, then book) because the Data API has no
   multi-statement transaction. If the second fails, the car stays reopened and the user is told
   to book again (Requirement 8.9). Is that acceptable, or would you rather a small
   `book_reminder(...)` database function do both in one transaction (one more migration)?

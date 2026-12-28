# Design Document

## Overview

Spec 5 adds a public, token-addressed Passport_Page and the staff controls behind it: create, QR and
print, re-issue, a database lock on published service records, and an audited correction path. It
extends the existing Spec 1 objects (`vehicle_passports`, `get_vehicle_passport`) and follows
`docs/design-system.md` §6, §7 and §10.

Key decisions:

1. **One public door.** The Passport_Page calls `get_vehicle_passport(token)` and nothing else. The
   function is re-created with a wider column list (it must be dropped first, because a function's
   result columns cannot change in place).
2. **The lock is a database trigger keyed on data, not on who is calling.** It has no exemption for
   any role, session setting or function. The Demo_Reset passes it because it never updates a locked
   field (see "How the Demo_Reset passes the lock").
3. **A correction is the one allowed change to a locked record.** It is a single `SECURITY DEFINER`
   function. The lock accepts exactly one data shape: `completed` becomes `cancelled`, a marker is set,
   a correction row exists, and nothing else locked changes. After that the row is frozen: every
   further update is refused, private fields included.
4. **Corrected records leave the passport by becoming `cancelled`.** The Due_Cycle (Spec 3) and the
   Reminder_Job already ignore cancelled records, so neither needs a code change for this.
5. **Staff-only correction reasons live in a small new table** (`service_record_corrections`), because
   Requirement 13.16 limits them to owners and managers and `service_records` is readable by
   mechanics. No new table serves the public page.
6. **Re-issue replaces the token in place** (`vehicle_id` is the primary key), in one `UPDATE`, so
   a vehicle never has two valid tokens and the old token is not stored.
7. **QR drawing uses `uqr@0.1.3`** (approved by the user, not yet installed). The page draws the matrix
   itself as an SVG path, so no HTML string from the package is ever injected.
8. **Hash routing keeps the token out of server logs.** The address is `#/passport/<token>`, and the
   browser never sends the fragment to a server.
9. **The fixed Demo_Passport is protected by a data-keyed trigger,** not by the screen and not by a
   session flag. Its vehicle id is the key. The Demo_Reset passes it because it deletes and inserts the
   row and never updates it.
10. **The new bookkeeping columns are closed to users by column privileges.** `service_records` has a
    table-wide INSERT grant today, which would cover every column added later, so M1 replaces it with a
    column-level grant that leaves the new columns out.

## What exists today (verified in the repository)

| Fact | Where | Consequence |
|---|---|---|
| `get_vehicle_passport` returns 7 columns, one row per completed record, `SECURITY DEFINER`, `STABLE`, empty `search_path`; `anon` has EXECUTE | `migrations/20261210231829_vehicle_passports.sql` | Replaced by a wider function; Spec 1's tests that assert the exact columns are updated |
| `vehicle_passports` has `vehicle_id` as primary key, a unique 128-bit hex `public_token`, `active`. Staff may insert `(vehicle_id, workshop_id, active)` and update `active` only. Mechanics have no policy | same | One passport per vehicle. Re-issue needs a definer function because `public_token` is not updatable |
| `service_records.status` allows `scheduled`, `in_progress`, `completed`, `cancelled`. UPDATE is granted on date, mileage, interval, type, parts, technician, status, notes, photos, warranty columns to `authenticated` for staff. No DELETE grant | `…_service_records_and_costs.sql` | The lock must cover these columns for every caller |
| **Staff create service records through the `record_service(...)` function**, which is `SECURITY INVOKER`, so its `INSERT INTO public.service_records` runs as the signed-in user and names these columns only: workshop, vehicle, service type, date, mileage, mileage interval, interval days, technician, notes, status. The service-record form (`src/serviceRecords.ts`) and CSV import (`src/importRows.ts`) both call it. Nothing in `src/` inserts into `service_records` directly | `migrations/…_record_service_function.sql`, `src/serviceRecords.ts`, `src/importRows.ts` | The function needs no change. But the **table-wide** `grant select, insert on public.service_records to authenticated` (migration 0004) would let a Data API caller set any new column. That grant is replaced in M1 |
| `vehicles` has no body-type column; the demo cars keep it in `model` ("Saloon", "Hatchback", "Pickup", "SUV", "Bus"), `make` is "Demo" | `…_reset_demo_workshop_sample_replies.sql` | New nullable `vehicles.body_type` |
| `private.mark_reminders_returned()` marks earlier reminders `returned` on any new or newly completed record | `…_reminders_returned_on_service.sql` | A replacement record must be excluded from it (Req 13.12) |
| `private.write_audit_log()` writes `lower(tg_op)` and identifiers only; `service_records` and `vehicle_passports` each have one generic trigger | `…_audit_log.sql` | Gains an optional action name so `correct` and `reissue` are single, distinct rows |
| `reset_demo_workshop()` is `SECURITY DEFINER`, deletes the demo workshop's rows in child-first order, reinserts the fictional set, runs only `UPDATE public.vehicles` after inserts, and does not reseed passports (it only deletes them) | `…_reset_demo_workshop_sample_replies.sql` | The reset never updates `service_records` or `vehicle_passports`; it needs no exemption from either protection |
| An existing `app.confirming_reply` session flag lets a function bypass a reply trigger | `…_customer_replies_ai_fields.sql` | Deliberately **not** copied for the record lock or the demo protection |
| `Due_Cycle` is the latest non-cancelled record | `src/lib/dueCycle.ts` | Cancelled replaced records drop out of reminders without code changes |
| `#/passport-sample` renders `PassportPlaceholder`; `Landing.tsx` links to it | `src/App.tsx`, `src/route.ts` | Route and placeholder replaced |

## Architecture

```mermaid
flowchart LR
  subgraph Public
    V[Visitor scans QR] --> P["#/passport/token (PassportPage)"]
    P -->|rpc get_vehicle_passport| F[(public.get_vehicle_passport)]
  end
  subgraph Staff[Signed-in staff]
    PP[Passport_Panel] -->|insert vehicle_passports| T[(vehicle_passports)]
    PP -->|rpc reissue_vehicle_passport| R[(reissue function)]
    SH[Service history row] -->|rpc correct_service_record| C[(correct function)]
    FORM[Service record form, CSV import] -->|rpc record_service| SR
  end
  F --> T
  F --> SR[(service_records)]
  F --> W[(workshops)]
  F --> VH[(vehicles)]
  C --> SR
  C --> K[(service_record_corrections)]
  LK{{lock trigger}} --- SR
  DP{{demo protection trigger}} --- T
  RS[reset_demo_workshop] -->|delete + insert only| SR
  RS -->|delete + insert fixed token| T
```

No new AWS service. Everything is Postgres functions, triggers and grants, plus the existing React app.

### Record lifecycle

```mermaid
stateDiagram-v2
  [*] --> Completed: record_service
  Completed --> Locked: passport created for vehicle
  Locked --> Locked: edit technician, notes, parts, photos, warranty, costs
  Locked --> Replaced: correct_service_record (replace)
  Locked --> Withdrawn: correct_service_record (withdraw)
  Replaced --> [*]: frozen, status cancelled, no update of any kind
  Withdrawn --> [*]: frozen, status cancelled, no update of any kind
```

"Locked" is not a stored state. It is true when the record is `completed` and its vehicle has a
`vehicle_passports` row (active or not), checked at update time. "Frozen" is stored: `replaced_at` is
set.

## Insert path: who can set the bookkeeping columns

**How staff create service records today:** through the `record_service(...)` function (service-record
form and CSV import). It is `SECURITY INVOKER`, so the insert runs with the staff member's own
privileges and the existing RLS insert policy. It names its columns explicitly and none of the new ones.

**The gap this design closes.** Migration 0004 gives `authenticated` `INSERT` on the whole table. A
table-level privilege automatically covers columns added later, so after M1 a staff user calling the Data
API directly could set `replaced_at`, `corrects_record_id` or `recorded_at`. The fix is column
privileges, not a flag:

```sql
-- M1 (sketch). Replaces the table-wide INSERT with a column list that leaves the new columns out.
revoke insert on public.service_records from authenticated;
grant insert (id, workshop_id, vehicle_id, last_service_date, service_interval_days,
              last_service_mileage, mileage_interval, service_type, parts_used, technician,
              status, notes, photos, warranty_period_days)
  on public.service_records to authenticated;
-- The existing column-level UPDATE grant already names its columns and omits the new ones.
-- Generated columns (next_due_date, next_due_mileage) are not insertable and are not listed.
```

The listed columns are exactly the table's current insertable columns, so `record_service`, the
service-record form, CSV import and every existing test behave as before. The three new columns have
defaults (`recorded_at` `now()`, the other two null), so users get those defaults. A Data API insert or
update that names any of the three fails with `42501 permission denied`.

**Who can set them:**

| Column | Set by | How |
|---|---|---|
| `recorded_at` | the database default `now()` on insert | no role may supply it; `service_role` can, but the lock treats it as a locked value afterwards |
| `replaced_at` | `correct_service_record` only (UPDATE on the old record) | no UPDATE grant to `authenticated`; a CHECK requires `status = 'cancelled'`; the lock requires a correction row |
| `corrects_record_id` | `correct_service_record` only (INSERT of the replacement) | no INSERT grant to `authenticated`; a `BEFORE INSERT` trigger also requires a matching `replaced` correction row for the same workshop and vehicle and `status = 'completed'`, so the value cannot point anywhere arbitrary even for `service_role` |

```sql
create or replace function private.check_correction_link()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.corrects_record_id is not null then
    if new.status is distinct from 'completed' or not exists (
         select 1
         from public.service_record_corrections c
         join public.service_records old_r
           on old_r.workshop_id = c.workshop_id and old_r.id = c.record_id
         where c.workshop_id = new.workshop_id and c.record_id = new.corrects_record_id
           and c.kind = 'replaced' and old_r.vehicle_id = new.vehicle_id) then
      raise exception 'correction_link_invalid' using errcode = 'P0001';
    end if;
  end if;
  return new;
end $$;
```

Like the lock, this decides from the data in the row and the correction table, never from the caller.
The Demo_Reset seeds no corrections, so it inserts no `corrects_record_id` and passes untouched.

## How the Demo_Reset passes the lock (and why that is not a bypass)

**What the lock is.** One `BEFORE UPDATE` trigger on `public.service_records`. It looks only at the old
and new row and at whether a passport row exists for the vehicle. It reads no role, no session setting,
no `current_user`, and no function name.

**What the Demo_Reset does to `service_records`.** Verified in the current definition
(`20261219141307_…`): it runs `DELETE FROM public.service_records WHERE workshop_id = …` and then
`INSERT INTO public.service_records …`. It never runs `UPDATE public.service_records`. The only `UPDATE`
statements in the function are on `public.vehicles`.

**Result.** An update-only trigger does not fire on a delete or an insert, so the reset passes the lock
with **no exemption code at all**: no `set_config`, no `SET LOCAL`, no `session_replication_role =
replica`, no `ALTER TABLE … DISABLE TRIGGER`, no owner or role check inside the trigger. A caller cannot
copy "what the reset does" to get around the lock, because the reset gets no privilege that anyone else
lacks.

**What is deliberately not done.** A `BEFORE DELETE` guard on locked records would be natural, and it
would force the reset to be exempt from it. That exemption is the bypass the brief warns about, so no
delete guard is added. Deletion stays closed by privileges, as in Spec 1 (Req 11.9, 12.7): no Data API
role holds DELETE on `service_records`, and `reset_demo_workshop()` is executable only by `service_role`
(EXECUTE is revoked from `authenticated` and `anon`).

**Accepted limit (written down, like D47).** A `service_role` caller can still delete rows, as it can
today for every table. That is the same trust boundary as the Reminder_Job and the reset. The lock's
promise covers in-place changes by users and by any role through the Data API, not a holder of service
credentials deleting rows.

**Order inside the new reset** (M5 copies the current function verbatim and adds these):

1. Delete `service_record_corrections` of the workshop **before** `service_records` (a foreign key
   points at it).
2. Delete `service_records` in one statement. Replacement records point at replaced records through
   `corrects_record_id`; a single `DELETE` statement checks that self-reference at the end of the
   statement, so one statement removes both safely.
3. Delete `vehicle_passports` (existing step, still before `vehicles`).
4. Reinsert vehicles with the new `body_type` value.
5. Reinsert service records, then the passport last:
   `INSERT INTO vehicle_passports (vehicle_id, workshop_id, public_token, active) VALUES
   ('d3000000-0000-4000-9000-000000000004', 'd0000000-0000-4000-9000-000000000001', '<Demo_Token>', true)`.
   Inserting the passport last is only for readability: inserts are never blocked by the lock.

### The lock trigger (the only exception, and why it is not a bypass)

The correction function must change a locked record. The trigger allows exactly one data shape, and any
caller who produces it has performed a Correction with its reason, audit row and cancelled record:

```sql
create or replace function private.lock_passport_records()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_same boolean;
begin
  -- 1. Frozen: a replaced or withdrawn record refuses every update, private fields included.
  if old.replaced_at is not null then
    raise exception 'record_locked' using errcode = 'P0001';
  end if;

  -- 2. Not locked: not completed, or the vehicle has no passport row.
  if old.status is distinct from 'completed' then return new; end if;
  if not exists (select 1 from public.vehicle_passports p
                 where p.workshop_id = old.workshop_id and p.vehicle_id = old.vehicle_id) then
    return new;
  end if;

  -- 3. Locked fields: what the passport shows or derives, plus the two bookkeeping values that feed it.
  v_same := (new.last_service_date, new.last_service_mileage, new.service_interval_days,
             new.mileage_interval, new.service_type, new.corrects_record_id, new.recorded_at)
        is not distinct from
            (old.last_service_date, old.last_service_mileage, old.service_interval_days,
             old.mileage_interval, old.service_type, old.corrects_record_id, old.recorded_at);

  -- 4. Only private columns changed (technician, notes, parts, photos, warranty): allowed.
  if v_same and new.status is not distinct from old.status
     and new.replaced_at is null then
    return new;
  end if;

  -- 5. The single permitted change: completed -> cancelled with the marker, a correction row, and
  --    every locked value untouched.
  if v_same and new.status = 'cancelled' and new.replaced_at is not null
     and exists (select 1 from public.service_record_corrections c
                 where c.workshop_id = old.workshop_id and c.record_id = old.id) then
    return new;
  end if;

  raise exception 'record_locked' using errcode = 'P0001';
end $$;
```

**Deviation in M2 (approved at review):** the migration adds `vehicle_id` to the `v_same` tuple, so a locked
record cannot be moved to another vehicle by any caller, including `service_role` (no Data API role has
UPDATE on `vehicle_id` anyway). `workshop_id` was already blocked by `service_records_block_workshop_id_change`.

Why this holds against other callers:

- **Frozen means frozen.** Step 1 refuses every update once `replaced_at` is set, so a replaced or
  withdrawn row cannot change again for any caller, including `service_role`. This matches Req 13.7 and
  the lifecycle diagram. A replaced record is `cancelled`, so Req 12.6 (private fields editable on a
  Locked_Record) does not apply to it.
- `replaced_at`, `corrects_record_id` and `recorded_at` are in no column privilege for `authenticated`
  (insert or update, see "Insert path"), and `service_record_corrections` has no INSERT, UPDATE or DELETE
  grant to `authenticated` or `anon`. A normal user cannot produce the shape; only
  `correct_service_record` (which first checks `owner` or `manager`, a valid reason and workshop
  membership) can.
- A `service_role` caller can produce the shape, but only by inserting a correction row with a 3 to 200
  character reason, setting the marker and cancelling the record with no locked value changed, and the
  audit trigger writes a `correct` row. That is a correction, not an edit.
- The trigger runs `SECURITY DEFINER` only so its lookups ignore RLS. It makes no decision from the
  caller's identity.
- Switching a passport off (`active = false`) does not unlock, because the test is that the row exists.

**Proof the design has to pass** (listed in the tests): a user, a `service_role` caller and the function
owner each fail to update a locked field; each also fails to update any field of a replaced record;
setting any `app.*` setting changes nothing; the reset succeeds on a database where passports, locked
records and a same-day correction exist; and the reset function's own text contains no `set_config`,
`disable trigger` or `session_replication_role`.

## Demo_Passport protection

**Rule (Req 14.11 to 14.13).** The fixed Demo_Passport, the row for vehicle
`d3000000-0000-4000-9000-000000000004`, can never be re-issued or switched off, by anyone, and no
passport with any other token can be inserted for that vehicle. Other demo vehicles are not affected and
stay re-issuable by an owner or manager.

**One enforcement point, in the database,** a trigger on `vehicle_passports` keyed on the vehicle id:

```sql
create or replace function private.protect_demo_passport()
returns trigger language plpgsql set search_path = '' as $$
declare
  c_vehicle constant uuid := 'd3000000-0000-4000-9000-000000000004';
  c_token   constant text := 'de0de0de0de0de0de0de0de0de0de0de';
begin
  if tg_op = 'INSERT' then
    if new.vehicle_id = c_vehicle
       and (new.public_token is distinct from c_token or new.active is not true) then
      raise exception 'demo_passport_protected' using errcode = 'P0001';
    end if;
  elsif old.vehicle_id = c_vehicle or new.vehicle_id = c_vehicle then
    if (new.vehicle_id, new.public_token, new.active, new.issued_at)
       is distinct from (old.vehicle_id, old.public_token, old.active, old.issued_at) then
      raise exception 'demo_passport_protected' using errcode = 'P0001';
    end if;
  end if;
  return new;
end $$;

create trigger vehicle_passports_protect_demo
  before insert or update on public.vehicle_passports
  for each row execute function private.protect_demo_passport();
```

- `reissue_vehicle_passport` and the Data API's `UPDATE (active)` both reach the table, so both fire the
  trigger; no second copy of the rule is needed in the function. The function maps the error to the staff
  message.
- It keys on data (the vehicle id and the fixed token), reads no role and no session setting, and applies
  to `service_role` too.
- **The Demo_Reset passes it with no exemption**, by the same argument as the lock: it `DELETE`s the
  passport row and `INSERT`s it again with the fixed token and `active = true`. An insert with the fixed
  token is exactly what the trigger allows, and the trigger does not fire on delete.
- Insert protection matters because, if the row were ever missing, a staff user could otherwise create a
  passport for the demo vehicle with a random token, which the landing button would not find. The
  trigger refuses that.
- The staff message is "The sample passport can't be changed." (Error handling table).

## Components and interfaces

### Migrations (SQL shown in full to the user, and applied only after their go)

| # | File name (timestamp added by `local migration create`) | Content |
|---|---|---|
| M1 | `service_passport_columns` | `vehicles.body_type`; `vehicle_passports.issued_at`; `service_records.recorded_at`, `replaced_at`, `corrects_record_id`; **column-level INSERT grant on `service_records`**; `service_record_corrections` table with RLS |
| M2 | `service_record_lock_and_correction` | `check_correction_link` and lock triggers; `correct_service_record`; `mark_reminders_returned` amended; audit trigger split and `write_audit_log` action argument |
| M3 | `reissue_vehicle_passport` | `reissue_vehicle_passport`; passport audit trigger split; **`protect_demo_passport` trigger** |
| M4 | `get_vehicle_passport_v2` | drop and create the public function; grants |
| M5 | `reset_demo_workshop_passport` | replaces `reset_demo_workshop()` |

Each migration is created with `aws amplifygen3 local migration create`, shown in full, applied only to
the Local_Stack after approval, and tested before the next. Nothing is applied to the
Preview_Environment during this spec's design.

## Data Models

```sql
-- M1 (sketch)
alter table public.vehicles
  add column body_type text check (body_type in ('saloon','suv','pickup','hatchback'));
-- UPDATE grant on vehicles is column-based, so add body_type to it (mechanics have no policy).

alter table public.vehicle_passports
  add column issued_at timestamptz not null default now();

alter table public.service_records
  add column recorded_at        timestamptz not null default now(),
  add column replaced_at        timestamptz,
  add column corrects_record_id uuid,
  add constraint service_records_corrects_fk foreign key (workshop_id, corrects_record_id)
    references public.service_records (workshop_id, id),
  add constraint service_records_replaced_consistent
    check (replaced_at is null or status = 'cancelled');
-- plus the column-level INSERT grant shown in "Insert path"

create table public.service_record_corrections (
  id            uuid primary key default gen_random_uuid(),
  workshop_id   uuid not null,
  record_id     uuid not null,
  kind          text not null check (kind in ('replaced','withdrawn')),
  corrected_by  text not null,
  corrected_at  timestamptz not null default now(),
  reason        text not null check (char_length(btrim(reason)) between 3 and 200),
  constraint service_record_corrections_record_fk foreign key (workshop_id, record_id)
    references public.service_records (workshop_id, id),
  constraint service_record_corrections_one_per_record unique (record_id)
);
alter table public.service_record_corrections enable row level security;
grant select on public.service_record_corrections to authenticated;   -- no write grant at all
create policy "corrections_select_management" on public.service_record_corrections
  for select to authenticated
  using (workshop_id in (select private.my_workshop_ids())
         and (select private.my_role(workshop_id)) in ('owner','manager'));
```

- The backfill sets `body_type` for demo cars from their model text (`Saloon`, `SUV`, `Pickup`,
  `Hatchback`); `Bus` and all non-demo vehicles stay null.
- `recorded_at` for rows that exist when M1 runs becomes the migration time. It only feeds "last
  updated", which also takes the larger `issued_at`, so no history is misdated on the page.
- The new table holds ids, a kind, the acting user id, a time and the reason. Owners and managers read
  it; it holds no customer data.

## Components (continued): functions, audit and front end

### `correct_service_record`

```text
public.correct_service_record(
  p_record_id uuid, p_reason text, p_withdraw boolean default false,
  p_service_type text default null, p_last_service_date date default null,
  p_last_service_mileage integer default null, p_service_interval_days integer default null,
  p_mileage_interval integer default null) returns uuid   -- the replacement id, or null for a withdrawal
```

`SECURITY DEFINER`, `search_path = ''`, EXECUTE to `authenticated` only. In one transaction:

1. Lock the record row (`FOR UPDATE`). A missing record and a record of another workshop raise the same
   `not_allowed` error, so a caller cannot probe other workshops.
2. Require `private.my_role(workshop_id)` in (`owner`, `manager`), else `not_allowed`.
3. Require status `completed`, `replaced_at` null and a passport row for the vehicle, else
   `not_correctable`.
4. Require `btrim(p_reason)` of 3 to 200 characters, else `reason_invalid`.
5. Unless withdrawing, require a non-blank `p_service_type` and a service date, else `details_invalid`.
6. Insert the `service_record_corrections` row (`kind` `replaced` or `withdrawn`, `corrected_by`
   `auth.uid()`).
7. Unless withdrawing, insert the replacement: `status = 'completed'`, `corrects_record_id` set (the
   `check_correction_link` trigger finds the row from step 6), the new values from the parameters, and
   the private fields (technician, notes, parts, photos, warranty) copied from the old record. No
   `service_costs` row is copied; the cost stays with the original, which staff still see in history.
8. Update the old record to `status = 'cancelled'`, `replaced_at = now()`. The lock accepts it (shape in
   step 5 of the trigger).
9. No odometer reading is written and `vehicles.current_mileage` is untouched.

`private.mark_reminders_returned()` gets one added condition, `and new.corrects_record_id is null`, so a
replacement never marks an earlier cycle `returned`. The old record's reminders keep their state.

### `reissue_vehicle_passport`

```text
public.reissue_vehicle_passport(p_vehicle_id uuid) returns text   -- the new token
```

`SECURITY DEFINER`, `search_path = ''`, EXECUTE to `authenticated` only. It finds the passport row,
requires `owner` or `manager` of that row's workshop (same `not_allowed` error for "no such passport"
and "wrong workshop"), then runs one statement:

```sql
update public.vehicle_passports
   set public_token = encode(extensions.gen_random_bytes(16), 'hex'),
       active = true, issued_at = now()
 where vehicle_id = p_vehicle_id
returning public_token;
```

One statement means no moment with two valid tokens. The old token is overwritten, so it is stored
nowhere, and the audit row holds no token. For the Demo_Passport the `protect_demo_passport` trigger
raises `demo_passport_protected` and nothing changes.

### Audit changes

`private.write_audit_log()` reads an optional trigger argument as the action name:
`coalesce(nullif(tg_argv[0], ''), lower(tg_op))`. Existing triggers pass no argument, so their rows do
not change. The two generic triggers on the affected tables are split so a correction and a re-issue each
produce exactly one row:

| Table | Trigger | Fires on | Action written |
|---|---|---|---|
| `service_records` | generic insert/delete | `after insert or delete` | `insert` / `delete` |
| `service_records` | generic update | `after update when (old.replaced_at is not distinct from new.replaced_at)` | `update` |
| `service_records` | correction | `after update when (old.replaced_at is null and new.replaced_at is not null)`, argument `'correct'` | `correct` |
| `vehicle_passports` | generic insert/delete | `after insert or delete` | `insert` / `delete` |
| `vehicle_passports` | generic update | `after update when (old.public_token = new.public_token)` | `update` (for `active`) |
| `vehicle_passports` | re-issue | `after update when (old.public_token is distinct from new.public_token)`, argument `'reissue'` | `reissue` |

The audit function copies identifiers only: never the reason, a token, or a service value. A refused
update (lock or demo protection) raises before any `AFTER` trigger, so it writes no audit row.

`audit_log.action` had a check allowing only `insert`, `update` and `delete`; migration `20261225004044_audit_log_correct_and_reissue_actions.sql` widens it to add `correct` and `reissue` (found at M2 review, before any correction ran).

### `get_vehicle_passport` (M4)

```text
public.get_vehicle_passport(p_token text) returns table (
  workshop_name text, workshop_whatsapp text,
  make text, model text, year integer, fuel_type text, body_type text, masked_plate text,
  last_updated date,
  record_reference text, service_date date, service_type text, service_mileage integer,
  next_due_date date, next_due_mileage integer, service_interval_days integer,
  corrected_on date)
```

- `LANGUAGE sql`, `STABLE`, `SECURITY DEFINER`, `SET search_path = ''`; `REVOKE ALL … FROM public`;
  `GRANT EXECUTE … TO anon, authenticated`. A signed-in staff browser calls functions as
  `authenticated`, so "Open passport" would fail without the second grant. Anonymous EXECUTE stays on this
  one function only (Req 8.2).
- The token is checked first: `where p_token ~ '^[0-9a-f]{32}$' and p.public_token = p_token and p.active`.
  Any other string gives zero rows, with no error text.
- One row per Passport_Record; the vehicle columns repeat on each row. A valid passport with no records
  returns one row whose record columns are null (the left join, as today), which is how the page tells
  "no records yet" from "invalid link".
- `record_reference` is `upper(left(md5(s.id::text), 8))` (changed from `upper(left(s.id::text, 8))` in
  migration 20261228182203, decision D48: the id prefix was identical on every fixed-id demo record).
- `corrected_on` is `(c.corrected_at at time zone 'Africa/Lagos')::date` from the correction row of the
  record this one replaces (`s.corrects_record_id`), and null otherwise. Only the date is read; the reason
  and acting user are never selected.
- Records are filtered `s.status = 'completed'` in the join condition. Replaced and withdrawn records are
  `cancelled`, so that single rule excludes them.
- `last_updated` is
  `(greatest(p.issued_at, max(recorded_at of those records), max(corrected_at of the vehicle's corrections)) at time zone 'Africa/Lagos')::date`.
- Not selected anywhere: customer table, `vin`, `service_costs`, `technician`, `notes`, `parts_used`,
  `photos`, `invoice_reference`, `plate_normalised` (only its masked form), user ids and `workshop_id`.
- Masking is unchanged (all but the last three characters become `*`).

### Front end

| File | Role |
|---|---|
| `src/route.ts` | Adds route `passport` for `#/passport/<token>` and `passportTokenFromHash()`. `#/passport-sample` stays and resolves to the Demo_Token. Both are public (never guarded) |
| `src/passport.ts` | `fetchPassport(token)`: one `rpc('get_vehicle_passport')` call; maps rows to `PassportData` or `null`; network failure returns a typed error |
| `src/lib/passportModel.ts` | Pure functions: `buildPassportView`, `latestRecord`, `sortHistory`, `intervalProgress`, `plainServiceTitle`, `dueState`, `bodyTypeDrawing` |
| `src/lib/passportLinks.ts` | `passportAddress(base, token)`, `contactLink(...)`, `reportLink(...)`, `maskPlate` (reference copy used by tests) |
| `src/lib/qr.ts` | Wraps `uqr`: `qrMatrix(text)` returns the boolean matrix; `qrPath(matrix, quiet = 4)` returns one SVG path string |
| `src/components/PassportPage.tsx` | Page shell and states: loading, error with "Try again", invalid link, valid |
| `src/components/passport/*` | `Hero`, `IntervalBar`, `VehicleSpec`, `HistoryList`, `VerifiedStamp`, `ReportButton`, `CarDrawing` (four inline SVG components, `aria-hidden`) |
| `src/components/PassportPanel.tsx` | Staff panel on the vehicle screen: create, address, copy, open, QR, print, re-issue |
| `src/components/CorrectRecordSheet.tsx` | Bottom sheet for the correction (reuses the `VoidReadingSheet` pattern: dialog, reason field, focus return) |
| `src/components/Vehicles.tsx` | `ServiceHistory` rows get a "Locked" label, a "Corrected" label with reason for management, and the management-only "Correct this record" button; the vehicle form gets the Body_Type select |
| `src/App.tsx`, `src/components/Landing.tsx` | `PassportPlaceholder` removed; landing link points to `#/passport/<Demo_Token>` |
| `src/demo.ts` | Exports `DEMO_PASSPORT_TOKEN`; the page shows `DemoBanner` when the token equals it |
| `src/styles/passport.css` | Page, stamp animation, QR and print rules, tokens only |

### Page layout (mobile first, one column)

```
Header (56px)  workshop name · Daylight/Night toggle
[Demo banner, sample passport only]
NEXT SERVICE DUE                      (hero, Barlow Condensed ≥ 16px, numbers JetBrains Mono)
  Fri 18 Dec 2026   ·   61,000 km     (By date / By mileage)
  [=========----] 80% of interval      (bar + text, icon + status word)
Car drawing (decorative)
Make · Model · Year · Fuel · Plate (***123)
Verified service history (newest first)
  Oil and filter change               [ Verified by <Workshop> ]  (stamp)
  12 Nov 2026 · 58,000 km · Record A1B2C3D4        Report an error
[Contact workshop]  [Report an error]
Footer: This passport shows verified workshop records only. No owner contact details or prices are
published.   Last updated 18 Dec 2026
```

Hero state words: over 100% shows "Overdue by N days" (`--status-overdue`, flag icon); 80% to 100% shows
"Due soon" (`--status-due`, clock icon); under 80% shows "On schedule" in `--color-ink` text with the
check icon (no status colour, as the user decided). The state is always icon plus text.

### Interval bar, titles, links (pure rules)

- `elapsed = lagosToday − service_date` in whole days (Lagos calendar day, using the existing `toLagos`
  helper in `src/lib/display.ts`). `pct = round(elapsed / service_interval_days × 100)`, clamped to 0 at
  the low end. The bar fill is `min(pct, 100)`. When `elapsed > interval` the label is
  `Overdue by (elapsed − interval) days`. The bar renders only when the Latest_Record has a due date and
  an interval in days.
- `plainServiceTitle(raw)`: trim and collapse spaces; blank gives "Service"; a value made only of
  lower-case letters, digits, `_` or `-` becomes sentence case with spaces (`oil_change` becomes "Oil
  change"); anything else is shown as typed.
- `contactLink` and `reportLink` build
  `https://wa.me/<digits of workshop_whatsapp>?text=<encodeURIComponent(message)>`. Messages use make,
  model, year and the masked plate only; the report message adds `Record <reference>`.
- The QR address is `location.origin + location.pathname + '#/passport/' + token`.

### Stamp motion (the signature moment)

```css
.passport-stamp {
  animation: passport-stamp-press var(--motion-tap) var(--ease-race) both;
  animation-delay: calc(min(var(--stamp-index, 0), 4) * 40ms);
}
@keyframes passport-stamp-press { from { transform: scale(1.04); } to { transform: scale(1); } }
@media (prefers-reduced-motion: reduce) { .passport-stamp { animation: none; } }
```

120 ms per stamp, delay at most 160 ms, so the last stamp ends by 280 ms (under the 300 ms rule of §7).
It runs once on first render, hides nothing with opacity, and the reduced-motion block removes it, so the
final state is the starting state. The page has no other `animation` or `transition`.

### QR code and printing

- `uqr` draws nothing for us. `qrMatrix` returns the module matrix and the component renders one
  `<svg role="img" aria-label="QR code for this passport">` with a light background rect and a single
  `<path>` for dark modules, with a 4-module quiet zone.
- Colours must not flip in Night, because many scanners fail on inverted codes. `--color-bg` and
  `--color-surface` flip under `[data-theme="night"]`, so the QR uses `--color-on-brand` (white) as the
  light colour and `--color-on-volt` (`#12161C`) as the dark colour, which stay fixed in both themes.
- "Print sticker" calls `window.print()`. A `@media print` rule hides everything except the sticker
  block: QR, "Scan for service history" and the Masked_Plate. No motion in print.

### QR_Package: `uqr@0.1.3` (approved; not installed)

Registry facts read on 23 Dec 2026 (read-only `npm view` calls and the npm downloads API, week of 15 to
21 Dec 2026): MIT licence; 13,760,515 weekly downloads; published by two npm maintainers; no runtime
dependencies; no `preinstall`, `install` or `postinstall` script (its `build`, `dev`, `lint`, `release`,
`play`, `test` and `typecheck` scripts are developer scripts that npm does not run for a dependency);
79 KB unpacked; last published 3 Apr 2026; ESM and CJS with bundled types; registry signature present;
integrity `sha512-0rjE8iEJe4YmT9TOhwsZtqCMRLc5DXZUI2UEYUUg63ikBkqqE5EYWaI0etFe/5KUcmcYwLih2RND1kq+hrUJXA==`.
It is a 0.x release, so the version is pinned exactly.

**Not installed.** At the install task, and only then, the command is:

```
npm install --save-exact --ignore-scripts uqr@0.1.3
```

followed by an entry in `THIRD_PARTY_NOTICES`. The code depends only on "returns a boolean matrix", so
the package can be swapped later without changing anything else.

### Demo data (M5)

- **Demo_Token:** `de0de0de0de0de0de0de0de0de0de0de` (32 lowercase hex characters, so it passes the
  function's format check; fictional and public by design).
- **Demo_Passport vehicle:** `d3000000-0000-4000-9000-000000000004`: make "Demo", model "SUV", plate
  `DEM104BB`, fuel petrol, `body_type = 'suv'`. It has three completed records (Brake pads replacement 200
  days ago, Oil and filter change 120 days ago, Tyre rotation 40 days ago), each with a due date (90-day
  interval) and a due mileage. The latest is 40 days old, so the bar shows 44% on the day of the reset,
  inside the 10% to 90% window. Three service types satisfy Req 14.5.
- All other demo cars get `body_type` from their model text; the "Bus" cars stay unset and show the
  saloon drawing if anyone creates a passport for them.
- The landing button and `#/passport-sample` both open `#/passport/de0de0…`.
- The Demo_Passport is protected (see above), so it never needs restoring. The reset still deletes any
  passport created on another demo vehicle during the day, as it does today; those can be re-issued by an
  owner or manager while they exist.

## Error handling

| Situation | What the user sees | What the system does |
|---|---|---|
| Passport unknown, inactive, revoked or malformed token | "This passport link is no longer valid" and a sentence to ask the workshop for the current QR code | Function returns no rows; page shows nothing else |
| Network fails on the public page | "We couldn't load this passport. Check your network and try again." and a "Try again" button | No partial render |
| Passport created while offline | "You're offline." | Control disabled |
| Create fails | "We couldn't create the passport. Try again." | Vehicle unchanged |
| Re-issue refused (`not_allowed`) | "Only an owner or manager can re-issue a passport." | Nothing changes |
| Re-issue or switch-off of the sample passport (`demo_passport_protected`) | "The sample passport can't be changed." | Nothing changes |
| Re-issue fails | "We couldn't re-issue the passport. The old link still works." | Nothing changes (single statement) |
| Edit of a locked or frozen record (`record_locked`) | "This record is on the vehicle passport, so it can't be edited. Use Correct this record." For a corrected record: "This record was corrected and can't be edited." | Row unchanged |
| Correction reason bad | "Write a short reason, between 3 and 200 characters." | Nothing saved |
| Correction refused (`not_allowed`, `not_correctable`) | "Only an owner or manager can correct a record." or "This record can't be corrected." | Nothing saved |
| Correction fails | "We couldn't save the correction. The record is as it was." | Transaction rolled back |
| Workshop has no WhatsApp number | "This workshop has not added a WhatsApp number yet." | Both buttons hidden |

Database errors are mapped by their error token in one helper, the way the reading void maps its errors,
and no raw error or stack trace reaches the screen.

## Security notes

- The anonymous surface is one function. Its column list is the allow-list in Req 8.3; adding a column
  needs a new migration and a test change.
- The token travels in the URL fragment, which browsers do not send to servers or in referrers, and the
  page also sets `<meta name="referrer" content="no-referrer">`, a `noindex` robots tag, and loads no
  third-party resource.
- Brute force: 128-bit tokens make guessing infeasible. No rate-limiting service is added (D9).
- Re-issue stops new loads from the old link at once. A page already open in someone's browser keeps what
  it already loaded until it is reloaded.
- The Demo_Token is known and public. It only ever shows the fictional Demo_Workshop vehicle.
- Every protection in this spec (column grants, lock, link check, demo protection) decides from data and
  privileges. None reads a session setting or the caller's name.

## Testing strategy

Tests run with the project's own runner (`tsx --test`), fast-check 4 (already installed) with at least
100 runs per property, the `env -u` prefix, and the full suite in the background. DB-backed tests use the
Local_Stack through `tests/helpers.ts`. Test files: `tests/passport-function.test.ts`,
`tests/passport-lock.test.ts`, `tests/passport-insert-path.test.ts`, `tests/passport-reissue.test.ts`,
`tests/passport-demo-protection.test.ts`, `tests/passport-correction.test.ts`,
`tests/passport-model.properties.test.ts`, `tests/passport-render.test.ts`,
`tests/passport-demo.test.ts`, `tests/passport-static.test.ts`. Spec 1's `migration-0006` tests are
updated for the new column set.

| Area | Method |
|---|---|
| Function leaks nothing, exact columns, malformed tokens, token isolation | Properties and catalog examples |
| Lock, frozen rows, correction, re-issue, role matrix, cross-workshop, audit rows | Integration examples (one per role and caller) plus the lock property |
| **Insert path** | Integration examples as an owner, a manager and a service adviser through the Data API: insert naming `replaced_at`, `corrects_record_id` or `recorded_at` fails with `42501`; update of each fails with `42501`; the same insert without them still works; `record_service` and CSV import still work; a `service_role` insert with `corrects_record_id` and no matching correction row fails with `correction_link_invalid`; `correct_service_record` is the only path that produces a row with `corrects_record_id` set |
| **Demo protection** | Integration examples: re-issue of the Demo_Passport fails with `demo_passport_protected` as an owner, a manager and `service_role` (direct `UPDATE`); `UPDATE … SET active = false` on it fails through the Data API and as `service_role`; an `INSERT` for the demo vehicle with another token fails; re-issue of a different demo vehicle's passport by an owner or manager succeeds; the Demo_Reset run twice leaves the Demo_Token unchanged and passes with the trigger present; no `set_config`, `disable trigger` or `session_replication_role` in the reset text |
| Interval maths, ordering, hero source, formatters, link builders, reason validator, QR path | Pure properties |
| Page states, labels, roles, banners, announcements | Render tests (server-render the components, as the existing `*-render.test.ts` files do) |
| CSS rules (single animation, reduced motion, tokens only, 48 px, no hex), asset size, brand-name scan, Car_Drawing content | Static scans of source files |
| Contrast, 360 px and 200% zoom, drawings looking generic | Manual review in the browser, recorded at the checkpoint |
| Migrations, demo reset | Integration examples on the Local_Stack |

## Correctness Properties

*A property is a statement that holds for every valid input. Each is implemented by one fast-check test
of at least 100 runs, tagged `Feature: service-passport, Property N`.*

### Property 1: Address carries only the token

*For any* token and base address, `passportAddress` ends with `#/passport/` followed by exactly that
token, and the address contains no plate, VIN, vehicle id, customer id or workshop id value supplied
alongside it.

**Validates: Requirements 1.2**

### Property 2: Passport output never contains Never_Public_Data

*For any* generated vehicle, customer (name, phone, e-mail, address), service record (technician, notes,
parts, cost, invoice reference) and VIN, every value returned by `get_vehicle_passport` contains none of
those strings, and the plate in the output is never the full plate.

**Validates: Requirements 4.2, 5.6, 8.4**

### Property 3: Masked plate

*For any* normalised plate, the masked plate equals the reference `mask` (all but the last three
characters replaced by `*`; three or fewer characters unchanged) and, for plates longer than three
characters, does not equal the plate.

**Validates: Requirements 4.2**

### Property 4: Every invalid token gives the same empty result

*For any* string that is an unknown token, the token of an inactive passport, an old token after a
re-issue, or a malformed string (wrong length, upper case, characters outside hex), the function returns
zero rows without raising an error, and the result is identical in all of those cases.

**Validates: Requirements 2.2, 8.5, 8.8**

### Property 5: A token returns only its own vehicle

*For any* two vehicles with passports and different history, calling the function with one token returns
rows of that vehicle only.

**Validates: Requirements 8.7**

### Property 6: Only completed, current records, newest first

*For any* set of service records with mixed statuses, replaced and withdrawn records and random dates,
the function returns exactly the records that are `completed` and not replaced, ordered by service date
from newest to oldest, and a replacement appears once its original does not.

**Validates: Requirements 5.1, 5.7, 5.9, 13.17**

### Property 7: Hero uses the latest record

*For any* non-empty list of passport records, the hero's due date and due mileage are those of the record
with the latest service date, and of no other record.

**Validates: Requirements 3.13**

### Property 8: Interval progress

*For any* service date, interval in days and Lagos day, the percentage equals
`max(0, round(elapsed / interval × 100))`, the bar fill is that value capped at 100, and the label is
"Overdue by N days" with `N = elapsed − interval` exactly when `elapsed > interval`, otherwise "N% of
interval".

**Validates: Requirements 3.5, 3.6, 3.7**

### Property 9: Last updated is the latest date

*For any* passport issue time, record times and correction times, the returned last-updated date is the
Lagos calendar date of the latest of them.

**Validates: Requirements 7.3**

### Property 10: Re-issue leaves exactly one valid token

*For any* number n ≥ 1 of consecutive re-issues of one non-demo passport, only the latest token returns
rows, every earlier token returns none, all tokens are 32 lowercase hex characters, and no two tokens are
equal.

**Validates: Requirements 11.4, 11.5**

### Property 11: Locked and frozen records cannot be changed in place

*For any* caller (owner, manager, service adviser, `service_role`, the function owner) and any change to
service date, mileage, either interval, service type or status of a completed record whose vehicle has a
passport, the update is refused and the row is unchanged; a change to only private fields of that record
is accepted; *for any* change to any column of a record whose `replaced_at` is set, the update is refused
for every caller; and setting any `app.*` session setting changes none of these outcomes.

**Validates: Requirements 12.1, 12.2, 12.10, 13.7**

### Property 12: A correction keeps the original

*For any* sequence of corrections (replace or withdraw) on a vehicle's records, the number of
`service_records` rows never decreases, each replaced record keeps its original date, mileage, intervals
and type, and the service-record and correction-row counts increase by the expected amounts.

**Validates: Requirements 13.7**

### Property 13: Reason validation

*For any* string, the reason validator (front end) and `correct_service_record` (database) accept it if
and only if its trimmed length is between 3 and 200 characters.

**Validates: Requirements 13.3, 13.10**

### Property 14: Click-to-chat messages

*For any* vehicle values and record reference, `contactLink` and `reportLink` target only the workshop
number, the decoded message contains the masked plate and never the full plate, and `reportLink`'s decoded
message contains the record reference exactly.

**Validates: Requirements 6.3, 6.4**

### Property 15: QR path matches the package matrix

*For any* passport address, the module matrix used to draw the QR code equals the matrix returned by
`uqr` for that address, the drawn path has a quiet zone of at least 4 modules on every side, and the path
encodes no other text.

**Validates: Requirements 10.5**

Requirements 3.2, 3.3 and 7.2 (date and mileage formatting) are covered by example tests with fixed dates
and mileages, because the formats are fixed strings. The insert-path rules (12.11) and the Demo_Passport
rules (14.11 to 14.13) are covered by the integration examples in the testing table, because they are
privilege and trigger checks on a fixed set of cases, not properties over generated input.

## Coverage map

| Requirement | Covered by |
|---|---|
| 1 Public page, address, loading, errors, noindex | Property 1; render and static tests; Req 1.3 catalog check |
| 2 Invalid link | Property 4; render test |
| 3 Hero and bar | Properties 7, 8; render and static tests |
| 4 Vehicle details and drawing | Properties 2, 3; render tests; mapping example |
| 5 History and stamps | Properties 2, 6; render tests |
| 6 Contact and report | Property 14; render tests |
| 7 Footer, last updated | Property 9; render test |
| 8 Narrow access | Properties 2, 4, 5; catalog tests |
| 9 Body type and drawings | Static scans; migration and role examples |
| 10 Staff panel and QR | Property 15; render and integration examples |
| 11 Re-issue | Property 10; role, workshop and audit examples |
| 12 Lock, including 12.11 insert path | Property 11; insert-path examples; examples for 12.3 to 12.9 |
| 13 Correction, including frozen 13.7 | Properties 6, 11, 12, 13; integration examples |
| 14 Demo, including 14.11 to 14.13 | Demo-protection examples; demo integration examples; reset text scan |
| 15 Motion and look | Static scans; manual browser review |
| 16 Delivery | Task checkpoints; no migration applied, no install, no deploy, no commit without your go |

## Known limits (accepted)

- A `service_role` caller can still delete rows; the lock covers in-place edits (see the reset section).
- A replacement record starts a new Due_Cycle. Reminders already created or sent for the replaced record
  are not carried over, so the nightly job may create the replacement's own reminders if its dates fall on
  a lead point.
- The cost of a corrected record stays on the original record. A frozen record's `service_costs` row is a
  separate table and is not covered by the freeze.
- A page already open in a browser keeps its content after a re-issue until it is reloaded.

## Changes made at the second review

1. **Demo_Passport protection** (Req 14.11 to 14.13, new): a data-keyed trigger on `vehicle_passports`
   refuses re-issue, `active` changes and a wrong-token insert for the demo vehicle, for every caller. Other
   demo vehicles stay re-issuable. Tests listed above.
2. **Insert path** (Req 12.11, new): confirmed staff create records through `record_service`; the
   table-wide INSERT grant is replaced by a column list in M1; only `correct_service_record` can set
   `corrects_record_id`, backed by a `BEFORE INSERT` link check. Tests listed above.
3. **Frozen means frozen** (Req 13.7 strengthened): step 1 of the lock trigger refuses every update to a
   record with `replaced_at` set. Property 11 extended.
4. **"On schedule"** uses `--color-ink` text with the check icon.
5. **`uqr@0.1.3` approved**; not installed until the install task.
6. Earlier agreed points kept: function also granted to `authenticated`; `service_record_corrections`
   table; Req 13.14 and 11.10 name one `correct` row and one `reissue` row; Req 10.5, 16.13 and 16.16 name
   the QR_Package; Req 14.4 no longer contradicts the demo rules; no delete guard, with the `service_role`
   delete limit written down.

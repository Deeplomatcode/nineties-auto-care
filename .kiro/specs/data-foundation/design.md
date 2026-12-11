# Design Document

## Overview

Spec 1 builds the Postgres schema behind Nineties Auto Care on the Amplify Gen 3 managed backend: twelve tenant-scoped tables, two helper functions, two public-facing functions, one view, trigger-based auditing, row-level security (RLS) on everything, and fictional seed data for two workshops. Everything is delivered as ordered files in `migrations/`, developed and tested on the local Docker stack, then deployed once to `preview`.

The central design decision is **how a request's access is decided**. Nothing is read from a JWT claim. Every check resolves to a lookup against `workshop_members`, wrapped in two `SECURITY DEFINER` helper functions placed in a `private` schema the Data API cannot serve. All other RLS policies call those two helpers. This keeps the 40-plus policies this schema needs short, consistent, and easy to audit — the access rule lives in one place, not copy-pasted into every policy.

## Key decisions

| Decision | Why |
|---|---|
| Two helper functions (`private.my_role(workshop_id)`, `private.my_workshop_ids()`) instead of per-table logic | One lookup per policy, same shape every time; `db lint` and review check two functions instead of forty policies |
| `service_costs` as its own table, not a column set on `service_records` | Mechanics get a read grant on `service_records` with no risk of a cost column leaking through; matches the agreed Role split |
| `consents` has no UPDATE/DELETE grant at all; a `current_consents` view computes "latest wins" | Makes the append-only rule a grant fact, not a trust-the-app-code fact |
| `vehicle_passports` and `create_workshop` are the only two `public`-schema functions that bypass RLS by design (both `SECURITY DEFINER`) | Both need to run before normal membership-based RLS could apply: the passport for `anon`, workshop creation for a user who is not yet a member of anything |
| Composite foreign keys (`(workshop_id, customer_id)` style) instead of plain `customer_id` foreign keys | Turns "child must belong to the same workshop as its parent" into a single foreign-key constraint Postgres enforces on every write, with no trigger |
| Audit log written by `AFTER` triggers, not by application code | Guarantees a row even if the write came from `service_role` or a bug in a later feature's code; audit coverage doesn't depend on every future code path remembering to log |
| The audit trigger function resolves `entity_id` and `workshop_id` per table rather than assuming every table has both an `id` and a `workshop_id` column | `workshops` has no `workshop_id` column (it IS the workshop), `workshop_members` has a composite key with no single `id`, and `vehicle_passports` has `vehicle_id` as its primary key with no separate `id` — a single hardcoded `NEW.id`/`NEW.workshop_id` reference would fail or silently log the wrong value for three of the eight audited tables |
| `workshop_id` is immutable on every Business_Table, enforced by column-level `UPDATE` grants that exclude `id`, `workshop_id` and `created_at`, plus a `BEFORE UPDATE` trigger that rejects any change to `workshop_id` for every role, including `service_role` | A column-level grant stops `authenticated` and `anon` from ever naming `workshop_id` in an UPDATE's column list; the trigger is the backstop that makes the rule unconditional, since `service_role` bypasses RLS and grants entirely |
| `workshop_members.role` enforced with a `check` constraint and a trigger for "one owner-removal protection" | Simpler to read and to test than a stored procedure; a trigger is used because the rule needs to see sibling rows, which a `check` constraint cannot do |
| Local stack first, one `deploy --prebuilt public` at the end | Matches the account being new and cost-sensitive; avoids multiple preview deployments while the schema is still moving |

## Open items (not built in this spec)

- **Customer erasure (NDPA right to deletion).** The product is built with the Nigeria Data Protection Act 2023 in mind, which gives a customer a right to request deletion of their data. This spec makes `customers` and most child tables delete-free by design (Requirements 9.7, 10.4, 10.5, 11.9, 12.8), which is correct for day-to-day staff use but means there is currently no path to actually erase a customer's data on request. A later spec must design: what "erasure" means against an append-only audit log and consent history that exist specifically to prove consent was given or withdrawn; whether erasure anonymises (replaces name/phone/email with a placeholder, keeps the row for referential and audit integrity) or hard-deletes; and who may trigger it (likely owner-only, with its own audit trail). Not designed or built here.
- **Lambda full-access finding**, carried from requirements Requirement 18 — see "Server-side access finding" below.

## Architecture

```mermaid
flowchart TB
    subgraph Callers
        Owner["owner / manager<br/>(authenticated)"]
        Adviser["service_adviser<br/>(authenticated)"]
        Mechanic["mechanic<br/>(authenticated)"]
        Anon["anon (passport page)"]
        SvcRole["service_role<br/>(future Lambda, not built here)"]
    end

    subgraph DataAPI["Data API (PostgREST-compatible)"]
        RLS["RLS policies\ncall private.my_role() / private.my_workshop_ids()"]
    end

    subgraph Public["public schema"]
        Workshops[(workshops)]
        Members[(workshop_members)]
        Customers[(customers)]
        Consents[(consents)]
        ConsentsView[/current_consents view/]
        Vehicles[(vehicles)]
        Odometer[(odometer_readings)]
        ServiceRecords[(service_records)]
        ServiceCosts[(service_costs)]
        Reminders[(reminders)]
        Replies[(customer_replies)]
        Passports[(vehicle_passports)]
        AuditLog[(audit_log)]
        CreateWorkshopFn[/create_workshop()/]
        PassportFn[/get_vehicle_passport()/]
    end

    subgraph Private["private schema (not served by Data API)"]
        MyRole[/my_role(workshop_id)/]
        MyWorkshops[/my_workshop_ids()/]
    end

    Owner --> RLS
    Adviser --> RLS
    Mechanic --> RLS
    Anon -- "get_vehicle_passport(token)" --> PassportFn
    SvcRole -. "bypasses RLS, out of scope this spec" .-> Public

    RLS --> MyRole
    RLS --> MyWorkshops
    MyRole --> Members
    MyWorkshops --> Members

    RLS --> Workshops & Members & Customers & Consents & Vehicles & Odometer & ServiceRecords & ServiceCosts & Reminders & Replies & Passports
    Customers -. "trigger" .-> AuditLog
    Workshops -. "trigger" .-> AuditLog
    Members -. "trigger" .-> AuditLog
    Consents -. "trigger" .-> AuditLog
    Vehicles -. "trigger" .-> AuditLog
    ServiceRecords -. "trigger" .-> AuditLog
    ServiceCosts -. "trigger" .-> AuditLog
    Passports -. "trigger" .-> AuditLog
    PassportFn --> Passports
    PassportFn --> Vehicles
    PassportFn --> ServiceRecords
    PassportFn --> Workshops
    ConsentsView --> Consents
    CreateWorkshopFn --> Workshops
    CreateWorkshopFn --> Members
```

## Components and interfaces

### Helper functions (`private` schema)

```sql
private.my_workshop_ids() returns setof uuid
  -- select workshop_id from public.workshop_members where user_id = (select auth.uid())

private.my_role(p_workshop_id uuid) returns text
  -- select role from public.workshop_members
  -- where workshop_id = p_workshop_id and user_id = (select auth.uid())
```

Both are `SECURITY DEFINER`, `STABLE`, `SET search_path = ''`, schema-qualified, and have `EXECUTE` granted only to `authenticated`. Every policy on every Business_Table is built from one of these two calls, wrapped as `(select private.my_role(workshop_id)) = 'owner'` or `workshop_id in (select private.my_workshop_ids())`, following the "evaluate once per statement" rule and the subquery-membership pattern from the skill's Postgres best practices.

### Role-to-table access matrix

This table is the single source of truth that Requirements 5–8 describe in prose and that the property test in "Correctness Properties" below checks exhaustively. "R" = select, "I" = insert, "U" = update, "D" = delete (D is blank everywhere — no role deletes any Business_Table row in this spec).

| Table | owner/manager | service_adviser | mechanic |
|---|---|---|---|
| `workshops` | R, U (own row) | R | R |
| `workshop_members` | R, I, U (role column only; own workshop) | R (own row only) | R (own row only) |
| `customers` | R, I, U | R, I, U | — |
| `consents` | R, I | R, I | — |
| `vehicles` | R, I, U | R, I, U | R |
| `odometer_readings` | R, I | R, I | R, I |
| `service_records` | R, I, U | R, I, U | R |
| `service_costs` | R, I, U | R, I, U | — |
| `reminders` | R, U | R, U | — |
| `customer_replies` | R, I, U | R, I, U | — |
| `vehicle_passports` | R, I, U | R, I, U | — |
| `audit_log` | R | — | — |

`reminders` has no `authenticated` or `anon` INSERT grant at all (Requirement 12.4); only `service_role` inserts, so the "I" a future Lambda needs is deliberately absent from this matrix — that is Spec 3's concern, not this one's.

**Mechanic reads `workshops`.** Requirements 6 and 7 never name `workshops` among the tables service_adviser or mechanic may read, so the matrix's `workshops` column follows Requirement 2.2 instead, which grants every Member of a Workshop read access to rows of that Workshop with no role carve-out. The `workshops` row holds no customer, consent or cost data, so this creates no privacy gap under Requirement 7.6. The migration (Checkpoint A) implements this for all four roles, and that is this spec's authority.

### Tables (by migration group)

1. **`0001_workshops_and_members`**: `workshops`, `workshop_members`, `private.my_workshop_ids`, `private.my_role`, `public.create_workshop`.
2. **`0002_customers_and_consents`**: `customers`, `consents`, `current_consents` view.
3. **`0003_vehicles_and_odometer`**: `vehicles`, `odometer_readings`.
4. **`0004_service_records_and_costs`**: `service_records`, `service_costs`.
5. **`0005_reminders_and_replies`**: `reminders`, `customer_replies`.
6. **`0006_vehicle_passports`**: `vehicle_passports`, `public.get_vehicle_passport`.
7. **`0007_audit_log`**: `audit_log`, the generic `private.write_audit_log()` trigger function, and one `AFTER INSERT OR UPDATE OR DELETE` trigger per audited table.
8. **`0008_audit_log_actor_fix`**: `create or replace function private.write_audit_log()` only — no table, index, grant or policy changes; it corrects the `actor` resolution described below, as a new migration rather than an edit to the deployed `0007` file (Requirement 1.4).

Each file is self-contained per Requirement 1.2: the table, its indexes, `enable row level security`, every grant and every policy for that table are in the same file.

## Data models

### `workshops`
| Column | Type | Notes |
|---|---|---|
| `id` | `uuid primary key default gen_random_uuid()` | |
| `name` | `text not null check (btrim(name) <> '')` | |
| `city` | `text` | |
| `whatsapp_number` | `text check (whatsapp_number ~ '^\+[1-9]\d{7,14}$')` | |
| `default_km_per_day` | `integer not null default 30 check (default_km_per_day > 0)` | |
| `created_at` | `timestamptz not null default now()` | |

### `workshop_members`
| Column | Type | Notes |
|---|---|---|
| `workshop_id` | `uuid not null references public.workshops(id) on delete cascade` | |
| `user_id` | `text not null references auth."user"(id) on delete cascade` | |
| `role` | `text not null check (role in ('owner','manager','service_adviser','mechanic'))` | |
| `created_at` | `timestamptz not null default now()` | |

Primary key: `(workshop_id, user_id)` — enforces "one row per user per workshop" (Requirement 8.6). A partial unique-like protection for "a workshop always has at least one owner" is enforced by a trigger (`private.check_last_owner()`) run `BEFORE UPDATE OR DELETE`, because it must see sibling rows, which a `check` constraint cannot do.

### `customers`
`id uuid pk`, `workshop_id uuid not null references workshops(id)`, `full_name text not null`, `phone_e164 text check (phone_e164 ~ '^\+[1-9]\d{7,14}$')`, `whatsapp_e164 text check (whatsapp_e164 ~ '^\+[1-9]\d{7,14}$')`, `email text`, `address text`, `customer_type text`, `preferred_channel text`, `notes text`, `created_at timestamptz not null default now()`. Unique key `(id, workshop_id)` so children can foreign-key to `(workshop_id, customer_id)`. Index on `(workshop_id, phone_e164)`.

### `consents`
`id uuid pk`, `seq bigint generated always as identity`, `workshop_id uuid not null`, `customer_id uuid not null`, foreign key `(workshop_id, customer_id) references customers(workshop_id, id)`, `channel text not null`, `purpose text not null check (purpose in ('service_reminders','marketing'))`, `status text not null check (status in ('given','withdrawn'))`, `captured_at timestamptz not null default now()`, `captured_by text not null default auth.uid()`, `source text`. No UPDATE or DELETE grant to any role (Requirement 9.2).

**`captured_by` is enforced in the RLS INSERT policy, not a table `check`.** A `check (captured_by = auth.uid())` would also run for `seed.sql` and any future `service_role` insert, both of which run with no signed-in user (`auth.uid()` is null), and would therefore reject every seed row. The policy only applies to `authenticated`:

```sql
create policy "consents_insert_staff" on public.consents
  for insert to authenticated
  with check (workshop_id in (select private.my_workshop_ids())
              and (select private.my_role(workshop_id)) in ('owner','manager','service_adviser')
              and captured_by = (select auth.uid()));
```

`service_role` and `seed.sql` bypass RLS entirely and set `captured_by` explicitly to the real actor (a staff user id) or `'system'`, so Requirement 9.6 ("captured_by must equal caller's id") is checked only where there is a caller to check it against.

**`captured_at` is excluded from the client's INSERT column grant**, so a caller cannot backdate a consent row: `grant insert (workshop_id, customer_id, channel, purpose, status, captured_by, source) on public.consents to authenticated;` — `captured_at` keeps its `default now()` and is never in the insertable column list for `authenticated`. `id` and `seq` are server-generated and likewise excluded from the grant. `captured_by` stays in the grant, deliberately: Property 13 (below) needs a caller to be able to attempt an explicit `captured_by` value so the `with check` above has something to reject; a caller who omits it gets the column default (`auth.uid()`) and satisfies the policy either way.

`current_consents` view (`security_invoker = true`), with `seq` as the tie-breaker instead of `id` (`uuid` has no meaningful order, so a tie on `captured_at` needs an actually-ordered column):
```sql
select distinct on (customer_id, channel, purpose) *
from public.consents
order by customer_id, channel, purpose, captured_at desc, seq desc
```

### `vehicles`
`id uuid pk`, `workshop_id uuid not null references workshops(id)`, `customer_id uuid not null`, foreign key `(workshop_id, customer_id) references customers(workshop_id, id)`, `make text`, `model text`, `year integer`, `vehicle_use text check (vehicle_use in ('private','ride_hailing','fleet','commercial'))`, `plate_normalised text check (plate_normalised ~ '^[A-Z0-9]*$')`, `vin text`, `fuel_type text`, `current_mileage integer check (current_mileage >= 0)`, `mileage_updated_at timestamptz`, `km_per_day numeric check (km_per_day >= 0)`, `km_per_day_source text not null default 'default' check (km_per_day_source in ('own_history','workshop_average','default'))`, `notes text`. Unique key `(id, workshop_id)`. Indexes on `(workshop_id, plate_normalised)` and `(workshop_id, vin)`. No DELETE grant.

### `odometer_readings`
`id uuid pk`, `workshop_id uuid not null`, `vehicle_id uuid not null`, foreign key `(workshop_id, vehicle_id) references vehicles(workshop_id, id)`, `reading_km integer not null check (reading_km >= 0)`, `read_at timestamptz not null default now()` (left insertable by `authenticated`, unlike `consents.captured_at`, so staff can enter a past reading from a paper record), `source text check (source in ('service_visit','customer_reply','staff'))`, `confirmed_by text not null default auth.uid()` with **no table-level check**, `estimate_at_time numeric`, `error_pct numeric`. INSERT and SELECT only — no UPDATE or DELETE grant.

**`confirmed_by` follows the same pattern as `consents.captured_by`** (Requirement 9.6's mechanism, applied here by the same reasoning): the equality rule lives in the RLS INSERT policy, not a table `check`, so a `service_role` insert (with no signed-in user) is not rejected. The INSERT policy's `with check` includes `confirmed_by = (select auth.uid())` alongside the workshop-membership and role checks already required for this table.

### `service_records`
`id uuid pk`, `workshop_id uuid not null`, `vehicle_id uuid not null`, foreign key `(workshop_id, vehicle_id) references vehicles(workshop_id, id)`, `last_service_date date`, `service_interval_days integer check (service_interval_days > 0)`, `last_service_mileage integer check (last_service_mileage >= 0)`, `mileage_interval integer check (mileage_interval > 0)`, `next_due_date date generated always as (last_service_date + service_interval_days) stored`, `next_due_mileage integer generated always as (last_service_mileage + mileage_interval) stored`, `service_type text`, `parts_used jsonb default '[]'`, `technician text`, `status text check (status in ('scheduled','in_progress','completed','cancelled'))`, `notes text`, `photos jsonb not null default '[]'`, `warranty_period_days integer check (warranty_period_days >= 0)`. Unique key `(id, workshop_id)`. No DELETE grant. `photos` carries no check, index, policy reference or function reference, per Requirement 11.8. **`vehicle_id` is excluded from the `authenticated` UPDATE grant**, alongside `id` and `workshop_id`: a service record can never be moved to a different vehicle; a mistaken record is fixed by cancelling it (`status = 'cancelled'`) and entering a new one, not by repointing it.

A generated column naturally returns null when either input is null (Requirements 11.3, 11.4) and cannot itself be written to, which also protects the derived date from ever drifting out of sync with the inputs.

### `service_costs`
`id uuid pk`, `workshop_id uuid not null`, `service_record_id uuid not null`, foreign key `(workshop_id, service_record_id) references service_records(workshop_id, id)`, unique `(service_record_id)` (Requirement 11.7 — one row per service record), `labour_cost numeric check (labour_cost >= 0)`, `total_cost numeric check (total_cost >= 0)`, `invoice_reference text`. No DELETE grant. **`service_record_id` is excluded from the `authenticated` UPDATE grant**, alongside `id` and `workshop_id`: a cost row can never be reattached to a different service record, for the same reason as `service_records.vehicle_id` above.

### `reminders`
`id uuid pk`, `workshop_id uuid not null`, `vehicle_id uuid not null`, `service_record_id uuid not null`, foreign keys to `vehicles` and `service_records` both composite on `workshop_id`, `trigger text check (trigger in ('date','mileage'))`, `lead_days integer not null check (lead_days in (30,14,7,0))`, `due_on date`, `status text check (status in ('queued','sent','delivered','failed','replied','booked','opted_out'))`, `channel text`, `sent_at timestamptz`, `booked_for timestamptz`, `outcome text not null default 'pending' check (outcome in ('returned','not_returned','pending'))`, `created_at timestamptz not null default now()`. Unique `(service_record_id, lead_days)` (Requirement 12.1). `booked_for` holds the appointment date and time and stays null until staff record a booking (Requirement 12.9). `GRANT SELECT` to `authenticated`; `GRANT UPDATE (status, outcome, sent_at, channel, booked_for)` to `authenticated` only — staff recording that they tapped "Send on WhatsApp" need to set `sent_at` and `channel` at the same time as `status`, and recording a booking needs `booked_for` alongside `status = 'booked'`. Every other column (`vehicle_id`, `service_record_id`, `trigger`, `lead_days`, `due_on`, plus `id`, `workshop_id`, `created_at`) is not updatable by `authenticated`. No `INSERT` grant to `authenticated` or `anon` (Requirement 12.4); inserts happen only as `service_role`, which needs no grant.

### `customer_replies`
`id uuid pk`, `workshop_id uuid not null`, `reminder_id uuid not null`, foreign key `(workshop_id, reminder_id) references reminders(workshop_id, id)`, `reply_text text`, `capture_method text check (capture_method in ('share','paste'))`, `ai_category text check (ai_category in ('book','reschedule','unhappy','stop','other'))`, `ai_confidence numeric check (ai_confidence >= 0 and ai_confidence <= 1)`, `ai_reason text`, `ai_extracted_mileage integer`, `needs_callback boolean not null default false`, `reviewed_by text`, `reviewed_at timestamptz`. No DELETE grant. **`reminder_id` is excluded from the `authenticated` UPDATE grant**, alongside `id` and `workshop_id`: a reply can never be reattached to a different reminder.

**`reviewed_by` is a self-attestation, like `consents.captured_by` and `odometer_readings.confirmed_by`, but it is optional** (a reply can be unreviewed, so the column stays nullable with no default). Both the INSERT and UPDATE policies' `with check` require `reviewed_by is null or reviewed_by = (select auth.uid())`, so a caller can clear the field, leave it as it is, or set it to their own id, but never attribute a review to someone else. There is no table-level check, which keeps `service_role` and any future server-side review path free to set it directly.

### `vehicle_passports`
`vehicle_id uuid`, `workshop_id uuid not null`, foreign key `(workshop_id, vehicle_id) references vehicles(workshop_id, id)`, primary key `(vehicle_id)`, `public_token text not null unique default encode(gen_random_bytes(16), 'hex')`, `active boolean not null default true`. `gen_random_bytes(16)` gives 128 bits of randomness (Requirement 13.1); the `unique` constraint, not a probabilistic argument, is what the system actually relies on to guarantee no collision is ever served.

### `audit_log`
`id uuid pk`, `workshop_id uuid`, `actor text not null`, `action text not null check (action in ('insert','update','delete'))`, `entity text not null`, `entity_id text not null`, `at timestamptz not null default now()`. Grants: `SELECT` to `authenticated` only (filtered by RLS to owner/manager, per the access matrix); no `INSERT`, `UPDATE` or `DELETE` grant to `authenticated`, `anon`, or `service_role` through the Data API — only the `SECURITY DEFINER` trigger function writes to it (Requirement 14.4).

**`entity_id` is `text`, not `uuid`.** `workshop_members`'s audited key is `user_id`, a `text` column (sign-in user ids are `text` per Requirement 3.2), and `create_workshop` writes a `workshop_members` row in the same transaction as the `workshops` row it creates. A `uuid`-typed `entity_id` would make that insert into `audit_log` fail with a type-cast error the first time anyone calls `create_workshop`, since `user_id`'s value cannot be cast to `uuid`. Every other audited table's key (`id`, or `workshops.id`, or `vehicle_passports.vehicle_id`) is a `uuid` that casts to `text` without loss, so widening the column to `text` loses nothing for them.

**Per-table key and workshop resolution.** Three of the eight audited tables do not have a plain `id` plus `workshop_id` pair, so the trigger function cannot assume one shape. `private.write_audit_log()` switches on `TG_TABLE_NAME`:

| Table | `entity_id` comes from | `workshop_id` comes from |
|---|---|---|
| `workshops` | `NEW.id` / `OLD.id` (its own primary key) | `NEW.id` / `OLD.id` (the row IS the workshop) |
| `workshop_members` | `NEW.user_id` / `OLD.user_id` (no single `id` column; the composite key is `(workshop_id, user_id)`, and `user_id` is the part that identifies the member within the workshop) | `NEW.workshop_id` / `OLD.workshop_id` |
| `vehicle_passports` | `NEW.vehicle_id` / `OLD.vehicle_id` (its primary key; there is no separate `id` column) | `NEW.workshop_id` / `OLD.workshop_id` |
| `customers`, `consents`, `vehicles`, `service_records`, `service_costs` | `NEW.id` / `OLD.id` | `NEW.workshop_id` / `OLD.workshop_id` |

For every case the function still reads only the two identifying columns named above (never a name, phone number, cost or other business value), which keeps Requirement 14.3 true by construction. A `DELETE` reads from `OLD`; an `INSERT` or `UPDATE` reads from `NEW`.

**Actor resolution, corrected in migration `0008` (Requirement 14.2).** The first version of `private.write_audit_log()` (migration `0007`, already deployed) set `actor` to `auth.uid()` or `'system'` when `auth.uid()` was null. On the deployed backend, a `service_role` write is SigV4-signed by a real AWS identity, and `auth.uid()` for that request returns that identity's full ARN (for example `arn:aws:sts::<account>:assumed-role/<role>/<session>`), never null — so the `'system'` branch never fired for a `service_role` write in practice, only for the one case with no signature at all. Migration `0008` fixes this without editing the deployed `0007` file (Requirement 1.4: an applied migration is never edited): it `create or replace function`s `private.write_audit_log()` so that `actor = 'system'` when `auth.uid()` is null **or starts with `arn:`**, and otherwise `actor = auth.uid()`, the sign-in user id, as before. This keeps `'system'` meaning exactly what Requirement 14.2 intends — "this write did not come from a signed-in app user" — regardless of whether the underlying request carried no signature or an AWS-identity signature. Audit rows written before `0008` deployed keep whatever ARN they already recorded; the audit log is append-only and is never rewritten retroactively.

## Immutable workshop_id

Requirement 2.5 ("no moving a row to another workshop") is enforced two ways, together, on every Business_Table:

1. **Column-level UPDATE grants.** Every `GRANT UPDATE` to `authenticated` names its columns explicitly and always excludes `id`, `workshop_id` and `created_at`: `grant update (full_name, phone_e164, ...) on public.customers to authenticated;`. Naming `workshop_id` in an UPDATE's column list then fails with `42501` before RLS is even evaluated, for every role the Data API serves.
2. **A `BEFORE UPDATE` trigger**, `private.block_workshop_id_change()`, attached to every Business_Table other than `workshops` itself: `if new.workshop_id is distinct from old.workshop_id then raise exception ...`. This is the backstop for the one caller the column grant cannot constrain — `service_role`, which bypasses both grants and RLS. The trigger runs for every role without exception, so `workshop_id` cannot change no matter which credential performs the write.

The `with check` clause in each table's UPDATE policy (shown below) still repeats the membership test too, which is what makes a cross-workshop *read-then-rewrite* attempt fail at the RLS layer before the trigger would even be reached for a normal `authenticated` caller; the trigger exists for the `service_role` case the grant and the policy cannot cover.

## RLS policy pattern (representative example)

```sql
-- customers: owner/manager/service_adviser full read+write; mechanic: no access
create policy "customers_select_members" on public.customers
  for select to authenticated
  using (workshop_id in (select private.my_workshop_ids())
         and (select private.my_role(workshop_id)) <> 'mechanic');

create policy "customers_insert_staff" on public.customers
  for insert to authenticated
  with check (workshop_id in (select private.my_workshop_ids())
              and (select private.my_role(workshop_id)) in ('owner','manager','service_adviser'));

create policy "customers_update_staff" on public.customers
  for update to authenticated
  using (workshop_id in (select private.my_workshop_ids())
         and (select private.my_role(workshop_id)) in ('owner','manager','service_adviser'))
  with check (workshop_id in (select private.my_workshop_ids())
              and (select private.my_role(workshop_id)) in ('owner','manager','service_adviser'));

grant select, insert on public.customers to authenticated;
grant update (full_name, phone_e164, whatsapp_e164, email, address, customer_type, preferred_channel, notes)
  on public.customers to authenticated;   -- id, workshop_id and created_at are never grantable
```

The `with check` on UPDATE repeats the same `workshop_id` membership test, and the column-level grant above never lets `workshop_id` appear in an UPDATE at all; together they are what makes Requirement 2.5 (no moving a row to another workshop) true for `authenticated`. The `BEFORE UPDATE` trigger (see "Immutable workshop_id" above) extends the same guarantee to `service_role`.

## Error handling

| Situation | What happens | Where it's defined |
|---|---|---|
| Missing grant | `42501 permission denied for table <t>` | Postgres, from the absent `GRANT` |
| RLS blocks a read | Empty result set, no error | Postgres RLS, no exception |
| RLS blocks a write | `409 WRITE_CONFLICT` (Data API), underlying `42501` in the database log | Data API wrapping the RLS `WITH CHECK`/`USING` failure |
| Check constraint violated (phone format, enum, negative mileage, interval ≤ 0, empty name) | `23514 check_violation`, Data API `400` | Named `check` constraints in each migration |
| Foreign key violation (cross-workshop reference, non-existent user, non-existent parent) | `23503 foreign_key_violation`, Data API `400` | Composite foreign keys, `workshop_members.user_id` referencing `auth."user"(id)` |
| Unique violation (duplicate `(service_record_id, lead_days)`, second `service_costs` row, second role for the same user+workshop) | `23505 unique_violation`, Data API `409` | Named unique constraints/indexes |
| Last-owner removal attempted | Raised `P0001` exception from `private.check_last_owner()` trigger, Data API `400` | Trigger, because the rule needs to see sibling rows |
| `create_workshop` called by `anon` | Function runs as the caller for authorization purposes before its `SECURITY DEFINER` body executes privileged writes: it first checks `auth.uid() is not null` and raises `P0001` if not | Function body, explicit check (this is the one case Requirement 8.2 needs the function itself to enforce, since there is no table-level policy for "being allowed to create the first row") |
| `get_vehicle_passport` called with an unknown or inactive token | Returns zero rows (`setof` table function, empty result), same as each other | Function body: a single `where public_token = p_token and active` with no distinguishing branch |

## Testing strategy

- **Schema/catalog facts** (table exists, column types, grants present/absent, RLS enabled, index exists, view is `security_invoker`, function is in `private`) are checked with fixed example tests that query `information_schema` / `pg_catalog`, run once per migration set. These map to the prework items marked `yes - example`.
- **Access control** is checked two ways:
  - A **generated property test** enumerates `{owner, manager, service_adviser, mechanic} × {12 Business_Tables} × {select, insert, update, delete}` and compares the live Data API result against the Role-to-table access matrix above, for both the caller's own workshop and Workshop_B. This is the single property that subsumes Requirements 5–8 and the cross-workshop clauses of Requirement 2 and 16.
  - A second property test targets the **named cross-workshop references** in Requirement 2.7 (vehicles→customers, consents→customers, odometer_readings→vehicles, service_records→vehicles, service_costs→service_records, reminders→vehicles, reminders→service_records, customer_replies→reminders, vehicle_passports→vehicles): generate a mismatched `workshop_id` pair and assert the write is always rejected.
- **Validation and arithmetic rules** (phone format, enum membership, plate format, non-negative mileage, non-negative warranty period, `ai_confidence` range, `lead_days` set membership, date/mileage arithmetic, whitespace-only workshop name, masking function) are each a property test against a reference-model predicate or formula, generating both accepted and rejected inputs per property.
- **"Latest wins" consent view** is a property test: generate a random sequence of consent rows for one `(customer, channel, purpose)` with random `captured_at` values, and assert the view returns exactly the row with the maximum timestamp.
- **Audit completeness and non-leakage** is a property test: perform a generated write (insert/update/delete) on each of the 8 audited tables with a randomly generated sensitive string (name, phone, cost) in the row, then assert exactly one new `audit_log` row exists with the correct `entity`/`action`/`entity_id`/`actor`, and that no generated sensitive string appears anywhere in `audit_log`'s text columns.
- **Passport output** is a property test over generated vehicle/customer/service data: the function's result never contains the excluded columns, and plate masking matches a reference masking function for plates of any length, including 3 characters or fewer.
- **Uniqueness invariants** (`workshop_members` one-role-per-user, `service_costs` one-per-record, `reminders` one-per-(record, lead_days) pair, last-owner protection) are each a small property test: insert/attempt a duplicate or disallowed change and assert rejection, including the boundary case (exactly one owner left).
- **Seed data and idempotency** are fixed example tests: run `seed.sql` twice and assert the row counts are identical both times, and that the specific counts and formats in Requirements 15.3–15.7 hold.
- **Service-role bypass** (Requirement 18.1) is a fixed example test using a `service_role`-signed client against the local stack.

Library and iteration count: **fast-check** (TypeScript), run via the project's test runner. Against the Local_Stack, every property runs at least 100 generated cases (`fc.assert(fc.property(...), { numRuns: 100 })`), per Requirement 16.11. Against the Preview_Environment, each property runs as a **short smoke check** only — `{ numRuns: 5 }` — to stay inside the Basic plan's free compute allowance and avoid leaving a large volume of test data behind; the smoke check reuses the same property and reference model as the full run, just with fewer generated cases, so it is not a separate test to maintain. Example tests (schema/catalog facts, fixed scenarios) run unchanged against both environments, since they are cheap single checks rather than iterated ones. Tests run as Node scripts using `@aws-amplifygen3/backend-client-js`, one client per test user per the skill's "Testing policies" pattern, never `local db query` for anything that must reflect RLS. Every test user and every row a test creates is deleted by its key at the end of the run, pass or fail, per Requirement 16.9, on both environments.

### Deployment scope

Every `aws amplifygen3 deploy` command in this spec's delivery targets the Preview_Environment (the default environment; no `-e production` flag is ever used). No task, script or command in this spec deploys to `production`, and `seed.sql` is run only against the Local_Stack and the Preview_Environment (Requirement 17.7). A production deploy is out of scope for Spec 1 entirely and would need the user's explicit go-ahead in a later spec.

### Service role usage

`service_role` is used in exactly two places in this spec's delivery, both administrative rather than part of the app's normal data path: inserting the one `reminders` row needed to exercise Properties 18 and the role-matrix cells where `reminders` INSERT is checked as denied to every other role (Requirement 12.5, 18.1), and as the mechanism the Isolation_Test_Suite's cleanup step uses to delete leftover test rows from tables that grant no DELETE to `authenticated` (`consents`, `odometer_readings`, `vehicles`, `service_records`, `service_costs`, `reminders`, `customer_replies`), since those tables are delete-free for every application role by design. No application code, migration, or seed script relies on `service_role` for anything else; `consents` in particular stays non-deletable and non-updatable by `authenticated` and `anon` exactly as Requirement 9.2 specifies — the `service_role` cleanup path exists only so the test suite can remove what it created, per Requirement 16.9, not as a feature of the data model.

## Correctness Properties

Each property is a universal statement, generated with fast-check at ≥100 iterations, mapped one-to-one to a design decision above.

### Property 1: Role-table access matrix

For all roles `r ∈ {owner, manager, service_adviser, mechanic}`, all Business_Tables `t`, all operations `o ∈ {select, insert, update, delete}`, and all workshops `w`, the Data API's allow/deny result for `(r, t, o, w)` equals the Role-to-table access matrix's entry for `(r, t, o)` when the caller is a member of `w`, and is always deny when the caller is not a member of `w`.

**Validates: Requirements 2.2, 2.3, 2.4, 5.2, 5.3, 5.4, 5.5, 5.6, 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 7.1, 7.2, 7.3, 7.4, 7.5, 8.7, 16.2, 16.3**

### Property 2: No workshop_id reassignment

For all Business_Tables `t`, all existing rows `row ∈ t`, and all workshop ids `w' ≠ row.workshop_id`, an update of `row` that sets `workshop_id = w'` is rejected — including when the caller is a member of both `row.workshop_id` and `w'` (membership in the destination workshop does not make the reassignment any more allowed), and including when the update is attempted as `service_role`.

**Validates: Requirements 2.5**

### Property 3: Cross-workshop reference rejection

For all nine named parent/child relationships in Requirement 2.7, all parent rows `p`, and all workshop ids `w' ≠ p.workshop_id`, inserting a child row with `workshop_id = w'` and a foreign key to `p` is rejected.

**Validates: Requirements 2.6, 2.7, 16.5**

### Property 4: E.164 phone validation

For all strings `s`, a `phone_e164` or `whatsapp_e164` value of `s` is accepted if and only if `s` matches `^\+[1-9]\d{7,14}$`.

**Validates: Requirements 3.3**

### Property 5: Enum membership validation

For each column `c` with a fixed value set `V` (`workshop_members.role`, `consents.purpose`, `consents.status`, `vehicles.vehicle_use`, `vehicles.km_per_day_source`, `odometer_readings.source`, `service_records.status`, `reminders.trigger`, `reminders.status`, `reminders.outcome`, `customer_replies.capture_method`, `customer_replies.ai_category`), for all strings `s`, a write setting `c = s` is accepted if and only if `s ∈ V`.

**Validates: Requirements 3.4**

### Property 6: Plate format validation

For all strings `s`, `vehicles.plate_normalised` accepts `s` if and only if `s` matches `^[A-Z0-9]*$`.

**Validates: Requirements 3.5**

### Property 7: Non-negative numeric validation

For each mileage/km column `c` (`vehicles.current_mileage`, `odometer_readings.reading_km`, `service_records.last_service_mileage`), for all integers `n`, a write setting `c = n` is accepted if and only if `n ≥ 0`.

**Validates: Requirements 3.6**

### Property 8: Whitespace-only workshop name rejection

For all strings `s` that are empty or contain only whitespace, `create_workshop(name := s, ...)` is rejected and creates zero rows; for all other strings, it succeeds and creates exactly two rows.

**Validates: Requirements 8.3**

### Property 9: One role per user per workshop

For all users `u`, workshops `w`, and role pairs `(r1, r2)` with `r1 ≠ r2`, if `u` already holds `r1` in `w`, inserting a second `workshop_members` row for `(w, u, r2)` is rejected.

**Validates: Requirements 8.6**

### Property 10: Last-owner protection

For all workshops `w` with exactly one member whose role is `owner`, any update or delete that would remove that member's `owner` role is rejected.

**Validates: Requirements 8.8**

### Property 11: workshop_members update scope

For all `workshop_members` rows and all attempted updates, a change to `role` alone is accepted (subject to Properties 9 and 10); a change to `workshop_id` or `user_id` is always rejected.

**Validates: Requirements 8.9**

### Property 12: Reminders update scope

For all `reminders` rows and all attempted updates by `authenticated`, a change to any of `status`, `outcome`, `sent_at`, `channel`, `booked_for` — alone or together — is accepted (subject to the role-table access matrix in Property 1); a change to any other column (`vehicle_id`, `service_record_id`, `trigger`, `lead_days`, `due_on`, `workshop_id`, `created_at`) is always rejected.

**Validates: Requirements 12.9**

### Property 13: Consent captured_by equality

For all signed-in users `u` and all strings `id ≠ u`, an `authenticated` insert of a `consents` row with `captured_by = id` is rejected by the INSERT policy; an `authenticated` insert with `captured_by = u`, or with no `captured_by` supplied (so the column default applies), is accepted. A `service_role` insert with any `captured_by` value is accepted, since the policy that checks this does not apply to `service_role`.

**Validates: Requirements 9.6**

### Property 14: Latest-wins consent view

For all customers, channels and purposes, and all generated sequences of `consents` rows for that triple with random `captured_at` values (including duplicate `captured_at` values across rows), `current_consents` returns exactly one row for that triple, equal to the row with the maximum `captured_at` (ties on `captured_at` broken by the greatest `seq`, which — since `seq` is an always-increasing identity column — is always the most recently inserted row).

**Validates: Requirements 9.3, 9.4, 9.5**

### Property 15: Due-date arithmetic

For all dates `d` and positive integers `n`, `next_due_date` for a row with `last_service_date = d` and `service_interval_days = n` equals `d + n` days; if either input is null, `next_due_date` is null.

**Validates: Requirements 11.1, 11.3**

### Property 16: Due-mileage arithmetic

For all integers `m ≥ 0` and positive integers `n`, `next_due_mileage` for a row with `last_service_mileage = m` and `mileage_interval = n` equals `m + n`; if either input is null, `next_due_mileage` is null.

**Validates: Requirements 11.2, 11.4**

### Property 17: Positive interval validation

For all integers `n`, a write setting `service_interval_days = n` or `mileage_interval = n` is accepted if and only if `n > 0`.

**Validates: Requirements 11.5**

### Property 18: Non-negative warranty period validation

For all integers `n`, a write setting `service_records.warranty_period_days = n` is accepted if and only if `n ≥ 0`.

**Validates: Requirements 11.11**

### Property 19: One service_costs row per service record

For all service records `sr`, after one `service_costs` row exists for `sr`, inserting a second is rejected.

**Validates: Requirements 11.7**

### Property 20: One reminder per (service_record, lead_days)

For all service records `sr` and lead-day values `l`, after one `reminders` row exists for `(sr, l)`, inserting a second is rejected.

**Validates: Requirements 12.1**

### Property 21: Lead-days set membership

For all integers `n`, inserting a `reminders` row with `lead_days = n` is accepted if and only if `n ∈ {30, 14, 7, 0}`.

**Validates: Requirements 12.2**

### Property 22: AI confidence range validation

For all numbers `x`, inserting a `customer_replies` row with `ai_confidence = x` is accepted if and only if `0 ≤ x ≤ 1`.

**Validates: Requirements 12.6**

### Property 23: Passport token uniqueness

For all generated tokens `t` already present in `vehicle_passports`, inserting a second row with `public_token = t` is rejected.

**Validates: Requirements 13.1**

### Property 24: Plate masking

For all plate strings `s`, `get_vehicle_passport`'s masked output equals the reference function "replace every character of `s` except the last three with `*`, keep the last three (or fewer, if `s` has three or fewer characters) unchanged."

**Validates: Requirements 13.3**

### Property 25: Passport field exclusion

For all generated vehicles with associated customer, service and cost data, the result of `get_vehicle_passport` never contains a customer name, phone number, email, address, VIN, cost, technician or notes value from that data.

**Validates: Requirements 13.4, 16.6**

### Property 26: Passport unknown/inactive token equivalence

For all strings `t` not present as a `public_token`, and for all tokens `t'` whose passport has `active = false`, `get_vehicle_passport(t)` and `get_vehicle_passport(t')` both return zero rows.

**Validates: Requirements 13.5, 13.7**

### Property 27: Audit completeness and non-leakage

For all writes (insert, update, delete) on each of the eight audited tables, performed with a randomly generated sensitive string embedded in a text column of the row, exactly one new `audit_log` row is created with the correct `workshop_id`, `action`, `entity` and `entity_id` (compared as `text`, since `entity_id` is a `text` column that holds either a `uuid` or a `user_id`); its `actor` equals the caller's sign-in user id for an `authenticated` write, and `system` for a write with no signed-in user or signed by an AWS identity (`auth.uid()` null or starting with `arn:`); and no text column of `audit_log` contains the generated sensitive string.

**Validates: Requirements 14.1, 14.2, 14.3**

### Property 28: Anonymous caller isolation

For all Business_Tables `t` and all operations `o`, an Anonymous_Caller's attempt at `(t, o)` returns zero rows (for select) or is rejected (for insert/update/delete).

**Validates: Requirements 4.2, 16.4**

## Server-side access finding (Requirement 18)

Finding, based on AWS's official documentation (read directly, since the installed skill's reference set does not include this page):

- **Yes.** An AWS Lambda function outside the Amplify-managed stack can write to the backend with full access (`service_role`), bypassing RLS. Source: [Connect an AWS Lambda function](https://docs.aws.amazon.com/amplify/latest/userguide/backend-lambda.html) and [Run a function on a schedule](https://docs.aws.amazon.com/amplify/latest/userguide/backend-lambda-schedule.html), AWS Amplify User Guide.
- **IAM action and resource:** the function's execution role needs `amplifygen3:Connect` on the specific backend branch ARN (`arn:aws:amplifygen3:<region>:<account-id>:app/<app>/environment/<env>/branch/<branch>`), obtained from `aws amplifygen3 backend info --env <env> --output json`.
- **Client option:** the function creates its client with `createClient(backendUrl, { awsCredentialsProvider: fromNodeProviderChain() })` — no publishable key. The SDK signs each request with the execution role's AWS credentials (SigV4), and the request runs as `service_role`.
- **Not verified by running it in this spec** (Requirement 18.4):
  1. That `amplifygen3:Connect` on `preview`'s `source-upload` branch (rather than a named git branch) behaves the same way, since `backend info` and the branch ARN format are documented against named environments/branches in the examples.
  2. The exact error shape (`FORBIDDEN` 403) if the role lacks the permission, beyond what the docs state.
  3. Whether the deployed app's own default session policy (`scoped` mode, which already grants the app's own server code `amplifygen3:Connect`) is relevant to an external Lambda, which is a separate principal with its own execution role, not the app's deployment role.
  4. Any SAM-specific behavior beyond the `ScheduleV2` example shown on the AWS page, since this spec does not create a SAM template.
- This confirms the Spec 3 architecture (Lambda + EventBridge Scheduler writing `reminders` as `service_role`) is sound in principle. The Lambda, its IAM role, and the SAM template are explicitly out of scope for this spec (Requirement 18.5) and are not built here.

# Implementation Plan

## Overview

This plan builds the data foundation in seven migrations, applied and tested on the local Docker stack first (Checkpoints A–F), then deployed once to the Amplify `preview` environment (Checkpoint G). Parent tasks are the coding and migration work; lettered/decimal subtasks marked `[ ]*` are the property and example tests for that migration, each mapped to a design Property or to specific requirement clauses. **The `[ ]*` marker flags a test task for property-based-testing tooling; it does not make the task optional.** Every `[ ]*` task is required and must be completed, and its checkpoint is not green until it passes. No task deploys to `production`, creates a Lambda, or adds any AWS service beyond the Amplify backend itself.

## Tasks

## Checkpoint A — Local scaffold and first migration

- [x] 1. Scaffold the backend-capable project
  - Confirm Docker (or Finch) is running.
  - Run `aws amplifygen3 local init --type fullstack` at the project root so `amplify.jsonc` keeps publishing `public/` and gains a `backend` block; confirm `.secrets/` and `amplify.local.json` land in `.gitignore`.
  - Add a minimal `package.json` for the test tooling: `typescript`, `tsx` (or `ts-node`), `fast-check`, `@aws-amplifygen3/backend-client-js`, `@aws-amplifygen3/auth-js`, `@aws-sdk/credential-providers`, and a `test` script.
  - Run `aws amplifygen3 local run` and confirm the stack starts.
  - _Requirements: 17.3_

- [x] 2. Migration 0001 — workshops, members, helper functions, create_workshop
  - `aws amplifygen3 local migration create --description "workshops and members"`.
  - Write `workshops` and `workshop_members` (composite primary key `(workshop_id, user_id)`, `role` check constraint), their RLS, column-level grants and policies, per the design's Data Models and RLS pattern.
  - Write `private.my_workshop_ids()` and `private.my_role(workshop_id)` (`SECURITY DEFINER`, `STABLE`, `SET search_path = ''`, `EXECUTE` to `authenticated` only).
  - Write `private.check_last_owner()` trigger function and its `BEFORE UPDATE OR DELETE` trigger on `workshop_members`.
  - Write `private.block_workshop_id_change()` trigger function and attach its `BEFORE UPDATE` trigger to `workshop_members` (and to every later Business_Table as each is created).
  - Write `public.create_workshop(name text, city text)` (`SECURITY DEFINER`): rejects an anonymous caller, rejects an empty/whitespace name, creates one `workshops` row (`default_km_per_day = 30`) and one `owner` `workshop_members` row in one transaction.
  - `aws amplifygen3 local migration apply`.
  - _Requirements: 1.1, 1.2, 1.5, 2.1, 2.5, 3.1, 3.2, 3.7, 4.1, 4.2, 4.3, 4.5, 4.6, 4.7, 5.1, 5.6, 5.7, 8.1, 8.2, 8.3, 8.4, 8.5, 8.6, 8.7, 8.8, 8.9_

- [ ]* 2.1 Write example tests for migration 0001
  - Catalog checks: both tables exist with RLS on; `private.my_workshop_ids`/`private.my_role`/`check_last_owner`/`block_workshop_id_change` are in `private`; grants match the access matrix for `workshops`/`workshop_members`, with UPDATE scoped to columns only.
  - Fixed scenarios: `create_workshop` creates both rows atomically; anonymous call rejected; owner/manager can insert a membership for an existing user id; membership with a non-existent user id rejected.
  - _Requirements: 1.3, 1.6, 4.4, 4.8, 8.1, 8.2, 8.4, 8.5_

- [ ]* 2.2 Write property test for Property 8 (whitespace-only workshop name rejection)
  - Generate empty/whitespace-only and non-whitespace strings; assert rejection with zero rows created vs. acceptance with exactly two rows created.
  - _Requirements: 8.3_

- [ ]* 2.3 Write property test for Property 9 (one role per user per workshop)
  - Generate `(user, workshop, role1, role2)` with `role1 ≠ role2`; assert the second insert is rejected.
  - _Requirements: 8.6_

- [ ]* 2.4 Write property test for Property 10 (last-owner protection)
  - Generate a workshop with exactly one owner; assert any update/delete removing that owner's role is rejected.
  - _Requirements: 8.8_

- [ ]* 2.5 Write property test for Property 11 (workshop_members update scope)
  - Generate attempted updates to `role`, `workshop_id`, `user_id`; assert only `role`-only updates can succeed.
  - _Requirements: 8.9_

- [ ]* 2.6 Write property test for Property 2 (no workshop_id reassignment) on workshop_members
  - Generate an existing `workshop_members` row and an attempted `workshop_id` update to a different workshop, including when the caller belongs to both the source and destination workshop, and including a `service_role` attempt; assert rejection in every case.
  - _Requirements: 2.5_

**Checkpoint A**: Run all tasks above, apply migration 0001 locally, run its tests, confirm green before continuing.

## Checkpoint B — Customers, consents, vehicles, odometer readings

- [x] 3. Migration 0002 — customers, consents, current_consents view
  - `local migration create --description "customers and consents"`.
  - Write `customers` (phone/whatsapp E.164 check constraints, column-level UPDATE grant excluding `id`/`workshop_id`/`created_at`, no DELETE grant) with index `(workshop_id, phone_e164)` and unique `(id, workshop_id)`.
  - Write `consents` (`id`, `seq bigint generated always as identity`, composite FK to `customers`, `captured_by text not null default auth.uid()` with **no** table-level check on it, no UPDATE/DELETE grant to any role, INSERT column grant that excludes `captured_at`).
  - Write the `consents_insert_staff` RLS policy whose `with check` includes `captured_by = (select auth.uid())`, so the equality rule lives in the policy, not a table constraint (this is what lets `seed.sql` and `service_role` insert consent rows with no signed-in user).
  - Write `current_consents` view (`security_invoker = true`, `distinct on (customer_id, channel, purpose) ... order by captured_at desc, seq desc`).
  - Attach the `block_workshop_id_change` trigger from migration 0001 to both tables.
  - RLS, grants and policies for both tables and the view per the access matrix (owner/manager/service_adviser: R+I on consents, R+I+U on customers; mechanic: none).
  - `local migration apply`.
  - _Requirements: 1.2, 2.1, 2.5, 2.6, 2.7, 3.3, 3.7, 4.1, 4.2, 4.3, 4.5, 4.6, 5.3, 5.4, 6.1, 6.2, 6.3, 7.3, 7.6, 9.1, 9.2, 9.6, 9.7, 10.1, 10.3_

- [ ]* 3.1 Write example tests for migration 0002
  - Catalog checks: grants on `customers`/`consents` (no DELETE on either, no UPDATE on `consents`, `captured_at` absent from the INSERT grant); indexes exist; view is `security_invoker`.
  - Fixed scenarios: two customers in the same workshop may share a phone number; inserting/reading a consent twice leaves two rows, never mutates the first.
  - _Requirements: 9.1, 9.2, 9.7, 10.1, 10.3_

- [ ]* 3.2 Write property test for Property 4 (E.164 phone validation)
  - Generate strings; assert acceptance iff they match `^\+[1-9]\d{7,14}$`, for both `phone_e164` and `whatsapp_e164`.
  - _Requirements: 3.3_

- [ ]* 3.3 Write property test for Property 13 (consent captured_by equality)
  - Generate `captured_by` values equal to and different from the caller's id for an `authenticated` insert; assert the RLS policy accepts only the equal case or an omitted value, and that a `service_role` insert with any `captured_by` value is accepted.
  - _Requirements: 9.6_

- [ ]* 3.4 Write property test for Property 14 (latest-wins consent view)
  - Generate random sequences of consent rows per `(customer, channel, purpose)` with random, possibly-duplicate `captured_at`; assert the view returns exactly the row with the max `captured_at`, ties broken by the greatest `seq`.
  - _Requirements: 9.3, 9.4, 9.5_

- [ ]* 3.5 Write property test for Property 2 (no workshop_id reassignment) on customers and consents
  - Same shape as 2.6, applied to `customers` and `consents`.
  - _Requirements: 2.5_

- [x] 4. Migration 0003 — vehicles, odometer_readings
  - `local migration create --description "vehicles and odometer readings"`.
  - Write `vehicles` (composite FK to `customers`, plate format check, non-negative mileage check, `km_per_day_source` default `'default'`, column-level UPDATE grant excluding `id`/`workshop_id`/`created_at`, no DELETE grant) with indexes `(workshop_id, plate_normalised)`, `(workshop_id, vin)`, unique `(id, workshop_id)`.
  - Write `odometer_readings` (composite FK to `vehicles`, non-negative `reading_km` check, no UPDATE/DELETE grant).
  - Attach the `block_workshop_id_change` trigger to both tables.
  - RLS, grants and policies per the access matrix (owner/manager/service_adviser: R+I+U on vehicles, R+I on odometer_readings; mechanic: R on vehicles, R+I on odometer_readings).
  - `local migration apply`.
  - _Requirements: 1.2, 2.1, 2.5, 2.6, 2.7, 3.5, 3.6, 3.7, 4.1, 4.2, 4.3, 4.5, 5.3, 5.4, 6.1, 6.2, 6.3, 7.1, 7.2, 7.6, 10.2, 10.3, 10.4, 10.5, 10.6_

- [ ]* 4.1 Write example tests for migration 0003
  - Catalog checks: no UPDATE/DELETE grant on `odometer_readings`; no DELETE grant on `vehicles`, UPDATE grant column-scoped; indexes exist.
  - Fixed scenarios: two vehicles in the same workshop may share a plate or VIN; a vehicle inserted without `km_per_day_source` stores `'default'`.
  - _Requirements: 10.2, 10.3, 10.4, 10.5, 10.6_

- [ ]* 4.2 Write property test for Property 6 (plate format validation)
  - Generate strings; assert acceptance iff they match `^[A-Z0-9]*$`.
  - _Requirements: 3.5_

- [ ]* 4.3 Write property test for Property 7 (non-negative numeric validation)
  - Generate integers for `vehicles.current_mileage`, `odometer_readings.reading_km`; assert acceptance iff `n >= 0`.
  - _Requirements: 3.6_

- [ ]* 4.4 Write property test for Property 2 (no workshop_id reassignment) on vehicles
  - Same shape as 2.6, applied to `vehicles`.
  - _Requirements: 2.5_

**Checkpoint B**: Run all tasks above, apply migrations 0002–0003 locally, run their tests, confirm green before continuing.

## Checkpoint C — Service records, costs, reminders, replies

- [x] 5. Migration 0004 — service_records, service_costs
  - `local migration create --description "service records and costs"`.
  - Write `service_records` with composite FK to `vehicles`, positive-interval checks, generated columns `next_due_date`/`next_due_mileage`, `photos jsonb not null default '[]'` (unused elsewhere), `warranty_period_days integer check (warranty_period_days >= 0)`, column-level UPDATE grant excluding `id`/`workshop_id`/`created_at`, no DELETE grant.
  - Write `service_costs` with composite FK to `service_records`, unique `(service_record_id)`, non-negative cost checks, column-level UPDATE grant excluding `id`/`workshop_id`/`created_at`, no DELETE grant.
  - Attach the `block_workshop_id_change` trigger to both tables.
  - RLS, grants and policies per the access matrix (owner/manager/service_adviser: R+I+U on both; mechanic: R on service_records only, no access to service_costs).
  - `local migration apply`.
  - _Requirements: 1.2, 2.1, 2.5, 2.6, 2.7, 3.6, 3.7, 4.1, 4.2, 4.3, 4.5, 5.3, 5.4, 6.1, 6.2, 6.3, 7.1, 7.3, 7.6, 11.1, 11.2, 11.3, 11.4, 11.5, 11.6, 11.7, 11.8, 11.9, 11.10, 11.11_

- [ ]* 5.1 Write example tests for migration 0004
  - Catalog checks: `labour_cost`/`total_cost`/`invoice_reference` exist only on `service_costs`; `photos` defaults to `'[]'` and is absent from any policy/function/view; `warranty_period_days` exists on `service_records`; no DELETE grant on either table.
  - _Requirements: 11.6, 11.8, 11.9, 11.10_

- [ ]* 5.2 Write property test for Property 15 (due-date arithmetic)
  - Generate dates and positive interval days, plus null cases; assert `next_due_date` equals `date + interval` or null.
  - _Requirements: 11.1, 11.3_

- [ ]* 5.3 Write property test for Property 16 (due-mileage arithmetic)
  - Generate non-negative mileages and positive intervals, plus null cases; assert `next_due_mileage` equals `mileage + interval` or null.
  - _Requirements: 11.2, 11.4_

- [ ]* 5.4 Write property test for Property 17 (positive interval validation)
  - Generate integers for `service_interval_days`/`mileage_interval`; assert acceptance iff `n > 0`.
  - _Requirements: 11.5_

- [ ]* 5.5 Write property test for Property 18 (non-negative warranty period validation)
  - Generate integers for `warranty_period_days`; assert acceptance iff `n >= 0`.
  - _Requirements: 11.11_

- [ ]* 5.6 Write property test for Property 19 (one service_costs row per service record)
  - Generate a service record with one `service_costs` row; assert a second insert for the same record is rejected.
  - _Requirements: 11.7_

- [ ]* 5.7 Write property test for Property 2 (no workshop_id reassignment) on service_records and service_costs
  - Same shape as 2.6, applied to `service_records` and `service_costs`.
  - _Requirements: 2.5_

- [x] 6. Migration 0005 — reminders, customer_replies
  - `local migration create --description "reminders and replies"`.
  - Write `reminders` with composite FKs to `vehicles` and `service_records`, `lead_days` set check, unique `(service_record_id, lead_days)`, `outcome` default `'pending'`, `booked_for timestamptz` (appointment date and time, null until booked), `created_at timestamptz not null default now()`, **no INSERT grant to `authenticated` or `anon`** (SELECT plus column-scoped `UPDATE (status, outcome, sent_at, channel, booked_for)` only).
  - Write `customer_replies` with composite FK to `reminders`, `ai_category` enum check (`'book','reschedule','unhappy','stop','other'`), `ai_confidence` range check, `needs_callback` default `false`, column-level UPDATE grant excluding `id`/`workshop_id`/`created_at`, no DELETE grant.
  - Attach the `block_workshop_id_change` trigger to both tables (it runs for every role, including `service_role`, so it also guards the one legitimate `service_role` insert path — the trigger is `BEFORE UPDATE`, not `BEFORE INSERT`, so it does not interfere with that insert).
  - RLS, grants and policies per the access matrix (owner/manager/service_adviser: R+U on reminders, R+I+U on customer_replies; mechanic: none on either).
  - `local migration apply`.
  - _Requirements: 1.2, 2.1, 2.5, 2.6, 2.7, 3.4, 3.7, 4.1, 4.2, 4.3, 4.5, 5.5, 6.1, 6.3, 7.3, 7.6, 12.1, 12.2, 12.3, 12.4, 12.5, 12.6, 12.7, 12.8, 12.9_

- [ ]* 6.1 Write example tests for migration 0005
  - Catalog checks: no INSERT grant on `reminders` to `authenticated`/`anon`; UPDATE grant on `reminders` scoped to `status, outcome, sent_at, channel, booked_for`; `booked_for` is null on insert and only set via update; no DELETE grant on `reminders`/`customer_replies`.
  - Fixed scenarios: a `reminders` row inserted without `outcome` stores `'pending'`; a `service_role`-signed client can insert into `reminders`; a `customer_replies` row inserted without `needs_callback` stores `false`.
  - _Requirements: 12.3, 12.4, 12.5, 12.7, 18.1_

- [ ]* 6.2 Write property test for Property 20 (one reminder per service_record + lead_days)
  - Generate a `(service_record, lead_days)` pair with one existing reminder; assert a second insert is rejected.
  - _Requirements: 12.1_

- [ ]* 6.3 Write property test for Property 21 (lead-days set membership)
  - Generate integers; assert acceptance iff the value is in `{30, 14, 7, 0}`.
  - _Requirements: 12.2_

- [ ]* 6.4 Write property test for Property 22 (AI confidence range validation)
  - Generate numbers; assert acceptance iff `0 <= x <= 1`.
  - _Requirements: 12.6_

- [ ]* 6.5 Write property test for Property 5 (enum membership validation)
  - For each enum-constrained column across all migrations so far (`workshop_members.role`, `consents.purpose`, `consents.status`, `vehicles.vehicle_use`, `vehicles.km_per_day_source`, `odometer_readings.source`, `service_records.status`, `reminders.trigger`, `reminders.status`, `reminders.outcome`, `customer_replies.capture_method`, `customer_replies.ai_category`), generate strings and assert acceptance iff the value is in that column's fixed set.
  - _Requirements: 3.4_

- [ ]* 6.6 Write property test for Property 12 (reminders update scope)
  - Generate attempted updates to `status`, `outcome`, `sent_at`, `channel`, `booked_for` (alone and combined) and to `vehicle_id`, `service_record_id`, `trigger`, `lead_days`, `due_on`, `workshop_id`, `created_at`; assert only the first group can succeed.
  - _Requirements: 12.1, 12.9_

- [ ]* 6.7 Write property test for Property 2 (no workshop_id reassignment) on reminders and customer_replies
  - Same shape as 2.6, applied to `reminders` and `customer_replies`, including a `service_role` attempt on `reminders`.
  - _Requirements: 2.5_

**Checkpoint C**: Run all tasks above, apply migrations 0004–0005 locally, run their tests, confirm green before continuing.

## Checkpoint D — Vehicle passport, audit log

- [x] 7. Migration 0006 — vehicle_passports, get_vehicle_passport
  - `local migration create --description "vehicle passports"`.
  - Write `vehicle_passports` with composite FK to `vehicles`, `public_token` from `gen_random_bytes(16)` encoded and made `unique`, `active` default `true`, column-level UPDATE grant excluding `vehicle_id`/`workshop_id`.
  - Write `public.get_vehicle_passport(p_token text)` (`SECURITY DEFINER`, `STABLE`, `SET search_path = ''`): returns workshop name, make/model/year, masked plate, and `completed` service records' date/type only, for an active token; returns zero rows for an unknown or inactive token, with no distinguishing branch.
  - Attach the `block_workshop_id_change` trigger to `vehicle_passports`.
  - Grant `EXECUTE` on `get_vehicle_passport` to `anon` only; grant table access per the access matrix (owner/manager/service_adviser: R+I+U on `vehicle_passports`; mechanic: none).
  - `local migration apply`.
  - _Requirements: 1.2, 1.5, 2.1, 2.5, 2.6, 2.7, 3.7, 4.1, 4.2, 4.3, 4.5, 4.7, 5.5, 6.1, 6.2, 7.3, 13.1, 13.2, 13.3, 13.4, 13.5, 13.6, 13.7_

- [ ]* 7.1 Write example tests for migration 0006
  - Catalog checks: `anon` has `EXECUTE` on `get_vehicle_passport` and no other function.
  - Fixed scenario: an active passport returns the exact expected field set and values for a seeded vehicle and its completed service records.
  - _Requirements: 13.2, 13.6_

- [ ]* 7.2 Write property test for Property 23 (passport token uniqueness)
  - Generate a token already present; assert a second insert with the same token is rejected.
  - _Requirements: 13.1_

- [ ]* 7.3 Write property test for Property 24 (plate masking)
  - Generate plate strings of varying length (including ≤3 characters); assert the function's masked output matches the reference masking rule.
  - _Requirements: 13.3_

- [ ]* 7.4 Write property test for Property 25 (passport field exclusion)
  - Generate vehicles with associated customer/service/cost data containing names, phone numbers, VINs, costs, technician names and notes; assert none of those values ever appear in the passport result.
  - _Requirements: 13.4_

- [ ]* 7.5 Write property test for Property 26 (unknown/inactive token equivalence)
  - Generate random unknown tokens and known-but-inactive tokens; assert both return zero rows with no distinguishing error.
  - _Requirements: 13.5, 13.7_

- [ ]* 7.6 Write property test for Property 2 (no workshop_id reassignment) on vehicle_passports
  - Same shape as 2.6, applied to `vehicle_passports`.
  - _Requirements: 2.5_

- [x] 8. Migration 0007 — audit_log and triggers
  - `local migration create --description "audit log"`.
  - Write `audit_log` with `entity_id text not null` (not `uuid`: `workshop_members`'s audited key is `user_id`, a `text` column, so a `uuid`-typed `entity_id` would fail the first time `create_workshop` writes a `workshop_members` row); no INSERT/UPDATE/DELETE grant to any Data API role.
  - Write `private.write_audit_log()` trigger function (`SECURITY DEFINER`): switches on `TG_TABLE_NAME` to resolve `entity_id` and `workshop_id` per the design's per-table resolution table — `workshops` uses `NEW.id`/`OLD.id` for both; `workshop_members` uses `NEW.user_id`/`OLD.user_id` for `entity_id` and `NEW.workshop_id`/`OLD.workshop_id` for `workshop_id`; `vehicle_passports` uses `NEW.vehicle_id`/`OLD.vehicle_id` for `entity_id` and `NEW.workshop_id`/`OLD.workshop_id` for `workshop_id`; every other table uses `NEW.id`/`OLD.id` and `NEW.workshop_id`/`OLD.workshop_id`. Writes `actor` as `auth.uid()` or `'system'` when null. Reads no other column.
  - Attach `AFTER INSERT OR UPDATE OR DELETE` triggers to `workshops`, `workshop_members`, `customers`, `consents`, `vehicles`, `service_records`, `service_costs`, `vehicle_passports`.
  - Grant `SELECT` on `audit_log` to `authenticated`; RLS restricts reads to owner/manager of the row's workshop.
  - `local migration apply`, then `local migration list` to confirm nothing pending.
  - _Requirements: 1.2, 1.6, 2.1, 4.1, 4.2, 4.3, 4.5, 5.2, 6.4, 7.3, 14.1, 14.2, 14.3, 14.4_

- [ ]* 8.1 Write example tests for migration 0007
  - Catalog checks: `entity_id` is `text`; no INSERT/UPDATE/DELETE grant on `audit_log` for `authenticated`/`anon`/`service_role` through the Data API.
  - Fixed scenario: calling `create_workshop` writes a `workshops` audit row and a `workshop_members` audit row with no type error, confirming the `text` `entity_id` fix.
  - _Requirements: 14.4_

- [ ]* 8.2 Write property test for Property 27 (audit completeness and non-leakage)
  - For each of the 8 audited tables, generate an insert/update/delete containing a random sensitive string in a text column; assert exactly one new `audit_log` row with correct `workshop_id`/`action`/`entity`/`entity_id` (compared as `text`)/`actor`, and assert the generated string never appears in any `audit_log` text column.
  - _Requirements: 14.1, 14.2, 14.3_

**Checkpoint D**: Run all tasks above, apply migrations 0006–0007 locally, run their tests, confirm green before continuing. All 7 migrations are now applied; regenerate types (`local gen-types --output-file <path>`) per Requirement 17.10.

## Checkpoint E — Cross-cutting correctness properties

- [x] 9. Implement Property 1 (role-table access matrix) and Property 28 (anonymous caller isolation)
  - Build the reference-model lookup table encoding the design's Role-to-table access matrix.
  - **Create this task's own test fixtures, independent of task 11's seed data**: two `ZZ-TEST`-prefixed workshops (`ZZ-TEST Workshop A`, `ZZ-TEST Workshop B`) and sign-in users named/emailed with a `zz-test-` prefix (e.g. `zz-test-owner-<run-id>@example.com`), created directly by this test via `create_workshop` and `backend user create`/`local backend user create` — one user for each of `{owner, manager, service_adviser, mechanic}` in `ZZ-TEST Workshop A` plus an owner of `ZZ-TEST Workshop B`. Do not depend on task 11 having run first or on any seed-data row existing.
  - Write one property test that: using the `ZZ-TEST` users and workshops above, generates `(role, table, operation, workshop)` combinations, and asserts the live result matches the reference model, including that a non-member of `w` is always denied.
  - Write one property test for the Anonymous_Caller: for every Business_Table and operation, assert zero rows (select) or rejection (write).
  - At the end of the run, pass or fail, delete every `ZZ-TEST` row and sign-in user this task created, by key.
  - _Requirements: 2.2, 2.3, 2.4, 4.2, 4.4, 5.2, 5.3, 5.4, 5.5, 5.6, 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 8.7, 16.1, 16.2, 16.3, 16.4_

- [x] 10. Implement Property 2 (full, cross-table) and Property 3 (cross-workshop reference rejection)
  - Property 2: assemble the per-table property tests written in tasks 2.6, 3.5, 4.4, 5.7, 6.7 and 7.6 into one suite covering every Business_Table, including a member of two workshops and a `service_role` attempt.
  - Property 3: for each of the nine named parent/child relationships, generate a mismatched-workshop child insert; assert rejection.
  - _Requirements: 2.5, 2.6, 2.7, 16.5_

**Checkpoint E**: Run the full property suite locally end to end (all properties ≥100 runs) and confirm green before seeding and deploying.

## Checkpoint F — Seed data, local isolation suite, documentation finding

- [x] 11. Write seed.sql
  - Create Workshop_A with one member per role (owner, manager, service_adviser, mechanic), linked by `example.com` email lookup, no passwords in the file.
  - Create Workshop_B with one owner.
  - Populate Workshop_A with ≥6 customers, ≥8 vehicles, ≥8 service records with costs (including a `warranty_period_days` value on at least one), ≥10 odometer readings, ≥6 reminders across ≥4 statuses, 3 customer replies (covering more than one `ai_category` value), one active and one inactive passport; include customers with `given`, `withdrawn` and no consent, and one pair sharing a phone number.
  - Populate Workshop_B with ≥2 customers, ≥2 vehicles, ≥2 service records.
  - Use only `+234 800 000 0xxx`-style phone numbers, `example.com` emails, and plates beginning `DEM`.
  - Write every insert with `on conflict do nothing` (or equivalent) so re-running `seed.sql` leaves the same rows with no duplicates.
  - _Requirements: 15.1, 15.2, 15.3, 15.4, 15.5, 15.6, 15.7, 15.8, 15.9_

- [ ]* 11.1 Write example tests for seed data
  - Run `local backend seed` twice; assert identical row counts both times.
  - Assert the specific counts, consent mix, shared-phone pair, and phone/email/plate formats match Requirements 15.3–15.7.
  - _Requirements: 15.2, 15.3, 15.4, 15.5, 15.6, 15.7_

- [x] 12. Assemble and run the local Isolation_Test_Suite
  - Combine all example and property tests above (tasks 2.1–2.6, 3.1–3.5, 4.1–4.4, 5.1–5.7, 6.1–6.7, 7.1–7.6, 8.1–8.2, 9, 10, 11.1) into one runnable suite under `tests/`.
  - Read `AMPLIFY_BACKEND_URL` and the publishable key from environment variables; contain no secret.
  - Print a pass/fail line per case; exit non-zero on any failure.
  - Delete every test user and test row by key at the end of the run, pass or fail (using a `service_role` client where a table has no `authenticated` DELETE grant).
  - Run `aws amplifygen3 local db lint --level error --fail-on error`; confirm no error findings.
  - Run the full suite against the Local_Stack (every property at ≥100 runs) and confirm all cases pass.
  - _Requirements: 4.8, 16.1, 16.7, 16.8, 16.9, 16.10, 16.11, 16.12, 17.3_

**Checkpoint F**: All local tests green, `db lint` clean, seed data verified idempotent. This is the go/no-go gate before any AWS deployment.

## Checkpoint G — Preview deployment and verification

- [~] 13. Deploy to preview and verify
  - Run `aws sts get-caller-identity --profile nineties-comp` and confirm the account is the competition account (ID in .secrets/aws-account-id) before any deploying command.
  - Run `aws amplifygen3 deploy --prebuilt public --profile nineties-comp --region eu-west-1` (preview only; no `-e production` anywhere in this task).
  - Run `aws amplifygen3 migration list --env preview --profile nineties-comp` and confirm no pending migrations.
  - Run `aws amplifygen3 db lint --env preview --profile nineties-comp` and report findings.
  - Run `aws amplifygen3 backend seed --env preview --profile nineties-comp` (after creating the demo sign-in users on preview per task 11's member list).
  - Run the Isolation_Test_Suite from task 12 against the Preview_Environment as a **smoke check** (`numRuns: 5` per property per the design's deployment scope); confirm all cases pass and all test users/rows are deleted afterward.
  - Confirm `pgcrypto` installed into the `extensions` schema on preview, not `public` (e.g. `aws amplifygen3 db query "select extname, extnamespace::regnamespace from pg_extension where extname = 'pgcrypto'" --env preview --profile nineties-comp`), so `vehicle_passports.public_token`'s default resolves the same way it does locally.
  - Record what `auth.uid()` returns for a `service_role` write on preview (expected: `NULL`, so the audit trigger logs `actor = 'system'` — the local stack's own synthetic `'local-service-role'` value, noted during Checkpoint D, is a local-only quirk and should not appear on a real deployed backend). Report the actual value found.
  - Regenerate preview types if needed (`backend gen-types`), matching task 8's local types.
  - _Requirements: 17.1, 17.2, 17.4, 17.5, 17.6, 17.7_

- [x] 14. Write the Lambda full-access finding and close out documentation
  - Add a short section to `docs/build-diary.md` (or a new `docs/data-foundation-notes.md`) stating: yes, an external Lambda can write with full access; the `amplifygen3:Connect` action and branch ARN it needs; the `awsCredentialsProvider`-with-no-key client option; and the four unverified points listed in the design's "Server-side access finding".
  - Confirm the design's "Open items" section (customer erasure) is carried forward into the product backlog or next spec's notes, unchanged from this spec — not built here.
  - _Requirements: 18.2, 18.3, 18.4, 18.5_

- [~] 15. Commit and push
  - Stage `migrations/`, `seed.sql`, `amplify.jsonc`, `package.json`/lock file, `tests/`, generated types file, and the documentation from task 14.
  - Confirm `.secrets/`, `amplify.local.json`, `.env*`, `.amplify/` and `docs/build-evidence/` are not staged.
  - Commit with a descriptive message and push only after Checkpoint F and Checkpoint G both passed.
  - _Requirements: 15.9, 17.9, 17.11_

**Checkpoint G**: Preview deployed, verified, documented, committed and pushed. Spec 1 complete.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1"] },
    { "id": 1, "tasks": ["2.1", "2.2", "2.3", "2.4", "2.5", "2.6"] },
    { "id": 2, "tasks": ["3.1", "3.2", "3.3", "3.4", "3.5", "4.1", "4.2", "4.3", "4.4"] },
    { "id": 3, "tasks": ["5.1", "5.2", "5.3", "5.4", "5.5", "5.6", "5.7", "6.1", "6.2", "6.3", "6.4", "6.5", "6.6", "6.7"] },
    { "id": 4, "tasks": ["7.1", "7.2", "7.3", "7.4", "7.5", "7.6", "8.1", "8.2"] },
    { "id": 5, "tasks": ["9", "10"] },
    { "id": 6, "tasks": ["11.1"] },
    { "id": 7, "tasks": ["12"] },
    { "id": 8, "tasks": ["13"] },
    { "id": 9, "tasks": ["14"] },
    { "id": 10, "tasks": ["15"] }
  ]
}
```

## Notes

- Every AWS-touching command uses `--profile nineties-comp --region eu-west-1`, with `aws sts get-caller-identity` confirming account the competition account (ID in .secrets/aws-account-id) first, per the project's steering rules.
- Tasks 2–8 (the migrations) must run in order and each depends on the migration before it; their test subtasks (`N.1`, `N.2`, ...) depend only on their own parent migration, which is why the dependency graph lists subtasks rather than parents — the parent's own schema work is a prerequisite baked into each subtask, not a separate graph node.
- Checkpoints A–F are gates, not tasks: nothing in Checkpoint G (deployment) starts until every task through Checkpoint F is complete and green.
- The `block_workshop_id_change` trigger is written once in task 2 and attached to each table as that table is created in later migrations — it is not rewritten per migration.
- The customer-erasure open item from the design is intentionally absent from this task list — it is explicitly out of scope for Spec 1.

-- migrations/20261224181652_service_passport_columns.sql
--
-- Service Passport, migration M1 (Requirements 9.6, 9.8, 9.9, 12.11, 13.16).
-- Adds the columns, grants and the corrections table the passport needs. Triggers and functions
-- (the lock, the link check, correct_service_record, the audit split, re-issue, the public function,
-- the new demo reset) come in M2 to M5 and are not part of this file.
--   1. vehicles.body_type (four allowed values) and its place in the column-level UPDATE grant.
--   2. vehicle_passports.issued_at.
--   3. service_records.recorded_at, replaced_at, corrects_record_id, the composite self foreign key
--      and the check that a replaced record is cancelled.
--   4. service_records INSERT narrowed to a column list that leaves the three new columns out.
--   5. service_record_corrections: RLS, owner/manager select policy, no write grant to any role.
--   6. body_type backfill for the demo workshop only (Bus and every other vehicle stay null).

-- ---------------------------------------------------------------------------
-- 1. vehicles.body_type
-- ---------------------------------------------------------------------------
alter table public.vehicles
  add column body_type text
    constraint vehicles_body_type_check check (body_type in ('saloon','suv','pickup','hatchback'));
-- UPDATE grant on vehicles is column-based, so add body_type to it (mechanics have no policy).
grant update (body_type) on public.vehicles to authenticated;

-- ---------------------------------------------------------------------------
-- 2. vehicle_passports.issued_at
-- ---------------------------------------------------------------------------
alter table public.vehicle_passports
  add column issued_at timestamptz not null default now();

-- ---------------------------------------------------------------------------
-- 3. service_records bookkeeping columns
-- ---------------------------------------------------------------------------
alter table public.service_records
  add column recorded_at        timestamptz not null default now(),
  add column replaced_at        timestamptz,
  add column corrects_record_id uuid,
  add constraint service_records_corrects_fk foreign key (workshop_id, corrects_record_id)
    references public.service_records (workshop_id, id),
  add constraint service_records_replaced_consistent
    check (replaced_at is null or status = 'cancelled');

-- ---------------------------------------------------------------------------
-- 4. Insert path: column-level INSERT on service_records
-- ---------------------------------------------------------------------------
-- Migration 20261210225844 gave authenticated INSERT on the whole table. A table-level privilege also
-- covers columns added later, so without this change staff could set recorded_at, replaced_at or
-- corrects_record_id through the Data API. Replace it with a column list that leaves them out.
revoke insert on public.service_records from authenticated;
grant insert (id, workshop_id, vehicle_id, last_service_date, service_interval_days,
              last_service_mileage, mileage_interval, service_type, parts_used, technician,
              status, notes, photos, warranty_period_days)
  on public.service_records to authenticated;
-- The existing column-level UPDATE grant already names its columns and omits the new ones.
-- Generated columns (next_due_date, next_due_mileage) are not insertable and are not listed.

-- ---------------------------------------------------------------------------
-- 5. service_record_corrections
-- ---------------------------------------------------------------------------
create table public.service_record_corrections (
  id            uuid not null default gen_random_uuid(),
  workshop_id   uuid not null,
  record_id     uuid not null,
  kind          text not null,
  corrected_by  text not null,
  corrected_at  timestamptz not null default now(),
  reason        text not null,
  constraint service_record_corrections_pkey primary key (id),
  constraint service_record_corrections_kind_check check (kind in ('replaced','withdrawn')),
  constraint service_record_corrections_reason_length
    check (char_length(btrim(reason)) between 3 and 200),
  constraint service_record_corrections_record_fk foreign key (workshop_id, record_id)
    references public.service_records (workshop_id, id),
  constraint service_record_corrections_one_per_record unique (record_id)
);
comment on table public.service_record_corrections is
  'Who corrected which service record, when and why. No INSERT, UPDATE or DELETE grant exists for any Data API role on purpose: rows are written only by correct_service_record (SECURITY DEFINER); the demo reset only deletes them. Holds ids, a kind, the acting user id, a time and the reason; no customer data.';
alter table public.service_record_corrections enable row level security;
grant select on public.service_record_corrections to authenticated;   -- no write grant at all
create policy "corrections_select_management" on public.service_record_corrections
  for select to authenticated
  using (workshop_id in (select private.my_workshop_ids())
         and (select private.my_role(workshop_id)) in ('owner','manager'));

-- ---------------------------------------------------------------------------
-- 6. body_type backfill (demo workshop only; "Bus" and all other vehicles stay null)
-- ---------------------------------------------------------------------------
update public.vehicles
   set body_type = case lower(model)
                     when 'saloon'    then 'saloon'
                     when 'suv'       then 'suv'
                     when 'pickup'    then 'pickup'
                     when 'hatchback' then 'hatchback'
                   end
 where workshop_id = 'd0000000-0000-4000-9000-000000000001'
   and lower(model) in ('saloon','suv','pickup','hatchback');

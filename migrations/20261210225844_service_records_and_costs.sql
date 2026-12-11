-- service records and costs
-- Migration 0004: service_records, service_costs.

-- ---------------------------------------------------------------------------
-- service_records
-- ---------------------------------------------------------------------------
create table public.service_records (
  id                   uuid primary key default gen_random_uuid(),
  workshop_id          uuid not null,
  vehicle_id           uuid not null,
  last_service_date    date,
  service_interval_days integer check (service_interval_days > 0),
  last_service_mileage integer check (last_service_mileage >= 0),
  mileage_interval     integer check (mileage_interval > 0),
  -- Generated columns are null when either input is null and cannot be written to.
  next_due_date        date generated always as (last_service_date + service_interval_days) stored,
  next_due_mileage     integer generated always as (last_service_mileage + mileage_interval) stored,
  service_type         text,
  parts_used           jsonb default '[]',
  technician           text,
  status               text check (status in ('scheduled','in_progress','completed','cancelled')),
  notes                text,
  photos               jsonb not null default '[]',
  warranty_period_days integer check (warranty_period_days >= 0),
  constraint service_records_vehicle_fk foreign key (workshop_id, vehicle_id)
    references public.vehicles (workshop_id, id),
  -- Lets child tables foreign-key to (workshop_id, service_record_id).
  constraint service_records_workshop_id_id_key unique (workshop_id, id)
);

alter table public.service_records enable row level security;

create trigger service_records_block_workshop_id_change
  before update on public.service_records
  for each row execute function private.block_workshop_id_change();

-- No DELETE grant to any role. UPDATE never covers id, workshop_id, vehicle_id (a record cannot be
-- moved to another vehicle; cancel it and re-enter) or the generated columns.
grant select, insert on public.service_records to authenticated;
grant update (last_service_date, service_interval_days, last_service_mileage, mileage_interval,
              service_type, parts_used, technician, status, notes, photos, warranty_period_days)
  on public.service_records to authenticated;

-- Mechanics may read service records but not create or change them.
create policy "service_records_select_all_roles" on public.service_records
  for select to authenticated
  using (workshop_id in (select private.my_workshop_ids())
         and (select private.my_role(workshop_id)) in ('owner','manager','service_adviser','mechanic'));

create policy "service_records_insert_staff" on public.service_records
  for insert to authenticated
  with check (workshop_id in (select private.my_workshop_ids())
              and (select private.my_role(workshop_id)) in ('owner','manager','service_adviser'));

create policy "service_records_update_staff" on public.service_records
  for update to authenticated
  using (workshop_id in (select private.my_workshop_ids())
         and (select private.my_role(workshop_id)) in ('owner','manager','service_adviser'))
  with check (workshop_id in (select private.my_workshop_ids())
              and (select private.my_role(workshop_id)) in ('owner','manager','service_adviser'));

-- ---------------------------------------------------------------------------
-- service_costs (staff only; mechanics have no policy, so no access)
-- ---------------------------------------------------------------------------
create table public.service_costs (
  id                uuid primary key default gen_random_uuid(),
  workshop_id       uuid not null,
  service_record_id uuid not null,
  labour_cost       numeric check (labour_cost >= 0),
  total_cost        numeric check (total_cost >= 0),
  invoice_reference text,
  constraint service_costs_service_record_fk foreign key (workshop_id, service_record_id)
    references public.service_records (workshop_id, id),
  -- At most one cost row per service record.
  constraint service_costs_service_record_id_key unique (service_record_id)
);

alter table public.service_costs enable row level security;

create trigger service_costs_block_workshop_id_change
  before update on public.service_costs
  for each row execute function private.block_workshop_id_change();

-- No DELETE grant to any role. UPDATE never covers id, workshop_id or service_record_id
-- (a cost row cannot be moved to another service record).
grant select, insert on public.service_costs to authenticated;
grant update (labour_cost, total_cost, invoice_reference)
  on public.service_costs to authenticated;

create policy "service_costs_select_staff" on public.service_costs
  for select to authenticated
  using (workshop_id in (select private.my_workshop_ids())
         and (select private.my_role(workshop_id)) in ('owner','manager','service_adviser'));

create policy "service_costs_insert_staff" on public.service_costs
  for insert to authenticated
  with check (workshop_id in (select private.my_workshop_ids())
              and (select private.my_role(workshop_id)) in ('owner','manager','service_adviser'));

create policy "service_costs_update_staff" on public.service_costs
  for update to authenticated
  using (workshop_id in (select private.my_workshop_ids())
         and (select private.my_role(workshop_id)) in ('owner','manager','service_adviser'))
  with check (workshop_id in (select private.my_workshop_ids())
              and (select private.my_role(workshop_id)) in ('owner','manager','service_adviser'));

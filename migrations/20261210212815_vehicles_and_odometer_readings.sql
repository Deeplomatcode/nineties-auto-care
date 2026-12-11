-- vehicles and odometer readings
-- Migration 0003: vehicles, odometer_readings (append-only).

-- ---------------------------------------------------------------------------
-- vehicles
-- ---------------------------------------------------------------------------
create table public.vehicles (
  id                 uuid primary key default gen_random_uuid(),
  workshop_id        uuid not null references public.workshops(id),
  customer_id        uuid not null,
  make               text,
  model              text,
  year               integer,
  vehicle_use        text check (vehicle_use in ('private','ride_hailing','fleet','commercial')),
  plate_normalised   text check (plate_normalised ~ '^[A-Z0-9]*$'),
  vin                text,
  fuel_type          text,
  current_mileage    integer check (current_mileage >= 0),
  mileage_updated_at timestamptz,
  km_per_day         numeric check (km_per_day >= 0),
  km_per_day_source  text not null default 'default'
                       check (km_per_day_source in ('own_history','workshop_average','default')),
  notes              text,
  constraint vehicles_customer_fk foreign key (workshop_id, customer_id)
    references public.customers (workshop_id, id),
  -- Lets child tables foreign-key to (workshop_id, vehicle_id).
  constraint vehicles_workshop_id_id_key unique (workshop_id, id)
);

-- Lookup indexes only: plates and VINs may repeat within a workshop.
create index vehicles_workshop_plate_idx on public.vehicles (workshop_id, plate_normalised);
create index vehicles_workshop_vin_idx on public.vehicles (workshop_id, vin);

alter table public.vehicles enable row level security;

create trigger vehicles_block_workshop_id_change
  before update on public.vehicles
  for each row execute function private.block_workshop_id_change();

-- No DELETE grant to any role. UPDATE never covers id or workshop_id.
grant select, insert on public.vehicles to authenticated;
grant update (customer_id, make, model, year, vehicle_use, plate_normalised, vin, fuel_type,
              current_mileage, mileage_updated_at, km_per_day, km_per_day_source, notes)
  on public.vehicles to authenticated;

-- Mechanics may read vehicles but not create or change them.
create policy "vehicles_select_all_roles" on public.vehicles
  for select to authenticated
  using (workshop_id in (select private.my_workshop_ids())
         and (select private.my_role(workshop_id)) in ('owner','manager','service_adviser','mechanic'));

create policy "vehicles_insert_staff" on public.vehicles
  for insert to authenticated
  with check (workshop_id in (select private.my_workshop_ids())
              and (select private.my_role(workshop_id)) in ('owner','manager','service_adviser'));

create policy "vehicles_update_staff" on public.vehicles
  for update to authenticated
  using (workshop_id in (select private.my_workshop_ids())
         and (select private.my_role(workshop_id)) in ('owner','manager','service_adviser'))
  with check (workshop_id in (select private.my_workshop_ids())
              and (select private.my_role(workshop_id)) in ('owner','manager','service_adviser'));

-- ---------------------------------------------------------------------------
-- odometer_readings (append-only)
-- ---------------------------------------------------------------------------
create table public.odometer_readings (
  id               uuid primary key default gen_random_uuid(),
  workshop_id      uuid not null,
  vehicle_id       uuid not null,
  reading_km       integer not null check (reading_km >= 0),
  read_at          timestamptz not null default now(),
  source           text check (source in ('service_visit','customer_reply','staff')),
  -- No check constraint on confirmed_by: seed.sql and service_role have no signed-in user.
  -- The "must equal the caller" rule lives in the INSERT policy below.
  confirmed_by     text not null default auth.uid(),
  estimate_at_time numeric,
  error_pct        numeric,
  constraint odometer_readings_vehicle_fk foreign key (workshop_id, vehicle_id)
    references public.vehicles (workshop_id, id)
);

alter table public.odometer_readings enable row level security;

create trigger odometer_readings_block_workshop_id_change
  before update on public.odometer_readings
  for each row execute function private.block_workshop_id_change();

-- No UPDATE or DELETE grant to any role.
grant select, insert on public.odometer_readings to authenticated;

create policy "odometer_select_all_roles" on public.odometer_readings
  for select to authenticated
  using (workshop_id in (select private.my_workshop_ids())
         and (select private.my_role(workshop_id)) in ('owner','manager','service_adviser','mechanic'));

create policy "odometer_insert_all_roles" on public.odometer_readings
  for insert to authenticated
  with check (workshop_id in (select private.my_workshop_ids())
              and (select private.my_role(workshop_id)) in ('owner','manager','service_adviser','mechanic')
              and confirmed_by = (select auth.uid()));

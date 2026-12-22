alter table public.odometer_readings
  add column voided_at   timestamptz,
  add column voided_by   text,
  add column void_reason text,
  add constraint odometer_readings_void_consistent check (
    (voided_at is null and voided_by is null and void_reason is null)
    or (voided_at is not null and voided_by is not null
        and char_length(btrim(void_reason)) between 3 and 200));

-- Only the three void columns can ever be updated by a signed-in user, and only by owner or manager.
grant update (voided_at, voided_by, void_reason) on public.odometer_readings to authenticated;
create policy "odometer_void_management" on public.odometer_readings
  for update to authenticated
  using (workshop_id in (select private.my_workshop_ids())
         and (select private.my_role(workshop_id)) in ('owner','manager')
         and voided_at is null)
  with check (workshop_id in (select private.my_workshop_ids())
              and (select private.my_role(workshop_id)) in ('owner','manager')
              and voided_by = (select auth.uid()));

-- A void is a one-way change: the time is set by the database, and a voided reading cannot be
-- voided again or un-voided. The nightly job's error_pct write is unaffected.
create or replace function private.check_reading_void()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if (new.voided_at, new.voided_by, new.void_reason) is distinct from (old.voided_at, old.voided_by, old.void_reason) then
    if old.voided_at is not null then
      raise exception 'reading_already_voided' using errcode = 'P0001';
    end if;
    new.voided_at := now();
  end if;
  return new;
end;
$$;
revoke all on function private.check_reading_void() from public;
create trigger odometer_readings_check_void
  before update on public.odometer_readings
  for each row execute function private.check_reading_void();

-- After a void, bring the vehicle's last known mileage back to its latest remaining reading, but only
-- when the voided figure was the one on the vehicle (Requirements 12.11, 12.12).
create or replace function private.after_reading_voided()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare v_latest record;
begin
  if old.voided_at is null and new.voided_at is not null then
    select reading_km, read_at into v_latest
    from public.odometer_readings
    where vehicle_id = new.vehicle_id and workshop_id = new.workshop_id and voided_at is null
    order by read_at desc, reading_km desc limit 1;
    if found then
      update public.vehicles set current_mileage = v_latest.reading_km, mileage_updated_at = v_latest.read_at
       where id = new.vehicle_id and workshop_id = new.workshop_id and current_mileage = new.reading_km;
    else
      update public.vehicles set current_mileage = null, mileage_updated_at = null
       where id = new.vehicle_id and workshop_id = new.workshop_id and current_mileage = new.reading_km;
    end if;
  end if;
  return null;
end;
$$;
revoke all on function private.after_reading_voided() from public;
create trigger odometer_readings_after_void
  after update of voided_at on public.odometer_readings
  for each row execute function private.after_reading_voided();

create trigger odometer_readings_void_audit
  after update of voided_at on public.odometer_readings
  for each row execute function private.write_audit_log();

-- Plausibility (Requirements 11.4 to 11.7, 11.10, 11.11). Only for a signed-in user adding a
-- 'staff' or 'customer_reply' reading. service_role, CSV import and record_service are not affected.
create or replace function private.check_reading_plausible()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  v_prev record;
  v_days numeric;
begin
  if auth.uid() is null or new.source not in ('staff','customer_reply') then
    return new;
  end if;
  if new.reading_km > 1500000 then
    raise exception 'reading_out_of_range' using errcode = 'P0001';
  end if;
  select reading_km, read_at into v_prev
  from public.odometer_readings
  where vehicle_id = new.vehicle_id and workshop_id = new.workshop_id and voided_at is null
  order by read_at desc, reading_km desc limit 1;
  if found then
    if new.reading_km < v_prev.reading_km then
      raise exception 'reading_lower_than_previous' using errcode = 'P0001', detail = v_prev.reading_km::text;
    end if;
    v_days := greatest(extract(epoch from (new.read_at - v_prev.read_at)) / 86400.0, 1);
    if (new.reading_km - v_prev.reading_km) / v_days > 1000 then
      raise exception 'reading_rate_implausible' using errcode = 'P0001', detail = v_prev.reading_km::text;
    end if;
  end if;
  return new;
end;
$$;
revoke all on function private.check_reading_plausible() from public;
create trigger odometer_readings_check_plausible
  before insert on public.odometer_readings
  for each row execute function private.check_reading_plausible();

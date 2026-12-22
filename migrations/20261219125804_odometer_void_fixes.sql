-- odometer void fixes (migration 3b)
-- Corrects migration 3 without editing it:
--   1. The plausibility check must skip server writes. Locally service_role's auth.uid() is the synthetic
--      'local-service-role', and on a deployed backend it is an 'arn:' value (see migration 0008), so
--      "auth.uid() is null" alone was not enough.
--   2. A voided reading must have a reason of 3 to 200 characters; a NULL reason is invalid.
--   3. The void triggers fire on the void itself, whichever columns the client names, because
--      voided_at is set by a BEFORE trigger and "update of voided_at" does not see that.

-- 1. Plausibility check. Same errors and details as before.
-- Skipped for: a server write (service_role: null, 'local-service-role' or an 'arn:' caller, the same
-- rule migration 0008 uses for the audit actor), and for a reading whose source is set and is not
-- 'staff' or 'customer_reply' (record_service and CSV import write 'service_visit').
-- A signed-in user with a NULL source is CHECKED (stricter), so a missing source never skips the check.
create or replace function private.check_reading_plausible()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  v_prev record;
  v_days numeric;
begin
  if auth.uid() is null or auth.uid() = 'local-service-role' or auth.uid() like 'arn:%' then
    return new;
  end if;
  if new.source is not null and new.source not in ('staff','customer_reply') then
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

-- 2. Void consistency: a NULL reason is invalid.
alter table public.odometer_readings drop constraint odometer_readings_void_consistent;
alter table public.odometer_readings add constraint odometer_readings_void_consistent check (
  (voided_at is null and voided_by is null and void_reason is null)
  or (voided_at is not null and voided_by is not null
      and coalesce(char_length(btrim(void_reason)), 0) between 3 and 200));

-- 3 and 4. The mileage roll-back and the audit row fire once, when the reading becomes voided.
drop trigger odometer_readings_after_void on public.odometer_readings;
create trigger odometer_readings_after_void
  after update on public.odometer_readings
  for each row when (old.voided_at is null and new.voided_at is not null)
  execute function private.after_reading_voided();

drop trigger odometer_readings_void_audit on public.odometer_readings;
create trigger odometer_readings_void_audit
  after update on public.odometer_readings
  for each row when (old.voided_at is null and new.voided_at is not null)
  execute function private.write_audit_log();

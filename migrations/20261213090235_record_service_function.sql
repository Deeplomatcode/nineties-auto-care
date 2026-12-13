-- Migration: record_service(...) function.
--
-- Atomic version of Checkpoint E's Service_Record_Form save, which previously made three
-- separate Data API calls (service_records insert, then service_costs insert, then
-- odometer_readings insert) with no transaction across them: a failure in the second or third
-- call left an orphaned service_records row with no cost or mileage reading.
--
-- SECURITY INVOKER, not DEFINER (unlike create_workshop, which must run before normal
-- membership-based RLS could apply): record_service's caller is always an existing member of the
-- workshop attempting a write Spec 1 already grants and already gates by RLS
-- (service_records_insert_staff, service_costs_insert_staff, odometer_insert_all_roles,
-- vehicles_update_staff). Running as the caller means every one of those policies evaluates
-- exactly as it would for three separate client calls: a mechanic is still rejected on the first
-- insert (service_records has no insert policy for mechanic), a caller from another workshop is
-- still rejected by the workshop-membership check in every policy. The function's only job is
-- to wrap the four writes in one transaction, not to grant anything RLS does not already grant.
create or replace function public.record_service(
  p_workshop_id uuid,
  p_vehicle_id uuid,
  p_service_type text,
  p_last_service_date date default null,
  p_last_service_mileage integer default null,
  p_mileage_interval integer default null,
  p_service_interval_days integer default null,
  p_technician text default null,
  p_notes text default null,
  p_labour_cost numeric default null,
  p_total_cost numeric default null,
  p_invoice_reference text default null
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_service_record_id uuid;
  v_current_mileage    integer;
begin
  insert into public.service_records (
    workshop_id, vehicle_id, service_type, last_service_date, last_service_mileage,
    mileage_interval, service_interval_days, technician, notes, status
  )
  values (
    p_workshop_id, p_vehicle_id, p_service_type, p_last_service_date, p_last_service_mileage,
    p_mileage_interval, p_service_interval_days, p_technician, p_notes, 'completed'
  )
  returning id into v_service_record_id;

  -- Only insert a cost row if a caller actually gave at least one cost field: service_costs has
  -- no row otherwise, matching the previous (non-atomic) behaviour exactly.
  if p_labour_cost is not null or p_total_cost is not null or p_invoice_reference is not null then
    insert into public.service_costs (workshop_id, service_record_id, labour_cost, total_cost, invoice_reference)
    values (p_workshop_id, v_service_record_id, p_labour_cost, p_total_cost, p_invoice_reference);
  end if;

  -- Only insert a reading and touch the vehicle's mileage if a visit mileage was actually given.
  if p_last_service_mileage is not null then
    insert into public.odometer_readings (workshop_id, vehicle_id, reading_km, source, confirmed_by)
    values (p_workshop_id, p_vehicle_id, p_last_service_mileage, 'service_visit', auth.uid());

    select current_mileage into v_current_mileage
    from public.vehicles
    where id = p_vehicle_id and workshop_id = p_workshop_id;

    -- Only move the vehicle's current_mileage forward: a visit mileage lower than what is
    -- already on file (a typo, or an out-of-order entry) must not overwrite a higher, more
    -- recent reading.
    if v_current_mileage is null or p_last_service_mileage > v_current_mileage then
      update public.vehicles
      set current_mileage = p_last_service_mileage,
          mileage_updated_at = now()
      where id = p_vehicle_id and workshop_id = p_workshop_id;
    end if;
  end if;

  return v_service_record_id;
end;
$$;
revoke all on function public.record_service(
  uuid, uuid, text, date, integer, integer, integer, text, text, numeric, numeric, text
) from public;
grant execute on function public.record_service(
  uuid, uuid, text, date, integer, integer, integer, text, text, numeric, numeric, text
) to authenticated;

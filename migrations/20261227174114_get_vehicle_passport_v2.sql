-- get vehicle passport v2
--
-- Migration M4 of the service-passport spec.
-- Requirements served: 1.4, 2.2, 4.2, 5.1 to 5.9, 6.6, 7.3, 8.1 to 8.8, 13.17.
--
-- Why drop and recreate: the function's result columns change (7 columns become 17), and
-- CREATE OR REPLACE cannot change the result type of an existing function.
--
-- No new table. The public page still reads only vehicle_passports, vehicles, workshops,
-- service_records and service_record_corrections, through this one SECURITY DEFINER function.
--
-- The function never selects: customers, vin, service_costs, technician, notes, parts_used,
-- photos, invoice_reference, the unmasked plate, user ids, workshop_id, vehicle id, or a
-- correction's reason, kind or corrected_by.

drop function public.get_vehicle_passport(text);

create function public.get_vehicle_passport(p_token text)
returns table (
  workshop_name text,
  workshop_whatsapp text,
  make text,
  model text,
  year integer,
  fuel_type text,
  body_type text,
  masked_plate text,
  last_updated date,
  record_reference text,
  service_date date,
  service_type text,
  service_mileage integer,
  next_due_date date,
  next_due_mileage integer,
  service_interval_days integer,
  corrected_on date
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    w.name,
    w.whatsapp_number,
    v.make,
    v.model,
    v.year,
    v.fuel_type,
    v.body_type,
    -- Every character except the last three becomes '*'; three or fewer characters stay as they are.
    case
      when length(v.plate_normalised) > 3
        then repeat('*', length(v.plate_normalised) - 3) || right(v.plate_normalised, 3)
      else v.plate_normalised
    end,
    -- Lagos calendar date of the latest of: passport issue time, a current completed record's
    -- recorded_at, a correction time on this vehicle. greatest() ignores nulls. Same on every row.
    (
      greatest(
        p.issued_at,
        (select max(r.recorded_at)
           from public.service_records r
          where r.workshop_id = p.workshop_id
            and r.vehicle_id = p.vehicle_id
            and r.status = 'completed'
            and r.replaced_at is null),
        (select max(cc.corrected_at)
           from public.service_record_corrections cc
           join public.service_records cr
             on cr.workshop_id = cc.workshop_id and cr.id = cc.record_id
          where cc.workshop_id = p.workshop_id
            and cr.vehicle_id = p.vehicle_id)
      ) at time zone 'Africa/Lagos'
    )::date,
    upper(left(s.id::text, 8)),
    s.last_service_date,
    s.service_type,
    s.last_service_mileage,
    s.next_due_date,
    s.next_due_mileage,
    s.service_interval_days,
    -- Date only. The reason, kind and acting user are never selected.
    (c.corrected_at at time zone 'Africa/Lagos')::date
  from public.vehicle_passports p
  join public.vehicles v on v.workshop_id = p.workshop_id and v.id = p.vehicle_id
  join public.workshops w on w.id = p.workshop_id
  left join public.service_records s
    on s.workshop_id = p.workshop_id
   and s.vehicle_id = p.vehicle_id
   and s.status = 'completed'
   and s.replaced_at is null
  left join public.service_record_corrections c
    on c.workshop_id = s.workshop_id
   and c.record_id = s.corrects_record_id
  where p_token ~ '^[0-9a-f]{32}$'
    and p.public_token = p_token
    and p.active
  order by s.last_service_date desc nulls last, s.recorded_at desc, s.id
$$;

-- Same grants as before for anon, plus authenticated.
revoke all on function public.get_vehicle_passport(text) from public;
revoke execute on function public.get_vehicle_passport(text) from anon, authenticated;
grant execute on function public.get_vehicle_passport(text) to anon, authenticated;

-- authenticated is included because a signed-in staff browser calls functions as
-- authenticated, not anon; without it "Open passport" would fail for staff. Anonymous
-- EXECUTE stays on this one function only (Requirement 8.2).

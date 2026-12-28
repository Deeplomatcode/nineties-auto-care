-- get vehicle passport: unique record reference
--
-- Passport review fix D48. Replaces get_vehicle_passport(text) from 20261227174114_get_vehicle_passport_v2.sql.
-- The only change is the record_reference expression:
--   before: upper(left(s.id::text, 8))
--   after:  upper(left(md5(s.id::text), 8))
-- Why: record ids are uuids whose first 8 characters are the same on every fixed-id demo record
-- (all showed D4000000). The first 8 hex characters of the md5 of the id differ per record, stay the
-- same every time for one record, and reveal nothing about the id.
-- Signature, result columns, SECURITY DEFINER, search_path, token format check, filters, ordering and
-- grants are unchanged. The result type is identical, so CREATE OR REPLACE is enough (no drop).
create or replace function public.get_vehicle_passport(p_token text)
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
    upper(left(md5(s.id::text), 8)),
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
-- Grants repeated exactly as in 20261227174114_get_vehicle_passport_v2.sql.
revoke all on function public.get_vehicle_passport(text) from public;
revoke execute on function public.get_vehicle_passport(text) from anon, authenticated;
grant execute on function public.get_vehicle_passport(text) to anon, authenticated;

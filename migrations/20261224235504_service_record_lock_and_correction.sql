-- migrations/20261224235504_service_record_lock_and_correction.sql
--
-- Service Passport, migration M2 (Requirements 5.8, 5.9, 12.1, 12.2, 12.5, 12.6, 12.8, 12.9, 12.10,
-- 12.11, 13.2 to 13.14, 13.16, 13.20). Needs M1 (20261224181652) applied.
--   1. private.write_audit_log() takes an optional action name from tg_argv[0].
--   2. service_records audit triggers split: generic insert/delete, generic update (replaced_at
--      unchanged) and the 'correct' trigger, so a correction writes exactly one audit row.
--   3. private.mark_reminders_returned() ignores replacement records (corrects_record_id is set).
--   4. private.check_correction_link() and its BEFORE INSERT trigger.
--   5. private.lock_passport_records() and its BEFORE UPDATE trigger.
--   6. public.correct_service_record(...), EXECUTE to authenticated only.
-- Not in this file (M3 to M5): re-issue, vehicle_passports audit split, demo protection, the public
-- passport function, the demo reset.
--
-- Both triggers below (the link check and the lock) decide from the row data and the correction table
-- only. Neither reads a role, current_user, a function name or any session setting (app.*), so a caller
-- cannot switch them off by copying what another function does. The demo reset passes the lock because
-- it only deletes and inserts service_records and never updates them.

-- ---------------------------------------------------------------------------
-- 1. write_audit_log(): optional action name (Req 13.14)
-- ---------------------------------------------------------------------------
-- Same body as the current definition. The only change is the action column:
-- coalesce(nullif(tg_argv[0], ''), lower(tg_op)). Triggers that pass no argument write what they
-- wrote before.
create or replace function private.write_audit_log()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entity_id   text;
  v_workshop_id uuid;
begin
  if tg_op = 'DELETE' then
    case tg_table_name
      when 'workshops' then
        v_entity_id := old.id::text;
        v_workshop_id := old.id;
      when 'workshop_members' then
        v_entity_id := old.user_id;
        v_workshop_id := old.workshop_id;
      when 'vehicle_passports' then
        v_entity_id := old.vehicle_id::text;
        v_workshop_id := old.workshop_id;
      else
        v_entity_id := old.id::text;
        v_workshop_id := old.workshop_id;
    end case;
  else
    case tg_table_name
      when 'workshops' then
        v_entity_id := new.id::text;
        v_workshop_id := new.id;
      when 'workshop_members' then
        v_entity_id := new.user_id;
        v_workshop_id := new.workshop_id;
      when 'vehicle_passports' then
        v_entity_id := new.vehicle_id::text;
        v_workshop_id := new.workshop_id;
      else
        v_entity_id := new.id::text;
        v_workshop_id := new.workshop_id;
    end case;
  end if;

  insert into public.audit_log (workshop_id, actor, action, entity, entity_id)
  values (
    v_workshop_id,
    case when auth.uid() is null or auth.uid() like 'arn:%' then 'system' else auth.uid() end,
    coalesce(nullif(tg_argv[0], ''), lower(tg_op)), tg_table_name, v_entity_id
  );

  return null;
end;
$$;
revoke all on function private.write_audit_log() from public;

-- ---------------------------------------------------------------------------
-- 2. service_records audit triggers, split (design: "Audit changes")
-- ---------------------------------------------------------------------------
-- The old trigger fired on insert, delete and every update. Now a correction (replaced_at goes from
-- null to set) is written once, as action 'correct', and every other update is written as 'update'.
-- The audit function copies identifiers only: never the reason or a service value.
drop trigger service_records_write_audit_log on public.service_records;

create trigger service_records_write_audit_log
  after insert or delete on public.service_records
  for each row execute function private.write_audit_log();

create trigger service_records_write_audit_log_update
  after update on public.service_records
  for each row when (old.replaced_at is not distinct from new.replaced_at)
  execute function private.write_audit_log();

create trigger service_records_write_audit_log_correct
  after update on public.service_records
  for each row when (old.replaced_at is null and new.replaced_at is not null)
  execute function private.write_audit_log('correct');

-- ---------------------------------------------------------------------------
-- 3. mark_reminders_returned(): a replacement record marks nothing (Req 13.12)
-- ---------------------------------------------------------------------------
-- One added condition: new.corrects_record_id is null. A correction is not a new visit, so a
-- replacement must not mark an earlier cycle 'returned'. SECURITY INVOKER, search_path and the
-- existing trigger are unchanged.
create or replace function private.mark_reminders_returned()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.status = 'completed'
     and new.corrects_record_id is null
     and (tg_op = 'INSERT' or old.status is distinct from 'completed') then
    update public.reminders r
    set outcome = 'returned'
    from public.service_records s
    where s.id = r.service_record_id
      and s.workshop_id = new.workshop_id
      and r.workshop_id = new.workshop_id
      and s.vehicle_id = new.vehicle_id
      and s.id <> new.id
      and r.outcome <> 'returned'
      and coalesce(s.last_service_date, '-infinity'::date)
          <= coalesce(new.last_service_date, current_date);
  end if;
  return null;
end;
$$;
revoke all on function private.mark_reminders_returned() from public;

-- ---------------------------------------------------------------------------
-- 4. check_correction_link(): corrects_record_id can only point at a replaced record (Req 12.11)
-- ---------------------------------------------------------------------------
-- Decides from the new row and the corrections table only, never from the caller. The demo reset
-- inserts no corrects_record_id and passes untouched.
create or replace function private.check_correction_link()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.corrects_record_id is not null then
    if new.status is distinct from 'completed' or not exists (
         select 1
         from public.service_record_corrections c
         join public.service_records old_r
           on old_r.workshop_id = c.workshop_id and old_r.id = c.record_id
         where c.workshop_id = new.workshop_id and c.record_id = new.corrects_record_id
           and c.kind = 'replaced' and old_r.vehicle_id = new.vehicle_id) then
      raise exception 'correction_link_invalid' using errcode = 'P0001';
    end if;
  end if;
  return new;
end $$;
revoke all on function private.check_correction_link() from public;

create trigger service_records_check_correction_link
  before insert on public.service_records
  for each row execute function private.check_correction_link();

-- ---------------------------------------------------------------------------
-- 5. lock_passport_records(): the lock (Req 12.1, 12.2, 12.5, 12.6, 12.8, 12.10, 13.7)
-- ---------------------------------------------------------------------------
-- Looks only at the old and new row and whether a passport row exists for the vehicle. It reads no
-- role, no current_user and no session setting. SECURITY DEFINER only so the lookups ignore RLS.
-- It fires on UPDATE only, so the demo reset (delete and insert) passes with no exemption code.
create or replace function private.lock_passport_records()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_same boolean;
begin
  -- 1. Frozen: a replaced or withdrawn record refuses every update, private fields included.
  if old.replaced_at is not null then
    raise exception 'record_locked' using errcode = 'P0001';
  end if;

  -- 2. Not locked: not completed, or the vehicle has no passport row.
  if old.status is distinct from 'completed' then return new; end if;
  if not exists (select 1 from public.vehicle_passports p
                 where p.workshop_id = old.workshop_id and p.vehicle_id = old.vehicle_id) then
    return new;
  end if;

  -- 3. Locked fields: what the passport shows or derives, plus the two bookkeeping values that feed it.
  -- vehicle_id is included so no caller can move a locked record to another vehicle; workshop_id is already blocked by service_records_block_workshop_id_change.
  v_same := (new.vehicle_id, new.last_service_date, new.last_service_mileage, new.service_interval_days,
             new.mileage_interval, new.service_type, new.corrects_record_id, new.recorded_at)
        is not distinct from
            (old.vehicle_id, old.last_service_date, old.last_service_mileage, old.service_interval_days,
             old.mileage_interval, old.service_type, old.corrects_record_id, old.recorded_at);

  -- 4. Only private columns changed (technician, notes, parts, photos, warranty): allowed.
  if v_same and new.status is not distinct from old.status
     and new.replaced_at is null then
    return new;
  end if;

  -- 5. The single permitted change: completed -> cancelled with the marker, a correction row, and
  --    every locked value untouched.
  if v_same and new.status = 'cancelled' and new.replaced_at is not null
     and exists (select 1 from public.service_record_corrections c
                 where c.workshop_id = old.workshop_id and c.record_id = old.id) then
    return new;
  end if;

  raise exception 'record_locked' using errcode = 'P0001';
end $$;
revoke all on function private.lock_passport_records() from public;

create trigger service_records_lock_passport_records
  before update on public.service_records
  for each row execute function private.lock_passport_records();

-- ---------------------------------------------------------------------------
-- 6. correct_service_record(): the only way to change a locked record (Req 13.2 to 13.14, 13.16, 13.20)
-- ---------------------------------------------------------------------------
-- One transaction (a function body). Any error rolls back every step. Error tokens: not_allowed,
-- not_correctable, reason_invalid, details_invalid (all errcode P0001).
create or replace function public.correct_service_record(
  p_record_id uuid,
  p_reason text,
  p_withdraw boolean default false,
  p_service_type text default null,
  p_last_service_date date default null,
  p_last_service_mileage integer default null,
  p_service_interval_days integer default null,
  p_mileage_interval integer default null
) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old         public.service_records%rowtype;
  v_withdraw    boolean := coalesce(p_withdraw, false);
  v_new_id      uuid;
begin
  -- 1. Lock the record row. A missing record and a record of another workshop both fail at step 2
  --    with the same error, so a caller cannot probe other workshops.
  select * into v_old
  from public.service_records
  where id = p_record_id
  for update;

  -- 2. Owner or manager of the record's workshop only. my_role is null for a missing record,
  --    another workshop, a non-member and an anonymous caller.
  if not found or private.my_role(v_old.workshop_id) is null
     or private.my_role(v_old.workshop_id) not in ('owner', 'manager') then
    raise exception 'not_allowed' using errcode = 'P0001';
  end if;

  -- 3. Completed, not already replaced, and the vehicle has a passport row (a Locked_Record).
  if v_old.status is distinct from 'completed'
     or v_old.replaced_at is not null
     or not exists (select 1 from public.vehicle_passports p
                    where p.workshop_id = v_old.workshop_id and p.vehicle_id = v_old.vehicle_id) then
    raise exception 'not_correctable' using errcode = 'P0001';
  end if;

  -- 4. Reason of 3 to 200 characters after trimming.
  if coalesce(char_length(btrim(p_reason)), 0) not between 3 and 200 then
    raise exception 'reason_invalid' using errcode = 'P0001';
  end if;

  -- 5. Unless withdrawing, a replacement needs a service type and a service date.
  if not v_withdraw
     and (coalesce(btrim(p_service_type), '') = '' or p_last_service_date is null) then
    raise exception 'details_invalid' using errcode = 'P0001';
  end if;

  -- 6. The correction row (the lock and the link check both look for it).
  insert into public.service_record_corrections (workshop_id, record_id, kind, corrected_by, reason)
  values (v_old.workshop_id, v_old.id,
          case when v_withdraw then 'withdrawn' else 'replaced' end,
          auth.uid(), btrim(p_reason));

  -- 7. The replacement: new values from the parameters, private fields copied from the old record.
  --    No service_costs row is copied; the cost stays with the original.
  if not v_withdraw then
    insert into public.service_records (
      workshop_id, vehicle_id, last_service_date, service_interval_days, last_service_mileage,
      mileage_interval, service_type, parts_used, technician, status, notes, photos,
      warranty_period_days, corrects_record_id)
    values (
      v_old.workshop_id, v_old.vehicle_id, p_last_service_date, p_service_interval_days,
      p_last_service_mileage, p_mileage_interval, btrim(p_service_type), v_old.parts_used,
      v_old.technician, 'completed', v_old.notes, v_old.photos,
      v_old.warranty_period_days, v_old.id)
    returning id into v_new_id;
  end if;

  -- 8. Freeze the old record. The lock accepts exactly this shape (step 5 of the trigger).
  update public.service_records
     set status = 'cancelled', replaced_at = now()
   where id = v_old.id;

  -- 9. No odometer reading is written and vehicles.current_mileage is not touched.
  return v_new_id;
end $$;
revoke all on function public.correct_service_record(uuid, text, boolean, text, date, integer, integer, integer) from public;
revoke execute on function public.correct_service_record(uuid, text, boolean, text, date, integer, integer, integer) from anon;
grant execute on function public.correct_service_record(uuid, text, boolean, text, date, integer, integer, integer) to authenticated;

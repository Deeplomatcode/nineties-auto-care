-- migrations/20261226212931_reissue_vehicle_passport.sql
--
-- Service Passport, migration M3 (Requirements 11.1 to 11.14, 14.11, 14.12, 14.13). Needs M1
-- (20261224181652), M2 (20261224235504) and the audit_log action fix (20261225004044) applied.
--   1. vehicle_passports audit triggers split: generic insert/delete, generic update (token unchanged)
--      and the 'reissue' trigger, so a re-issue writes exactly one audit row.
--   2. private.protect_demo_passport() and its BEFORE INSERT OR UPDATE trigger (Demo_Passport).
--   3. public.reissue_vehicle_passport(uuid), EXECUTE to authenticated only.
-- Not in this file (M4, M5): the wider public passport function, the demo reset.
--
-- The demo protection and the audit triggers decide from the row data only. None of them reads a role,
-- current_user, a function name or any session setting (app.*), so the protection applies to every
-- caller, service_role included, and cannot be switched off by a setting.
-- Trigger order on UPDATE (BEFORE triggers fire alphabetically, all before the AFTER triggers):
--   vehicle_passports_block_workshop_id_change, then vehicle_passports_protect_demo, then the audit
--   triggers. A refused update raises before any AFTER trigger, so it writes no audit row.

-- ---------------------------------------------------------------------------
-- 1. vehicle_passports audit triggers (design "Audit changes")
-- ---------------------------------------------------------------------------
-- private.write_audit_log() already reads tg_argv[0] as the action name and audit_log.action allows
-- 'reissue'. The function itself is not touched. Triggers without an argument write what they wrote
-- before (insert, update, delete).
drop trigger vehicle_passports_write_audit_log on public.vehicle_passports;

create trigger vehicle_passports_write_audit_log
  after insert or delete on public.vehicle_passports
  for each row execute function private.write_audit_log();

create trigger vehicle_passports_write_audit_log_update
  after update on public.vehicle_passports
  for each row
  when (old.public_token = new.public_token)
  execute function private.write_audit_log();

create trigger vehicle_passports_write_audit_log_reissue
  after update on public.vehicle_passports
  for each row
  when (old.public_token is distinct from new.public_token)
  execute function private.write_audit_log('reissue');

-- ---------------------------------------------------------------------------
-- 2. Demo_Passport protection (Req 14.11 to 14.13)
-- ---------------------------------------------------------------------------
-- The row for vehicle d3000000-0000-4000-9000-000000000004 can never change its token, active value
-- or issued_at, and no passport with any other token (or active = false) can be inserted for it.
-- Other vehicles are not affected. The Demo_Reset passes with no exemption: it DELETEs the passport
-- (this trigger does not fire on delete) and INSERTs it again with the fixed token and active = true.
create or replace function private.protect_demo_passport()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  c_vehicle constant uuid := 'd3000000-0000-4000-9000-000000000004';
  c_token   constant text := 'de0de0de0de0de0de0de0de0de0de0de';
begin
  if tg_op = 'INSERT' then
    if new.vehicle_id = c_vehicle
       and (new.public_token is distinct from c_token or new.active is not true) then
      raise exception 'demo_passport_protected' using errcode = 'P0001';
    end if;
  elsif old.vehicle_id = c_vehicle or new.vehicle_id = c_vehicle then
    if (new.vehicle_id, new.public_token, new.active, new.issued_at)
       is distinct from (old.vehicle_id, old.public_token, old.active, old.issued_at) then
      raise exception 'demo_passport_protected' using errcode = 'P0001';
    end if;
  end if;
  return new;
end $$;

revoke all on function private.protect_demo_passport() from public;

create trigger vehicle_passports_protect_demo
  before insert or update on public.vehicle_passports
  for each row execute function private.protect_demo_passport();

-- ---------------------------------------------------------------------------
-- 3. public.reissue_vehicle_passport(p_vehicle_id) (Req 11.4 to 11.11)
-- ---------------------------------------------------------------------------
-- Owner or manager of the passport's workshop only. A missing passport and a passport of another
-- workshop give the same not_allowed error. One UPDATE ... RETURNING replaces the token, so there is
-- no moment with two valid tokens, and the old token is stored nowhere (the audit row holds no token).
-- The demo rule is not repeated here: for the Demo_Passport the protect_demo_passport trigger raises
-- demo_passport_protected and nothing changes.
create or replace function public.reissue_vehicle_passport(p_vehicle_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_workshop uuid;
  v_token    text;
begin
  select p.workshop_id into v_workshop
    from public.vehicle_passports p
   where p.vehicle_id = p_vehicle_id;

  if not found
     or private.my_role(v_workshop) is null
     or private.my_role(v_workshop) not in ('owner', 'manager') then
    raise exception 'not_allowed' using errcode = 'P0001';
  end if;

  update public.vehicle_passports
     set public_token = encode(extensions.gen_random_bytes(16), 'hex'),
         active = true,
         issued_at = now()
   where vehicle_id = p_vehicle_id
  returning public_token into v_token;

  return v_token;
end $$;

revoke all on function public.reissue_vehicle_passport(uuid) from public;
revoke execute on function public.reissue_vehicle_passport(uuid) from anon;
grant execute on function public.reissue_vehicle_passport(uuid) to authenticated;

-- audit log
-- Migration 0007: audit_log, private.write_audit_log(), and AFTER triggers on the 8 audited tables.

-- ---------------------------------------------------------------------------
-- audit_log
-- entity_id is text, not uuid: workshop_members is audited by user_id, which is text.
-- No foreign keys: audit rows must outlive the rows they describe.
-- ---------------------------------------------------------------------------
create table public.audit_log (
  id          uuid primary key default gen_random_uuid(),
  workshop_id uuid,
  actor       text not null,
  action      text not null check (action in ('insert','update','delete')),
  entity      text not null,
  entity_id   text not null,
  at          timestamptz not null default now()
);

create index audit_log_workshop_at_idx on public.audit_log (workshop_id, at desc);

alter table public.audit_log enable row level security;

-- Only the SECURITY DEFINER trigger function writes to this table. No client role gets any write grant.
revoke all on public.audit_log from public, anon, authenticated, service_role;
grant select on public.audit_log to authenticated;

-- Owner and manager of the row's workshop only; service_adviser and mechanic get nothing.
create policy "audit_log_select_owner_manager" on public.audit_log
  for select to authenticated
  using (workshop_id in (select private.my_workshop_ids())
         and (select private.my_role(workshop_id)) in ('owner','manager'));

-- ---------------------------------------------------------------------------
-- private.write_audit_log()
-- Reads only the identifying columns (id / user_id / vehicle_id and workshop_id), never any other
-- column, so no business data (names, phones, costs) is copied into the log.
-- ---------------------------------------------------------------------------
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
  values (v_workshop_id, coalesce(auth.uid(), 'system'), lower(tg_op), tg_table_name, v_entity_id);

  return null;
end;
$$;

revoke all on function private.write_audit_log() from public;

-- ---------------------------------------------------------------------------
-- Triggers: the 8 audited tables only
-- ---------------------------------------------------------------------------
create trigger workshops_write_audit_log
  after insert or update or delete on public.workshops
  for each row execute function private.write_audit_log();

create trigger workshop_members_write_audit_log
  after insert or update or delete on public.workshop_members
  for each row execute function private.write_audit_log();

create trigger customers_write_audit_log
  after insert or update or delete on public.customers
  for each row execute function private.write_audit_log();

create trigger consents_write_audit_log
  after insert or update or delete on public.consents
  for each row execute function private.write_audit_log();

create trigger vehicles_write_audit_log
  after insert or update or delete on public.vehicles
  for each row execute function private.write_audit_log();

create trigger service_records_write_audit_log
  after insert or update or delete on public.service_records
  for each row execute function private.write_audit_log();

create trigger service_costs_write_audit_log
  after insert or update or delete on public.service_costs
  for each row execute function private.write_audit_log();

create trigger vehicle_passports_write_audit_log
  after insert or update or delete on public.vehicle_passports
  for each row execute function private.write_audit_log();

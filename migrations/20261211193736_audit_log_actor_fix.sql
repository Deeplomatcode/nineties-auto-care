-- audit log actor fix
-- Migration 0008: replaces private.write_audit_log() so service_role writes are logged as 'system'.
--
-- Why: on a deployed backend, a service_role-signed request's auth.uid() is the signing AWS identity's
-- full ARN (arn:aws:sts::<account>:assumed-role/<role>/<session>), never null. Migration 0007 only mapped
-- a NULL auth.uid() to 'system', so those writes were logged under the ARN of whoever signed the request.
-- Now a NULL auth.uid() or one starting with 'arn:' is logged as 'system'.
-- Only the actor expression changed; the 8 triggers from migration 0007 pick up the new body automatically.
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
    lower(tg_op), tg_table_name, v_entity_id
  );

  return null;
end;
$$;

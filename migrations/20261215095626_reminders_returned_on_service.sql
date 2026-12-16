-- migrations/<timestamp>_reminders_returned_on_service.sql
--
-- When a completed service is recorded for a vehicle, every reminder of that vehicle's earlier
-- service records becomes outcome = 'returned' (Spec 4a, Requirement 10): the customer came back.
-- A reminder marked 'not_returned' also becomes 'returned', because the visit is the stronger fact.
--
-- SECURITY INVOKER: everyone who can write a completed service record (owner, manager,
-- service_adviser; mechanics have no service_records INSERT policy) already has UPDATE on
-- reminders.outcome under Spec 1's reminders_update_staff policy, so no privilege is borrowed.
-- service_role and SECURITY DEFINER callers (reset_demo_workshop) bypass RLS as before.
create or replace function private.mark_reminders_returned()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.status = 'completed'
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

create trigger service_records_mark_reminders_returned
  after insert or update of status on public.service_records
  for each row execute function private.mark_reminders_returned();

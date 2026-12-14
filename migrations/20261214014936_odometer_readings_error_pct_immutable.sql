-- migrations/<timestamp>_odometer_readings_error_pct_immutable.sql
--
-- Once odometer_readings.error_pct is set (non-null), it must never be changed again — the
-- Reminder_Job's own rule (Requirement 6.3) that a reading's estimate error is written once,
-- by the next run after the reading arrives, and never recomputed. Enforcing this as a trigger,
-- not only as application logic, means a future bug in the job (or a different future writer)
-- cannot silently corrupt a previously-recorded accuracy figure; it fails loudly instead.
--
-- odometer_readings already has no UPDATE grant to `authenticated` at all (Spec 1), so this
-- trigger's only real audience is `service_role` (the Reminder_Job itself) and any other
-- service_role caller, since service_role bypasses grants and RLS alike, matching the same
-- reasoning Spec 1's `block_workshop_id_change` trigger already uses for the same table.
create or replace function private.block_error_pct_change()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.error_pct is not null and new.error_pct is distinct from old.error_pct then
    raise exception 'error_pct cannot be changed once set (odometer_readings.id = %)', old.id;
  end if;
  return new;
end;
$$;

create trigger odometer_readings_block_error_pct_change
  before update on public.odometer_readings
  for each row execute function private.block_error_pct_change();

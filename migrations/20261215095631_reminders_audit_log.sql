-- migrations/<timestamp>_reminders_audit_log.sql
--
-- Sends every insert, update and delete on reminders to Spec 1's existing audit trigger function
-- (Spec 4a, Requirement 19). private.write_audit_log() is NOT changed: its default branch already
-- reads new.id / old.id and workshop_id, which reminders has, records only identifiers and the
-- action (never dates, status, channel or outcome), and records 'system' for service_role callers
-- (the Reminder_Job, the demo reset and the M1 rule when service_role writes). It is SECURITY
-- DEFINER, so the AFTER trigger writes the audit row inside the same transaction whatever role
-- made the change.
create trigger reminders_write_audit_log
  after insert or update or delete on public.reminders
  for each row execute function private.write_audit_log();

-- audit log correct and reissue actions
-- The audit log's action check allowed only insert, update and delete. M2 writes 'correct' and M3 writes
-- 'reissue' (design "Audit changes"), so the allowed list is widened. Existing rows are unaffected.
alter table public.audit_log drop constraint audit_log_action_check;
alter table public.audit_log add constraint audit_log_action_check
  check (action in ('insert','update','delete','correct','reissue'));

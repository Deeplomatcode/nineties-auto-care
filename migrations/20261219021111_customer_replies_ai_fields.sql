alter table public.customer_replies
  add column created_at         timestamptz not null default now(),
  add column captured_by        text default auth.uid(),
  add column ai_key_words       text[],
  add column ai_model           text,
  add column ai_prompt_version  text,
  add column ai_latency_ms      integer check (ai_latency_ms is null or ai_latency_ms >= 0),
  add column final_category     text check (final_category in ('book','reschedule','unhappy','stop','other'));

create index customer_replies_reminder_idx
  on public.customer_replies (workshop_id, reminder_id, created_at desc);

-- Staff may insert only the four fields that describe the capture, and update only their own
-- decision fields. The AI fields are written by the server alone (record_ai_result).
-- Revoking at table level also removes the earlier column-level grants.
revoke insert, update on public.customer_replies from authenticated;
grant insert (workshop_id, reminder_id, reply_text, capture_method) on public.customer_replies to authenticated;
grant update (final_category, needs_callback, reviewed_by, reviewed_at) on public.customer_replies to authenticated;

-- A confirmed decision cannot be changed afterwards (Requirement 8.15).
create or replace function private.check_reply_update()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if old.final_category is not null and new.final_category is distinct from old.final_category then
    raise exception 'reply_already_confirmed' using errcode = 'P0001',
      hint = 'This reply has already been sorted by staff.';
  end if;
  -- final_category may only change inside confirm_reply, which sets this flag for its own transaction.
  if new.final_category is distinct from old.final_category
     and coalesce(current_setting('app.confirming_reply', true), '') <> 'on' then
    raise exception 'final_category_confirm_only' using errcode = 'P0001',
      hint = 'The category can only be set by confirming the reply.';
  end if;
  return new;
end;
$$;
revoke all on function private.check_reply_update() from public;
create trigger customer_replies_check_update
  before update on public.customer_replies
  for each row execute function private.check_reply_update();

-- A stored reply moves a sent or delivered reminder to 'replied' (Requirements 3.4, 3.5).
create or replace function private.mark_reminder_replied()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  update public.reminders set status = 'replied'
  where id = new.reminder_id and workshop_id = new.workshop_id and status in ('sent','delivered');
  return new;
end;
$$;
revoke all on function private.mark_reminder_replied() from public;
create trigger customer_replies_mark_replied
  after insert on public.customer_replies
  for each row execute function private.mark_reminder_replied();

-- Audit: identifiers and the action only (Requirement 3.13). Spec 1's function, unchanged.
create trigger customer_replies_write_audit_log
  after insert or update or delete on public.customer_replies
  for each row execute function private.write_audit_log();

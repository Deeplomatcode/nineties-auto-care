create table public.ai_usage (
  workshop_id uuid not null references public.workshops(id),
  ai_day      date not null,
  calls       integer not null default 0 check (calls >= 0),
  primary key (workshop_id, ai_day)
);
alter table public.ai_usage enable row level security;
-- No policy and no grant: staff cannot read or write it. Only the two functions below touch it.
revoke all on public.ai_usage from authenticated, anon;

-- Atomic: the check and the count are one statement, so two requests cannot both take the last call.
-- SECURITY DEFINER with an empty search_path, as reset_demo_workshop() already is: it is callable
-- by service_role only.
create or replace function public.claim_ai_call(p_workshop_id uuid, p_cap integer)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  v_day   date := (now() at time zone 'Africa/Lagos')::date;
  v_calls integer;
begin
  if p_cap is null or p_cap < 1 then return false; end if;
  insert into public.ai_usage as u (workshop_id, ai_day, calls)
  values (p_workshop_id, v_day, 1)
  on conflict (workshop_id, ai_day) do update set calls = u.calls + 1 where u.calls < p_cap
  returning u.calls into v_calls;
  return v_calls is not null;
end;
$$;
revoke all on function public.claim_ai_call(uuid, integer) from public;
revoke execute on function public.claim_ai_call(uuid, integer) from authenticated, anon;

-- Writes the AI result once, only for a reply that has no AI result and no staff decision yet.
create or replace function public.record_ai_result(
  p_reply_id uuid, p_category text, p_confidence numeric, p_key_words text[],
  p_mileage integer, p_model text, p_prompt_version text, p_latency_ms integer)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(array_length(p_key_words, 1), 0) > 5 then
    raise exception 'too_many_key_words' using errcode = 'P0001';
  end if;
  update public.customer_replies
     set ai_category = p_category, ai_confidence = p_confidence, ai_key_words = p_key_words,
         ai_extracted_mileage = p_mileage, ai_model = p_model,
         ai_prompt_version = p_prompt_version, ai_latency_ms = p_latency_ms,
         needs_callback = needs_callback or p_category = 'unhappy'
   where id = p_reply_id and ai_model is null and final_category is null;
  return found;
end;
$$;
revoke all on function public.record_ai_result(uuid, text, numeric, text[], integer, text, text, integer) from public;
revoke execute on function public.record_ai_result(uuid, text, numeric, text[], integer, text, text, integer) from authenticated, anon;

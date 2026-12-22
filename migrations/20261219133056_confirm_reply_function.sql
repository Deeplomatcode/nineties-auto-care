-- confirm reply function
-- confirm_reply returns jsonb {"mileage": "none"|"saved"|"refused:<code>", "previous_reading_km": integer|null}.
-- previous_reading_km is the previous active reading taken from the plausibility trigger's error detail;
-- it is set only for reading_lower_than_previous and reading_rate_implausible, otherwise null.
create or replace function public.confirm_reply(
  p_reply_id uuid, p_final_category text, p_mileage_km integer default null)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  v_reply       public.customer_replies%rowtype;
  v_customer_id uuid;
  v_vehicle_id  uuid;
  v_mileage     text := 'none';
  v_detail      text;
  v_prev_km     integer;
begin
  if p_final_category not in ('book','reschedule','unhappy','stop','other') then
    raise exception 'invalid_category' using errcode = 'P0001';
  end if;

  select * into v_reply from public.customer_replies where id = p_reply_id for update;
  if not found then raise exception 'reply_not_found' using errcode = 'P0001'; end if;
  if v_reply.final_category is not null then
    raise exception 'reply_already_confirmed' using errcode = 'P0001';
  end if;

  select v.customer_id, v.id into v_customer_id, v_vehicle_id
  from public.reminders r
  join public.vehicles v on v.id = r.vehicle_id and v.workshop_id = r.workshop_id
  where r.id = v_reply.reminder_id and r.workshop_id = v_reply.workshop_id;

  -- Migration 1's check_reply_update refuses a final_category change without this flag. The third
  -- argument makes it local to this transaction.
  perform set_config('app.confirming_reply', 'on', true);
  update public.customer_replies
     set final_category = p_final_category, reviewed_by = auth.uid(), reviewed_at = now(),
         needs_callback = needs_callback or p_final_category = 'unhappy'
   where id = p_reply_id;

  if p_final_category = 'stop' then
    -- Appended rows only; earlier consent rows are never edited (Requirement 8.9).
    insert into public.consents (workshop_id, customer_id, channel, purpose, status, source)
    select distinct workshop_id, customer_id, channel, purpose, 'withdrawn', 'reply_stop'
    from public.current_consents
    where customer_id = v_customer_id and workshop_id = v_reply.workshop_id;

    update public.reminders set status = 'opted_out'
     where workshop_id = v_reply.workshop_id and outcome = 'pending'
       and vehicle_id in (select id from public.vehicles
                          where customer_id = v_customer_id and workshop_id = v_reply.workshop_id);
  end if;

  if p_mileage_km is not null then
    -- A refused reading must not undo the decision (Requirement 11.9), so it runs in its own block.
    begin
      insert into public.odometer_readings (workshop_id, vehicle_id, reading_km, read_at, source, confirmed_by)
      values (v_reply.workshop_id, v_vehicle_id, p_mileage_km, v_reply.created_at, 'customer_reply', auth.uid());
      update public.vehicles set current_mileage = p_mileage_km, mileage_updated_at = v_reply.created_at
       where id = v_vehicle_id and workshop_id = v_reply.workshop_id
         and (current_mileage is null or p_mileage_km > current_mileage);
      v_mileage := 'saved';
    exception
      when sqlstate 'P0001' then
        get stacked diagnostics v_detail = pg_exception_detail;
        v_mileage := 'refused:' || sqlerrm;
        if v_detail ~ '^[0-9]+$' then v_prev_km := v_detail::integer; end if;
      when check_violation  then v_mileage := 'refused:reading_out_of_range';
    end;
  end if;

  return jsonb_build_object('mileage', v_mileage, 'previous_reading_km', v_prev_km);
end;
$$;
revoke all on function public.confirm_reply(uuid, text, integer) from public;
grant execute on function public.confirm_reply(uuid, text, integer) to authenticated;

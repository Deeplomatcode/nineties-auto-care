-- migrations/20261215161913_reminders_booking_rule_on_transition.sql
--
-- Replaces private.check_reminder_update() (first defined in
-- 20261215095628_reminders_send_and_book_rules.sql, Spec 4a M2) so the booking rule fires only when
-- a reminder MOVES INTO 'booked' without a time, or a booked reminder LOSES its booked_for. Found by
-- the enum property test on 15 Dec: M2 checked every update of a booked row, so a booked reminder
-- with no time (which only service_role can create) blocked unrelated updates — including M1
-- marking it returned — and recording a completed service for that car failed.
--
-- Everything else in M2 is unchanged: the send rules (channel required, consent for the reminder's
-- own channel, WhatsApp only), SECURITY INVOKER, search_path, the revoke and the trigger itself
-- (reminders_check_update already calls this function, so it is not recreated).
create or replace function private.check_reminder_update()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_customer_id uuid;
  v_status      text;
begin
  if new.status = 'sent' and old.status is distinct from 'sent' then
    if new.channel is null then
      raise exception 'reminder_send_channel_required'
        using errcode = 'P0001',
              hint = 'A reminder marked as sent needs the channel it was sent on.';
    end if;
    select v.customer_id into v_customer_id
    from public.vehicles v
    where v.id = new.vehicle_id and v.workshop_id = new.workshop_id;
    select c.status into v_status
    from public.current_consents c
    where c.customer_id = v_customer_id
      and c.workshop_id = new.workshop_id
      and c.channel = new.channel
      and c.purpose = 'service_reminders';
    if v_status is distinct from 'given' then
      raise exception 'channel_consent_required'
        using errcode = 'P0001',
              hint = 'The customer has not given consent for service reminders on this channel.';
    end if;
    if new.channel <> 'whatsapp' then
      raise exception 'reminder_channel_not_supported'
        using errcode = 'P0001',
              hint = 'Only WhatsApp reminders can be sent in this build.';
    end if;
  end if;
  if new.status = 'booked' and new.booked_for is null
     and (old.status is distinct from 'booked' or old.booked_for is not null) then
    raise exception 'booking_time_required'
      using errcode = 'P0001',
            hint = 'A booked reminder needs a booking day and time.';
  end if;
  return new;
end;
$$;

revoke all on function private.check_reminder_update() from public;

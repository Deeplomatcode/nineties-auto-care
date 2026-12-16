-- migrations/<timestamp>_reminders_send_and_book_rules.sql
--
-- Three rules on reminder updates (Spec 4a, Requirements 6.3, 6.3a, 6.5, 8.5), enforced by the
-- database so the UI cannot be bypassed:
--   1. Moving a reminder to status 'sent' needs a channel, and the customer's current consent
--      (latest decision wins, Spec 1's current_consents view) for THAT channel and service
--      reminders to be 'given' at that moment. A 'given' consent on another channel does not count.
--   2. Separately: only WhatsApp sends exist in this build, so 'sent' on any other channel is
--      refused even if that channel's consent is given. Relaxing this later touches only rule 2.
--   3. status 'booked' needs a booked_for time.
-- Only the move INTO 'sent' is checked, so later updates of a sent reminder (booking it, marking it
-- lost, reopening it) are not blocked by a consent withdrawn after the message went out.
--
-- SECURITY INVOKER: staff can read vehicles and current_consents under Spec 1's policies; mechanics
-- can never reach this trigger because they have no UPDATE policy on reminders.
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
  if new.status = 'booked' and new.booked_for is null then
    raise exception 'booking_time_required'
      using errcode = 'P0001',
            hint = 'A booked reminder needs a booking day and time.';
  end if;
  return new;
end;
$$;

revoke all on function private.check_reminder_update() from public;

create trigger reminders_check_update
  before update on public.reminders
  for each row execute function private.check_reminder_update();

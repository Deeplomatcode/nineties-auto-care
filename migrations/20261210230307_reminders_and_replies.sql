-- reminders and replies
-- Migration 0005: reminders, customer_replies.

-- ---------------------------------------------------------------------------
-- reminders (created only by the server with service_role; staff can read and
-- update the outcome fields, never insert)
-- ---------------------------------------------------------------------------
create table public.reminders (
  id                uuid primary key default gen_random_uuid(),
  workshop_id       uuid not null,
  vehicle_id        uuid not null,
  service_record_id uuid not null,
  trigger           text check (trigger in ('date','mileage')),
  lead_days         integer not null check (lead_days in (30,14,7,0)),
  due_on            date,
  status            text check (status in ('queued','sent','delivered','failed','replied','booked','opted_out')),
  channel           text,
  sent_at           timestamptz,
  -- Appointment date and time. Null until the customer books; set by update only.
  booked_for        timestamptz,
  outcome           text not null default 'pending' check (outcome in ('returned','not_returned','pending')),
  created_at        timestamptz not null default now(),
  constraint reminders_vehicle_fk foreign key (workshop_id, vehicle_id)
    references public.vehicles (workshop_id, id),
  constraint reminders_service_record_fk foreign key (workshop_id, service_record_id)
    references public.service_records (workshop_id, id),
  -- At most one reminder per service record and lead time.
  constraint reminders_service_record_id_lead_days_key unique (service_record_id, lead_days),
  -- Lets customer_replies foreign-key to (workshop_id, reminder_id).
  constraint reminders_workshop_id_id_key unique (workshop_id, id)
);

alter table public.reminders enable row level security;

create trigger reminders_block_workshop_id_change
  before update on public.reminders
  for each row execute function private.block_workshop_id_change();

-- No INSERT or DELETE grant to authenticated or anon. service_role bypasses grants and creates rows.
-- UPDATE is limited to the five outcome columns.
grant select on public.reminders to authenticated;
grant update (status, outcome, sent_at, channel, booked_for) on public.reminders to authenticated;

create policy "reminders_select_staff" on public.reminders
  for select to authenticated
  using (workshop_id in (select private.my_workshop_ids())
         and (select private.my_role(workshop_id)) in ('owner','manager','service_adviser'));

create policy "reminders_update_staff" on public.reminders
  for update to authenticated
  using (workshop_id in (select private.my_workshop_ids())
         and (select private.my_role(workshop_id)) in ('owner','manager','service_adviser'))
  with check (workshop_id in (select private.my_workshop_ids())
              and (select private.my_role(workshop_id)) in ('owner','manager','service_adviser'));

-- ---------------------------------------------------------------------------
-- customer_replies (staff only; mechanics have no policy, so no access)
-- ---------------------------------------------------------------------------
create table public.customer_replies (
  id                   uuid primary key default gen_random_uuid(),
  workshop_id          uuid not null,
  reminder_id          uuid not null,
  reply_text           text,
  capture_method       text check (capture_method in ('share','paste')),
  ai_category          text check (ai_category in ('book','reschedule','unhappy','stop','other')),
  ai_confidence        numeric check (ai_confidence >= 0 and ai_confidence <= 1),
  ai_reason            text,
  ai_extracted_mileage integer,
  needs_callback       boolean not null default false,
  reviewed_by          text,
  reviewed_at          timestamptz,
  constraint customer_replies_reminder_fk foreign key (workshop_id, reminder_id)
    references public.reminders (workshop_id, id)
);

alter table public.customer_replies enable row level security;

create trigger customer_replies_block_workshop_id_change
  before update on public.customer_replies
  for each row execute function private.block_workshop_id_change();

-- No DELETE grant to any role. UPDATE never covers id, workshop_id or reminder_id
-- (a reply can never be reattached to a different reminder).
-- No check constraint on reviewed_by: it is nullable, and service_role/seed data have no signed-in user.
-- The "may only be null or the caller" rule lives in the INSERT and UPDATE policies below.
grant select, insert on public.customer_replies to authenticated;
grant update (reply_text, capture_method, ai_category, ai_confidence, ai_reason,
              ai_extracted_mileage, needs_callback, reviewed_by, reviewed_at)
  on public.customer_replies to authenticated;

create policy "customer_replies_select_staff" on public.customer_replies
  for select to authenticated
  using (workshop_id in (select private.my_workshop_ids())
         and (select private.my_role(workshop_id)) in ('owner','manager','service_adviser'));

create policy "customer_replies_insert_staff" on public.customer_replies
  for insert to authenticated
  with check (workshop_id in (select private.my_workshop_ids())
              and (select private.my_role(workshop_id)) in ('owner','manager','service_adviser')
              and (reviewed_by is null or reviewed_by = (select auth.uid())));

create policy "customer_replies_update_staff" on public.customer_replies
  for update to authenticated
  using (workshop_id in (select private.my_workshop_ids())
         and (select private.my_role(workshop_id)) in ('owner','manager','service_adviser'))
  with check (workshop_id in (select private.my_workshop_ids())
              and (select private.my_role(workshop_id)) in ('owner','manager','service_adviser')
              and (reviewed_by is null or reviewed_by = (select auth.uid())));

-- customers and consents
-- Migration 0002: customers, consents (append-only), current_consents view.

-- ---------------------------------------------------------------------------
-- customers
-- ---------------------------------------------------------------------------
create table public.customers (
  id                uuid primary key default gen_random_uuid(),
  workshop_id       uuid not null references public.workshops(id),
  full_name         text not null,
  phone_e164        text check (phone_e164 ~ '^\+[1-9]\d{7,14}$'),
  whatsapp_e164     text check (whatsapp_e164 ~ '^\+[1-9]\d{7,14}$'),
  email             text,
  address           text,
  customer_type     text,
  preferred_channel text,
  notes             text,
  created_at        timestamptz not null default now(),
  -- Lets child tables foreign-key to (workshop_id, customer_id).
  constraint customers_workshop_id_id_key unique (workshop_id, id)
);

-- Duplicate phone numbers are allowed (families share phones); this is a lookup index only.
create index customers_workshop_phone_idx on public.customers (workshop_id, phone_e164);

alter table public.customers enable row level security;

create trigger customers_block_workshop_id_change
  before update on public.customers
  for each row execute function private.block_workshop_id_change();

-- No DELETE grant to any role. UPDATE never covers id, workshop_id or created_at.
grant select, insert on public.customers to authenticated;
grant update (full_name, phone_e164, whatsapp_e164, email, address, customer_type, preferred_channel, notes)
  on public.customers to authenticated;

create policy "customers_select_staff" on public.customers
  for select to authenticated
  using (workshop_id in (select private.my_workshop_ids())
         and (select private.my_role(workshop_id)) in ('owner','manager','service_adviser'));

create policy "customers_insert_staff" on public.customers
  for insert to authenticated
  with check (workshop_id in (select private.my_workshop_ids())
              and (select private.my_role(workshop_id)) in ('owner','manager','service_adviser'));

create policy "customers_update_staff" on public.customers
  for update to authenticated
  using (workshop_id in (select private.my_workshop_ids())
         and (select private.my_role(workshop_id)) in ('owner','manager','service_adviser'))
  with check (workshop_id in (select private.my_workshop_ids())
              and (select private.my_role(workshop_id)) in ('owner','manager','service_adviser'));

-- ---------------------------------------------------------------------------
-- consents (append-only)
-- ---------------------------------------------------------------------------
create table public.consents (
  id          uuid primary key default gen_random_uuid(),
  seq         bigint generated always as identity,
  workshop_id uuid not null,
  customer_id uuid not null,
  channel     text not null,
  purpose     text not null check (purpose in ('service_reminders','marketing')),
  status      text not null check (status in ('given','withdrawn')),
  captured_at timestamptz not null default now(),
  -- No check constraint on captured_by: seed.sql and service_role have no signed-in user.
  -- The "must equal the caller" rule lives in the INSERT policy below.
  captured_by text not null default auth.uid(),
  source      text,
  constraint consents_customer_fk foreign key (workshop_id, customer_id)
    references public.customers (workshop_id, id)
);

create index consents_customer_idx on public.consents (workshop_id, customer_id, channel, purpose, captured_at desc, seq desc);

alter table public.consents enable row level security;

create trigger consents_block_workshop_id_change
  before update on public.consents
  for each row execute function private.block_workshop_id_change();

-- No UPDATE or DELETE grant. captured_at, id and seq are not insertable by clients (no backdating).
grant select on public.consents to authenticated;
grant insert (workshop_id, customer_id, channel, purpose, status, captured_by, source)
  on public.consents to authenticated;

create policy "consents_select_staff" on public.consents
  for select to authenticated
  using (workshop_id in (select private.my_workshop_ids())
         and (select private.my_role(workshop_id)) in ('owner','manager','service_adviser'));

create policy "consents_insert_staff" on public.consents
  for insert to authenticated
  with check (workshop_id in (select private.my_workshop_ids())
              and (select private.my_role(workshop_id)) in ('owner','manager','service_adviser')
              and captured_by = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- current_consents: latest row per (customer, channel, purpose); seq breaks ties.
-- security_invoker so the caller's RLS on consents applies.
-- ---------------------------------------------------------------------------
create view public.current_consents with (security_invoker = true) as
select distinct on (customer_id, channel, purpose) *
from public.consents
order by customer_id, channel, purpose, captured_at desc, seq desc;

grant select on public.current_consents to authenticated;

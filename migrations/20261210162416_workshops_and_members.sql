-- workshops and members
-- Migration 0001: workshops, workshop_members, access helper functions,
-- last-owner and workshop_id-immutability triggers, and create_workshop().

-- ---------------------------------------------------------------------------
-- private schema: not served by the Data API
-- ---------------------------------------------------------------------------
create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated;

-- ---------------------------------------------------------------------------
-- workshops
-- ---------------------------------------------------------------------------
create table public.workshops (
  id                 uuid primary key default gen_random_uuid(),
  name               text not null check (btrim(name) <> ''),
  city               text,
  whatsapp_number    text check (whatsapp_number ~ '^\+[1-9]\d{7,14}$'),
  default_km_per_day integer not null default 30 check (default_km_per_day > 0),
  created_at         timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- workshop_members
-- ---------------------------------------------------------------------------
create table public.workshop_members (
  workshop_id uuid not null references public.workshops(id) on delete cascade,
  user_id     text not null references auth."user"(id) on delete cascade,
  role        text not null check (role in ('owner','manager','service_adviser','mechanic')),
  created_at  timestamptz not null default now(),
  primary key (workshop_id, user_id)
);

-- Lookups by user (the helper functions filter on user_id).
create index workshop_members_user_idx on public.workshop_members (user_id);

alter table public.workshops enable row level security;
alter table public.workshop_members enable row level security;

-- ---------------------------------------------------------------------------
-- Helper functions (SECURITY DEFINER so they can read workshop_members without
-- recursing into its own RLS policies)
-- ---------------------------------------------------------------------------
create or replace function private.my_workshop_ids()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select m.workshop_id
  from public.workshop_members m
  where m.user_id = (select auth.uid())
$$;

create or replace function private.my_role(p_workshop_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select m.role
  from public.workshop_members m
  where m.workshop_id = p_workshop_id
    and m.user_id = (select auth.uid())
$$;

revoke all on function private.my_workshop_ids() from public;
revoke all on function private.my_role(uuid) from public;
grant execute on function private.my_workshop_ids() to authenticated;
grant execute on function private.my_role(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Trigger functions
-- ---------------------------------------------------------------------------

-- A workshop must always keep at least one owner. Needs to see sibling rows,
-- so it is SECURITY DEFINER (RLS must not hide the other owners from it).
create or replace function private.check_last_owner()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_removing_owner boolean;
begin
  -- Only a row that currently holds the owner role can be "the last owner".
  if old.role <> 'owner' then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;

  v_removing_owner := tg_op = 'DELETE'
    or new.role <> 'owner'
    or new.workshop_id is distinct from old.workshop_id
    or new.user_id is distinct from old.user_id;

  if not v_removing_owner then
    return new;
  end if;

  -- The whole workshop is being deleted (ON DELETE CASCADE): nothing to protect.
  if not exists (select 1 from public.workshops w where w.id = old.workshop_id) then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;

  -- Lock the other owners so two concurrent removals cannot both succeed.
  perform 1
  from public.workshop_members m
  where m.workshop_id = old.workshop_id
    and m.role = 'owner'
    and m.user_id <> old.user_id
  for update;

  if not found then
    raise exception 'A workshop must keep at least one owner. Make someone else an owner before removing this one.'
      using errcode = 'P0001';
  end if;

  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

-- workshop_id can never change on a row, for any role (including service_role).
create or replace function private.block_workshop_id_change()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.workshop_id is distinct from old.workshop_id then
    raise exception 'workshop_id cannot be changed once a row is created.'
      using errcode = 'P0001';
  end if;
  return new;
end;
$$;

revoke all on function private.check_last_owner() from public;
revoke all on function private.block_workshop_id_change() from public;

create trigger workshop_members_block_workshop_id_change
  before update on public.workshop_members
  for each row execute function private.block_workshop_id_change();

create trigger workshop_members_check_last_owner
  before update or delete on public.workshop_members
  for each row execute function private.check_last_owner();

-- ---------------------------------------------------------------------------
-- Grants (column-level UPDATE; never id, workshop_id, user_id or created_at)
-- ---------------------------------------------------------------------------
grant select on public.workshops to authenticated;
grant update (name, city, whatsapp_number, default_km_per_day)
  on public.workshops to authenticated;

grant select on public.workshop_members to authenticated;
grant insert (workshop_id, user_id, role) on public.workshop_members to authenticated;
grant update (role) on public.workshop_members to authenticated;

-- ---------------------------------------------------------------------------
-- Policies: workshops
-- ---------------------------------------------------------------------------
create policy "workshops_select_members" on public.workshops
  for select to authenticated
  using (id in (select private.my_workshop_ids()));

create policy "workshops_update_owner_manager" on public.workshops
  for update to authenticated
  using (id in (select private.my_workshop_ids())
         and (select private.my_role(id)) in ('owner','manager'))
  with check (id in (select private.my_workshop_ids())
              and (select private.my_role(id)) in ('owner','manager'));

-- ---------------------------------------------------------------------------
-- Policies: workshop_members
-- owner/manager see every member of their workshop; everyone else sees only
-- their own row.
-- ---------------------------------------------------------------------------
create policy "workshop_members_select" on public.workshop_members
  for select to authenticated
  using (user_id = (select auth.uid())
         or (workshop_id in (select private.my_workshop_ids())
             and (select private.my_role(workshop_id)) in ('owner','manager')));

-- Owner may add/change any row. Manager may only add/change rows whose role is
-- not 'owner': USING checks the existing row, WITH CHECK checks the new row.
-- This stops a manager creating owners, promoting anyone (self included), or
-- changing an existing owner's row.
create policy "workshop_members_insert_owner_manager" on public.workshop_members
  for insert to authenticated
  with check (workshop_id in (select private.my_workshop_ids())
              and ((select private.my_role(workshop_id)) = 'owner'
                   or ((select private.my_role(workshop_id)) = 'manager' and role <> 'owner')));

create policy "workshop_members_update_owner_manager" on public.workshop_members
  for update to authenticated
  using (workshop_id in (select private.my_workshop_ids())
         and ((select private.my_role(workshop_id)) = 'owner'
              or ((select private.my_role(workshop_id)) = 'manager' and role <> 'owner')))
  with check (workshop_id in (select private.my_workshop_ids())
              and ((select private.my_role(workshop_id)) = 'owner'
                   or ((select private.my_role(workshop_id)) = 'manager' and role <> 'owner')));

-- ---------------------------------------------------------------------------
-- create_workshop(name, city): the only way to make the first workshop and the
-- first owner row. One function body = one transaction = atomic.
-- ---------------------------------------------------------------------------
create or replace function public.create_workshop(name text, city text default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid         text := auth.uid();
  v_workshop_id uuid;
begin
  if v_uid is null then
    raise exception 'You must be signed in to create a workshop.'
      using errcode = 'P0001';
  end if;

  -- btrim only strips spaces, so also reject tabs, newlines and other whitespace.
  if create_workshop.name is null
     or btrim(create_workshop.name) = ''
     or create_workshop.name ~ '^[[:space:]]*$' then
    raise exception 'Please enter a workshop name.'
      using errcode = 'P0001';
  end if;

  insert into public.workshops (name, city, default_km_per_day)
  values (create_workshop.name, create_workshop.city, 30)
  returning id into v_workshop_id;

  insert into public.workshop_members (workshop_id, user_id, role)
  values (v_workshop_id, v_uid, 'owner');

  return v_workshop_id;
end;
$$;

revoke all on function public.create_workshop(text, text) from public;
grant execute on function public.create_workshop(text, text) to authenticated;

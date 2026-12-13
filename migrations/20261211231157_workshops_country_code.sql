-- Spec 2: workshops.country_code (ISO 3166-1 alpha-2) for the phone normaliser.
alter table public.workshops
  add column country_code text not null default 'NG'
    check (country_code ~ '^[A-Z]{2}$');

comment on column public.workshops.country_code is
  'ISO 3166-1 alpha-2 country code used by the app''s phone normaliser. Default NG (Nigeria).';

-- Widen the owner/manager column-level UPDATE grant (never id or created_at).
-- Row access is still limited by the existing "workshops_update_owner_manager" policy.
grant update (name, city, whatsapp_number, default_km_per_day, country_code)
  on public.workshops to authenticated;

-- seed.sql: fictional demo data for Nineties Auto Care (local and preview).
--
-- PREREQUISITE: the demo sign-in users must exist BEFORE running
-- `aws amplifygen3 local backend seed`. SQL cannot set passwords, so create each
-- one first (the CLI prompts for a password; never put passwords in this file):
--   aws amplifygen3 local backend user create --email owner@example.com
--   aws amplifygen3 local backend user create --email manager@example.com
--   aws amplifygen3 local backend user create --email adviser@example.com
--   aws amplifygen3 local backend user create --email mechanic@example.com
--   aws amplifygen3 local backend user create --email owner-b@example.com
-- If a user does not exist yet, its workshop_members row is simply skipped (0 rows,
-- no error). Create the user, then run the seed again to add the membership.
--
-- IDEMPOTENT: every row has a fixed UUID (or its natural primary key) and every
-- insert uses ON CONFLICT DO NOTHING, so running this file twice adds nothing.
-- It runs with no signed-in user (auth.uid() is null), so captured_by and
-- confirmed_by are set explicitly to 'system'.
--
-- ALL DATA IS FICTIONAL: phones are +2348000000xxx, emails end @example.com,
-- plates start DEM. No real customer data belongs in this file.

-- Workshops
insert into public.workshops (id, name, city, whatsapp_number, default_km_per_day) values
  ('a0000000-0000-4000-8000-000000000001', 'Nineties Auto Care', 'Lagos', '+2348000000090', 30),
  ('b0000000-0000-4000-8000-000000000001', 'Demo Motors Ikeja', 'Lagos', '+2348000000091', 30)
on conflict (id) do nothing;

-- Members (linked by sign-in email; inserts nothing if the user does not exist yet)
insert into public.workshop_members (workshop_id, user_id, role)
  select 'a0000000-0000-4000-8000-000000000001', id, 'owner' from auth."user" where email = 'owner@example.com'
on conflict (workshop_id, user_id) do nothing;
insert into public.workshop_members (workshop_id, user_id, role)
  select 'a0000000-0000-4000-8000-000000000001', id, 'manager' from auth."user" where email = 'manager@example.com'
on conflict (workshop_id, user_id) do nothing;
insert into public.workshop_members (workshop_id, user_id, role)
  select 'a0000000-0000-4000-8000-000000000001', id, 'service_adviser' from auth."user" where email = 'adviser@example.com'
on conflict (workshop_id, user_id) do nothing;
insert into public.workshop_members (workshop_id, user_id, role)
  select 'a0000000-0000-4000-8000-000000000001', id, 'mechanic' from auth."user" where email = 'mechanic@example.com'
on conflict (workshop_id, user_id) do nothing;
insert into public.workshop_members (workshop_id, user_id, role)
  select 'b0000000-0000-4000-8000-000000000001', id, 'owner' from auth."user" where email = 'owner-b@example.com'
on conflict (workshop_id, user_id) do nothing;

-- Workshop A customers (Ibrahim Musa and Funke Williams deliberately share a phone number)
insert into public.customers (id, workshop_id, full_name, phone_e164, whatsapp_e164, email, customer_type, preferred_channel) values
  ('c0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'Adebayo Okonkwo', '+2348000000001', '+2348000000001', 'adebayo.okonkwo@example.com', 'private', 'whatsapp'),
  ('c0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001', 'Chiamaka Eze', '+2348000000002', '+2348000000002', 'chiamaka.eze@example.com', 'private', 'whatsapp'),
  ('c0000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000001', 'Tayo Balogun', '+2348000000003', '+2348000000003', null, 'private', 'whatsapp'),
  ('c0000000-0000-4000-8000-000000000004', 'a0000000-0000-4000-8000-000000000001', 'Ngozi Adeyemi', '+2348000000004', '+2348000000004', 'ngozi.adeyemi@example.com', 'private', 'whatsapp'),
  ('c0000000-0000-4000-8000-000000000005', 'a0000000-0000-4000-8000-000000000001', 'Ibrahim Musa', '+2348000000005', '+2348000000005', null, 'fleet', 'whatsapp'),
  ('c0000000-0000-4000-8000-000000000006', 'a0000000-0000-4000-8000-000000000001', 'Funke Williams', '+2348000000005', '+2348000000005', 'funke.williams@example.com', 'private', 'whatsapp'),
  ('c0000000-0000-4000-8000-000000000007', 'a0000000-0000-4000-8000-000000000001', 'Emeka Obi', '+2348000000007', '+2348000000007', null, 'ride_hailing', 'whatsapp')
on conflict (id) do nothing;

-- Workshop B customers
insert into public.customers (id, workshop_id, full_name, phone_e164, whatsapp_e164, email, customer_type, preferred_channel) values
  ('c0000000-0000-4000-8000-000000000101', 'b0000000-0000-4000-8000-000000000001', 'Kemi Adewale', '+2348000000011', '+2348000000011', 'kemi.adewale@example.com', 'private', 'whatsapp'),
  ('c0000000-0000-4000-8000-000000000102', 'b0000000-0000-4000-8000-000000000001', 'Segun Lawal', '+2348000000012', '+2348000000012', null, 'private', 'whatsapp')
on conflict (id) do nothing;

-- Consents (append-only: Tayo gave consent, then withdrew; Ngozi and Emeka have no consent row)
insert into public.consents (id, workshop_id, customer_id, channel, purpose, status, captured_at, captured_by, source) values
  ('d0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000001', 'whatsapp', 'service_reminders', 'given', '2026-01-10 09:00+00', 'system', 'seed'),
  ('d0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000002', 'whatsapp', 'service_reminders', 'given', '2026-01-12 10:30+00', 'system', 'seed'),
  ('d0000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000003', 'whatsapp', 'service_reminders', 'given', '2026-01-15 11:00+00', 'system', 'seed'),
  ('d0000000-0000-4000-8000-000000000004', 'a0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000003', 'whatsapp', 'service_reminders', 'withdrawn', '2026-03-02 14:20+00', 'system', 'seed'),
  ('d0000000-0000-4000-8000-000000000005', 'a0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000005', 'whatsapp', 'service_reminders', 'given', '2026-02-01 08:45+00', 'system', 'seed'),
  ('d0000000-0000-4000-8000-000000000006', 'a0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000006', 'whatsapp', 'service_reminders', 'given', '2026-02-03 16:10+00', 'system', 'seed')
on conflict (id) do nothing;

-- Workshop A vehicles
insert into public.vehicles (id, workshop_id, customer_id, make, model, year, vehicle_use, plate_normalised, fuel_type, current_mileage, mileage_updated_at, km_per_day, km_per_day_source) values
  ('e0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000001', 'Orbit', 'Saloon One', 2012, 'private', 'DEM101AA', 'petrol', 82000, '2026-04-01 09:00+00', 30, 'default'),
  ('e0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000001', 'Vanta', 'Saloon Two', 2010, 'private', 'DEM102AA', 'petrol', 140500, '2026-04-01 09:00+00', 30, 'default'),
  ('e0000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000002', 'Orbit', 'Hatch Two', 2015, 'private', 'DEM103BB', 'petrol', 64000, '2026-04-01 09:00+00', 30, 'default'),
  ('e0000000-0000-4000-8000-000000000004', 'a0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000003', 'Zenith', 'Estate Three', 2011, 'private', 'DEM104BB', 'petrol', 120300, '2026-04-01 09:00+00', 30, 'default'),
  ('e0000000-0000-4000-8000-000000000005', 'a0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000004', 'Nimbus', 'Hatch One', 2018, 'private', 'DEM105CC', 'petrol', 45200, '2026-04-01 09:00+00', 30, 'default'),
  ('e0000000-0000-4000-8000-000000000006', 'a0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000005', 'Orbit', 'Van One', 2014, 'fleet', 'DEM106CC', 'petrol', 210000, '2026-04-01 09:00+00', 30, 'default'),
  ('e0000000-0000-4000-8000-000000000007', 'a0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000006', 'Quill', 'Crossover One', 2017, 'private', 'DEM107DD', 'petrol', 72800, '2026-04-01 09:00+00', 30, 'default'),
  ('e0000000-0000-4000-8000-000000000008', 'a0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000007', 'Orbit', 'Hatch Two', 2013, 'ride_hailing', 'DEM108DD', 'petrol', 198400, '2026-04-01 09:00+00', 30, 'default')
on conflict (id) do nothing;

-- Workshop B vehicles
insert into public.vehicles (id, workshop_id, customer_id, make, model, year, vehicle_use, plate_normalised, fuel_type, current_mileage, mileage_updated_at, km_per_day, km_per_day_source) values
  ('e0000000-0000-4000-8000-000000000101', 'b0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000101', 'Vanta', 'Saloon Three', 2016, 'private', 'DEM901XX', 'petrol', 58000, '2026-04-01 09:00+00', 30, 'default'),
  ('e0000000-0000-4000-8000-000000000102', 'b0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000102', 'Pelham', 'Hatch Three', 2014, 'private', 'DEM902XX', 'petrol', 91000, '2026-04-01 09:00+00', 30, 'default')
on conflict (id) do nothing;

-- Odometer readings
insert into public.odometer_readings (id, workshop_id, vehicle_id, reading_km, read_at, source, confirmed_by) values
  ('f0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'e0000000-0000-4000-8000-000000000001', 81000, '2026-02-10 10:00+00', 'service_visit', 'system'),
  ('f0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001', 'e0000000-0000-4000-8000-000000000001', 82000, '2026-04-01 10:00+00', 'staff', 'system'),
  ('f0000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000001', 'e0000000-0000-4000-8000-000000000002', 139000, '2026-02-14 10:00+00', 'service_visit', 'system'),
  ('f0000000-0000-4000-8000-000000000004', 'a0000000-0000-4000-8000-000000000001', 'e0000000-0000-4000-8000-000000000003', 63000, '2026-02-20 10:00+00', 'service_visit', 'system'),
  ('f0000000-0000-4000-8000-000000000005', 'a0000000-0000-4000-8000-000000000001', 'e0000000-0000-4000-8000-000000000003', 64000, '2026-04-01 10:00+00', 'customer_reply', 'system'),
  ('f0000000-0000-4000-8000-000000000006', 'a0000000-0000-4000-8000-000000000001', 'e0000000-0000-4000-8000-000000000004', 119800, '2026-01-25 10:00+00', 'service_visit', 'system'),
  ('f0000000-0000-4000-8000-000000000007', 'a0000000-0000-4000-8000-000000000001', 'e0000000-0000-4000-8000-000000000005', 45200, '2026-03-05 10:00+00', 'service_visit', 'system'),
  ('f0000000-0000-4000-8000-000000000008', 'a0000000-0000-4000-8000-000000000001', 'e0000000-0000-4000-8000-000000000006', 209000, '2026-03-10 10:00+00', 'service_visit', 'system'),
  ('f0000000-0000-4000-8000-000000000009', 'a0000000-0000-4000-8000-000000000001', 'e0000000-0000-4000-8000-000000000007', 72800, '2026-03-18 10:00+00', 'staff', 'system'),
  ('f0000000-0000-4000-8000-000000000010', 'a0000000-0000-4000-8000-000000000001', 'e0000000-0000-4000-8000-000000000008', 198400, '2026-03-22 10:00+00', 'service_visit', 'system')
on conflict (id) do nothing;

-- Service records (next_due_date / next_due_mileage are generated columns)
insert into public.service_records (id, workshop_id, vehicle_id, last_service_date, service_interval_days, last_service_mileage, mileage_interval, service_type, technician, status, notes, warranty_period_days) values
  ('50010000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'e0000000-0000-4000-8000-000000000001', '2026-02-10', 180, 81000, 5000, 'Oil and filter change', 'Chinedu Nwosu', 'completed', 'Demo record', 90),
  ('50020000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'e0000000-0000-4000-8000-000000000002', '2026-02-14', 180, 139000, 5000, 'Full service', 'Chinedu Nwosu', 'completed', 'Demo record', null),
  ('50030000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'e0000000-0000-4000-8000-000000000003', '2026-02-20', 180, 63000, 5000, 'Oil and filter change', 'Bola Adeniran', 'completed', 'Demo record', null),
  ('50040000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'e0000000-0000-4000-8000-000000000004', '2026-01-25', 180, 119800, 5000, 'Brake pads replacement', 'Bola Adeniran', 'completed', 'Demo record', 180),
  ('50050000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'e0000000-0000-4000-8000-000000000005', '2026-03-05', 180, 45200, 5000, 'Oil and filter change', 'Chinedu Nwosu', 'completed', 'Demo record', null),
  ('50060000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'e0000000-0000-4000-8000-000000000006', '2026-03-10', 90, 209000, 5000, 'Full service', 'Bola Adeniran', 'completed', 'Demo record', null),
  ('50070000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'e0000000-0000-4000-8000-000000000007', '2026-03-18', 180, 72800, 5000, 'Air filter and plugs', 'Chinedu Nwosu', 'completed', 'Demo record', null),
  ('50080000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'e0000000-0000-4000-8000-000000000008', '2026-03-22', 90, 198400, 5000, 'Oil and filter change', 'Bola Adeniran', 'completed', 'Demo record', null)
on conflict (id) do nothing;

-- Workshop B service records
insert into public.service_records (id, workshop_id, vehicle_id, last_service_date, service_interval_days, last_service_mileage, mileage_interval, service_type, technician, status, notes) values
  ('51010000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000001', 'e0000000-0000-4000-8000-000000000101', '2026-03-01', 180, 57000, 5000, 'Oil and filter change', 'Demo Technician', 'completed', 'Demo record'),
  ('51020000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000001', 'e0000000-0000-4000-8000-000000000102', '2026-03-08', 180, 90000, 5000, 'Full service', 'Demo Technician', 'completed', 'Demo record')
on conflict (id) do nothing;

-- Service costs (one per Workshop A record, naira)
insert into public.service_costs (id, workshop_id, service_record_id, labour_cost, total_cost, invoice_reference) values
  ('a0000001-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001', '50010000-0000-4000-8000-000000000001', 8000, 25000, 'DEMO-INV-001'),
  ('a0000002-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001', '50020000-0000-4000-8000-000000000001', 20000, 85000, 'DEMO-INV-002'),
  ('a0000003-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001', '50030000-0000-4000-8000-000000000001', 8000, 24000, 'DEMO-INV-003'),
  ('a0000004-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001', '50040000-0000-4000-8000-000000000001', 15000, 70000, 'DEMO-INV-004'),
  ('a0000005-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001', '50050000-0000-4000-8000-000000000001', 8000, 22000, 'DEMO-INV-005'),
  ('a0000006-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001', '50060000-0000-4000-8000-000000000001', 25000, 120000, 'DEMO-INV-006'),
  ('a0000007-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001', '50070000-0000-4000-8000-000000000001', 10000, 38000, 'DEMO-INV-007'),
  ('a0000008-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001', '50080000-0000-4000-8000-000000000001', 8000, 26000, 'DEMO-INV-008')
on conflict (id) do nothing;

-- Reminders (no consent-withdrawn customer gets a live reminder; Tayo's is opted_out)
insert into public.reminders (id, workshop_id, vehicle_id, service_record_id, trigger, lead_days, due_on, status, channel, sent_at, booked_for) values
  ('70010000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'e0000000-0000-4000-8000-000000000001', '50010000-0000-4000-8000-000000000001', 'date', 30, '2026-08-09', 'booked', 'whatsapp', '2026-07-10 09:00+00', '2026-08-05 10:00+00'),
  ('70020000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'e0000000-0000-4000-8000-000000000002', '50020000-0000-4000-8000-000000000001', 'date', 14, '2026-08-13', 'sent', 'whatsapp', '2026-07-30 09:00+00', null),
  ('70030000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'e0000000-0000-4000-8000-000000000003', '50030000-0000-4000-8000-000000000001', 'date', 7, '2026-08-19', 'replied', 'whatsapp', '2026-08-12 09:00+00', null),
  ('70040000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'e0000000-0000-4000-8000-000000000004', '50040000-0000-4000-8000-000000000001', 'date', 30, '2026-07-24', 'opted_out', 'whatsapp', '2026-06-24 09:00+00', null),
  ('70050000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'e0000000-0000-4000-8000-000000000006', '50060000-0000-4000-8000-000000000001', 'mileage', 0, '2026-06-08', 'queued', null, null, null),
  ('70060000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'e0000000-0000-4000-8000-000000000007', '50070000-0000-4000-8000-000000000001', 'date', 14, '2026-09-14', 'delivered', 'whatsapp', '2026-08-31 09:00+00', null)
on conflict (id) do nothing;

-- Customer replies (message text is fictional)
insert into public.customer_replies (id, workshop_id, reminder_id, reply_text, capture_method, ai_category, ai_confidence, ai_reason, needs_callback) values
  ('e0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', '70030000-0000-4000-8000-000000000001', 'Yes please, can I come Saturday morning?', 'paste', 'book', 0.95, 'Customer asks for a Saturday slot.', false),
  ('e0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001', '70040000-0000-4000-8000-000000000001', 'Please stop sending me messages.', 'paste', 'stop', 0.98, 'Customer asks to stop messages.', false),
  ('e0000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000001', '70060000-0000-4000-8000-000000000001', 'Who is this please?', 'share', 'other', 0.60, 'Message does not match a known intent.', true)
on conflict (id) do nothing;

-- Vehicle passports (one active, one inactive; tokens are fictional)
insert into public.vehicle_passports (vehicle_id, workshop_id, public_token, active) values
  ('e0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'demo0000000000000000000000000001', true),
  ('e0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001', 'demo0000000000000000000000000002', false)
on conflict do nothing;

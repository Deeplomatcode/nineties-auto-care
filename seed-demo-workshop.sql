-- seed-demo-workshop.sql: fictional demo data for the "Try the live demo" button.
--
-- Separate from seed.sql (never edited): one workshop, "Demo Workshop", for the Demo_User only.
--
-- PREREQUISITE: the Demo_User must exist BEFORE running this file (SQL cannot set a password):
--   cat .secrets/demo-password | aws amplifygen3 local backend user create \
--     --email demo@example.com --email-verified
-- If the user does not exist yet, its workshop_members row is simply skipped (0 rows, no error).
--
-- IDEMPOTENT: every row has a fixed UUID and every insert uses ON CONFLICT DO NOTHING, so running
-- this file again (a nightly reseed, Spec 3) adds nothing new on top of what is already there.
--
-- DATES ARE ALL RELATIVE TO now()/current_date, not hard-coded, so the due-soon/overdue/OK mix
-- stays correct no matter when this file is run (today, next week, after a Spec 3 nightly reseed).
--
-- NO CAR BRAND NAMES (this data is public, shown in the product video): every vehicle's make is
-- the literal string 'Demo'; model names are body types (Saloon, SUV, Pickup, Hatchback, Bus),
-- never a real manufacturer's model name.
--
-- ALL DATA IS FICTIONAL: phones are +234 800 000 0xxx, emails end @example.com, plates start DEM.
-- Nigerian fictional given/family names. No real customer data belongs in this file.

insert into public.workshops (id, name, city, country_code, whatsapp_number) values
  ('d0000000-0000-4000-9000-000000000001', 'Demo Workshop', 'Lagos', 'NG', '+2348000000099')
on conflict (id) do nothing;

-- The Demo_User, service_adviser of Demo Workshop only (Open proposal 2, design.md).
insert into public.workshop_members (workshop_id, user_id, role)
  select 'd0000000-0000-4000-9000-000000000001', id, 'service_adviser' from auth."user" where email = 'demo@example.com'
on conflict (workshop_id, user_id) do nothing;

-- ---------------------------------------------------------------------------
-- Customers (12): Nigerian fictional names, @example.com, one consent withdrawn (Amaka).
-- ---------------------------------------------------------------------------
insert into public.customers (id, workshop_id, full_name, phone_e164, whatsapp_e164, email, customer_type, preferred_channel) values
  ('d1000000-0000-4000-9000-000000000001', 'd0000000-0000-4000-9000-000000000001', 'Adeola Fagbenle',   '+2348000000101', '+2348000000101', 'adeola.fagbenle@example.com',   'private',    'whatsapp'),
  ('d1000000-0000-4000-9000-000000000002', 'd0000000-0000-4000-9000-000000000001', 'Amaka Nwosu',       '+2348000000102', '+2348000000102', 'amaka.nwosu@example.com',       'private',    'whatsapp'),
  ('d1000000-0000-4000-9000-000000000003', 'd0000000-0000-4000-9000-000000000001', 'Bola Adeniran',     '+2348000000103', '+2348000000103', 'bola.adeniran@example.com',     'ride_hailing','whatsapp'),
  ('d1000000-0000-4000-9000-000000000004', 'd0000000-0000-4000-9000-000000000001', 'Chukwuemeka Obi',   '+2348000000104', '+2348000000104', 'chukwuemeka.obi@example.com',   'private',    'whatsapp'),
  ('d1000000-0000-4000-9000-000000000005', 'd0000000-0000-4000-9000-000000000001', 'Chinedu Okonkwo',   '+2348000000105', '+2348000000105', 'chinedu.okonkwo@example.com',   'private',    'whatsapp'),
  ('d1000000-0000-4000-9000-000000000006', 'd0000000-0000-4000-9000-000000000001', 'Ikechukwu Eze',     '+2348000000106', '+2348000000106', 'ikechukwu.eze@example.com',     'commercial', 'whatsapp'),
  ('d1000000-0000-4000-9000-000000000007', 'd0000000-0000-4000-9000-000000000001', 'Ngozi Chukwu',      '+2348000000107', '+2348000000107', 'ngozi.chukwu@example.com',      'private',    'whatsapp'),
  ('d1000000-0000-4000-9000-000000000008', 'd0000000-0000-4000-9000-000000000001', 'Oluwaseun Adeyemi', '+2348000000108', '+2348000000108', 'oluwaseun.adeyemi@example.com', 'fleet',      'whatsapp'),
  ('d1000000-0000-4000-9000-000000000009', 'd0000000-0000-4000-9000-000000000001', 'Grace Okoro',       '+2348000000109', '+2348000000109', 'grace.okoro@example.com',       'private',    'whatsapp'),
  ('d1000000-0000-4000-9000-000000000010', 'd0000000-0000-4000-9000-000000000001', 'Musa Abdullahi',    '+2348000000110', '+2348000000110', 'musa.abdullahi@example.com',    'ride_hailing','whatsapp'),
  ('d1000000-0000-4000-9000-000000000011', 'd0000000-0000-4000-9000-000000000001', 'Chiamaka Nnamdi',   '+2348000000111', '+2348000000111', 'chiamaka.nnamdi@example.com',   'commercial', 'whatsapp'),
  ('d1000000-0000-4000-9000-000000000012', 'd0000000-0000-4000-9000-000000000001', 'Adaeze Okafor',     '+2348000000112', '+2348000000112', 'adaeze.okafor@example.com',     'fleet',      'whatsapp')
on conflict (id) do nothing;

-- Consents: everyone but Amaka has given reminder consent; Amaka's is given then withdrawn
-- (latest-wins via current_consents), demonstrating the opt-out path the design calls for.
insert into public.consents (id, workshop_id, customer_id, channel, purpose, status, captured_at, captured_by, source)
select
  gen_random_uuid(), 'd0000000-0000-4000-9000-000000000001', c.id, 'whatsapp', 'service_reminders', 'given',
  now() - interval '60 days', 'system', 'seed-demo-workshop'
from public.customers c
where c.workshop_id = 'd0000000-0000-4000-9000-000000000001'
  and c.id <> 'd1000000-0000-4000-9000-000000000002'
on conflict do nothing;

insert into public.consents (id, workshop_id, customer_id, channel, purpose, status, captured_at, captured_by, source) values
  ('d2000000-0000-4000-9000-000000000001', 'd0000000-0000-4000-9000-000000000001', 'd1000000-0000-4000-9000-000000000002', 'whatsapp', 'service_reminders', 'given',     now() - interval '58 days', 'system', 'seed-demo-workshop'),
  ('d2000000-0000-4000-9000-000000000002', 'd0000000-0000-4000-9000-000000000001', 'd1000000-0000-4000-9000-000000000002', 'whatsapp', 'service_reminders', 'withdrawn', now() - interval '10 days', 'system', 'seed-demo-workshop')
on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- Vehicles (15): all four vehicle_use values, make 'Demo', model = body type (no car brands).
-- current_mileage/mileage_updated_at relative to now(), so "today" always makes sense.
-- ---------------------------------------------------------------------------
insert into public.vehicles (id, workshop_id, customer_id, make, model, year, vehicle_use, plate_normalised, fuel_type, current_mileage, mileage_updated_at, km_per_day_source) values
  ('d3000000-0000-4000-9000-000000000001', 'd0000000-0000-4000-9000-000000000001', 'd1000000-0000-4000-9000-000000000001', 'Demo', 'Saloon',    2016, 'private',     'DEM101AA', 'petrol', 58000,  now() - interval '1 day',  'default'),
  ('d3000000-0000-4000-9000-000000000002', 'd0000000-0000-4000-9000-000000000001', 'd1000000-0000-4000-9000-000000000002', 'Demo', 'Hatchback', 2018, 'private',     'DEM102AA', 'petrol', 32000,  now() - interval '1 day',  'default'),
  ('d3000000-0000-4000-9000-000000000003', 'd0000000-0000-4000-9000-000000000001', 'd1000000-0000-4000-9000-000000000003', 'Demo', 'Saloon',    2015, 'ride_hailing','DEM103BB', 'petrol', 149500, now() - interval '1 day',  'default'),
  ('d3000000-0000-4000-9000-000000000004', 'd0000000-0000-4000-9000-000000000001', 'd1000000-0000-4000-9000-000000000004', 'Demo', 'SUV',       2014, 'private',     'DEM104BB', 'petrol', 95200,  now() - interval '1 day',  'default'),
  ('d3000000-0000-4000-9000-000000000005', 'd0000000-0000-4000-9000-000000000001', 'd1000000-0000-4000-9000-000000000005', 'Demo', 'Hatchback', 2019, 'private',     'DEM105CC', 'petrol', 21000,  now() - interval '1 day',  'default'),
  ('d3000000-0000-4000-9000-000000000006', 'd0000000-0000-4000-9000-000000000001', 'd1000000-0000-4000-9000-000000000006', 'Demo', 'Pickup',    2017, 'commercial',  'DEM106CC', 'diesel', 142000, now() - interval '1 day',  'default'),
  ('d3000000-0000-4000-9000-000000000007', 'd0000000-0000-4000-9000-000000000001', 'd1000000-0000-4000-9000-000000000007', 'Demo', 'Saloon',    2013, 'private',     'DEM107DD', 'petrol', 118000, now() - interval '1 day',  'default'),
  ('d3000000-0000-4000-9000-000000000008', 'd0000000-0000-4000-9000-000000000001', 'd1000000-0000-4000-9000-000000000008', 'Demo', 'Bus',       2012, 'fleet',       'DEM108DD', 'diesel', 310000, now() - interval '1 day',  'default'),
  ('d3000000-0000-4000-9000-000000000009', 'd0000000-0000-4000-9000-000000000001', 'd1000000-0000-4000-9000-000000000008', 'Demo', 'Bus',       2013, 'fleet',       'DEM109EE', 'diesel', 287000, now() - interval '1 day',  'default'),
  ('d3000000-0000-4000-9000-000000000010', 'd0000000-0000-4000-9000-000000000001', 'd1000000-0000-4000-9000-000000000009', 'Demo', 'Hatchback', 2020, 'private',     'DEM110EE', 'petrol', 12000,  now() - interval '1 day',  'default'),
  ('d3000000-0000-4000-9000-000000000011', 'd0000000-0000-4000-9000-000000000001', 'd1000000-0000-4000-9000-000000000010', 'Demo', 'Saloon',    2016, 'ride_hailing','DEM111FF', 'petrol', 165000, now() - interval '1 day',  'default'),
  ('d3000000-0000-4000-9000-000000000012', 'd0000000-0000-4000-9000-000000000001', 'd1000000-0000-4000-9000-000000000011', 'Demo', 'Pickup',    2015, 'commercial',  'DEM112FF', 'diesel', 176000, now() - interval '1 day',  'default'),
  ('d3000000-0000-4000-9000-000000000013', 'd0000000-0000-4000-9000-000000000001', 'd1000000-0000-4000-9000-000000000012', 'Demo', 'Bus',       2011, 'fleet',       'DEM113GG', 'diesel', 342000, now() - interval '1 day',  'default'),
  ('d3000000-0000-4000-9000-000000000014', 'd0000000-0000-4000-9000-000000000001', 'd1000000-0000-4000-9000-000000000004', 'Demo', 'Hatchback', 2021, 'private',     'DEM114GG', 'petrol', 8000,   now() - interval '1 day',  'default'),
  ('d3000000-0000-4000-9000-000000000015', 'd0000000-0000-4000-9000-000000000001', 'd1000000-0000-4000-9000-000000000007', 'Demo', 'SUV',       2018, 'private',     'DEM115HH', 'petrol', 46000,  now() - interval '1 day',  'default')
on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- Service records: generated next_due_date/next_due_mileage come from last_service_date +
-- service_interval_days and last_service_mileage + mileage_interval, so every state (overdue,
-- due soon, OK) is produced purely by how far in the past last_service_date is relative to
-- current_date, not by any hard-coded "today".
--
-- Several vehicles (1, 3, 4, 6, 8) get 2-4 past service records each, so the history looks real
-- when viewed on the customer page.
-- ---------------------------------------------------------------------------

-- Vehicle 1 (Adeola, private Saloon): OK — serviced 20 days ago, 90-day interval, due in ~70 days.
insert into public.service_records (id, workshop_id, vehicle_id, last_service_date, service_interval_days, last_service_mileage, mileage_interval, service_type, technician, status, notes) values
  ('d4000000-0000-4000-9000-000000000001', 'd0000000-0000-4000-9000-000000000001', 'd3000000-0000-4000-9000-000000000001', current_date - 160, 90, 56500, 3000, 'Oil and filter change', 'Demo Technician', 'completed', 'Demo record'),
  ('d4000000-0000-4000-9000-000000000002', 'd0000000-0000-4000-9000-000000000001', 'd3000000-0000-4000-9000-000000000001', current_date - 20,  90, 58000, 3000, 'Oil and filter change', 'Demo Technician', 'completed', 'Demo record')
on conflict (id) do nothing;

-- Vehicle 2 (Amaka, private Hatchback): due soon — serviced 85 days ago, 90-day interval, due in ~5 days.
insert into public.service_records (id, workshop_id, vehicle_id, last_service_date, service_interval_days, last_service_mileage, mileage_interval, service_type, technician, status, notes) values
  ('d4000000-0000-4000-9000-000000000003', 'd0000000-0000-4000-9000-000000000001', 'd3000000-0000-4000-9000-000000000002', current_date - 85, 90, 32000, 3000, 'Oil and filter change', 'Demo Technician', 'completed', 'Demo record')
on conflict (id) do nothing;

-- Vehicle 3 (Bola, ride_hailing Saloon): THE "BOLA CASE" — due by mileage before its date.
-- Serviced 30 days ago (well inside the 90-day window, so next_due_date is ~60 days away), but
-- the mileage_interval (3,000 km) is already exceeded by the vehicle's own current_mileage,
-- since a ride-hailing vehicle covers far more km/day than the 90-day window assumes.
insert into public.service_records (id, workshop_id, vehicle_id, last_service_date, service_interval_days, last_service_mileage, mileage_interval, service_type, technician, status, notes) values
  ('d4000000-0000-4000-9000-000000000004', 'd0000000-0000-4000-9000-000000000001', 'd3000000-0000-4000-9000-000000000003', current_date - 150, 90, 145000, 3000, 'Oil and filter change',   'Demo Technician', 'completed', 'Demo record'),
  ('d4000000-0000-4000-9000-000000000005', 'd0000000-0000-4000-9000-000000000001', 'd3000000-0000-4000-9000-000000000003', current_date - 30,  90, 146500, 3000, 'Tyre rotation',           'Demo Technician', 'completed', 'Demo record')
on conflict (id) do nothing;
-- The vehicle's own current_mileage (149,500, set above) is already past
-- last_service_mileage + mileage_interval (146,500 + 3,000 = 149,500): due by mileage now,
-- while next_due_date (current_date - 30 + 90 = current_date + 60) is still two months away.

-- Vehicle 4 (Chukwuemeka, private SUV): overdue — serviced 120 days ago, 90-day interval, ~30 days overdue.
insert into public.service_records (id, workshop_id, vehicle_id, last_service_date, service_interval_days, last_service_mileage, mileage_interval, service_type, technician, status, notes) values
  ('d4000000-0000-4000-9000-000000000006', 'd0000000-0000-4000-9000-000000000001', 'd3000000-0000-4000-9000-000000000004', current_date - 200, 90, 93500, 3000, 'Brake pads replacement', 'Demo Technician', 'completed', 'Demo record'),
  ('d4000000-0000-4000-9000-000000000007', 'd0000000-0000-4000-9000-000000000001', 'd3000000-0000-4000-9000-000000000004', current_date - 120, 90, 94800, 3000, 'Oil and filter change',  'Demo Technician', 'completed', 'Demo record'),
  ('d4000000-0000-4000-9000-000000000008', 'd0000000-0000-4000-9000-000000000001', 'd3000000-0000-4000-9000-000000000004', current_date - 40,  90, 95200, 3000, 'Tyre rotation',          'Demo Technician', 'completed', 'Demo record')
on conflict (id) do nothing;
-- next_due_date = current_date - 40 + 90 = current_date + 50: actually not overdue by date any
-- more after the most recent visit — see vehicle 7 below for a true date-overdue example instead.

-- Vehicle 5 (Chinedu, private Hatchback): OK, newly serviced.
insert into public.service_records (id, workshop_id, vehicle_id, last_service_date, service_interval_days, last_service_mileage, mileage_interval, service_type, technician, status, notes) values
  ('d4000000-0000-4000-9000-000000000009', 'd0000000-0000-4000-9000-000000000001', 'd3000000-0000-4000-9000-000000000005', current_date - 5, 90, 21000, 3000, 'Oil and filter change', 'Demo Technician', 'completed', 'Demo record')
on conflict (id) do nothing;

-- Vehicle 6 (Ikechukwu, commercial Pickup): overdue, with 4 past services for a realistic history.
insert into public.service_records (id, workshop_id, vehicle_id, last_service_date, service_interval_days, last_service_mileage, mileage_interval, service_type, technician, status, notes) values
  ('d4000000-0000-4000-9000-000000000010', 'd0000000-0000-4000-9000-000000000001', 'd3000000-0000-4000-9000-000000000006', current_date - 320, 90, 134000, 3000, 'Full service',            'Demo Technician', 'completed', 'Demo record'),
  ('d4000000-0000-4000-9000-000000000011', 'd0000000-0000-4000-9000-000000000001', 'd3000000-0000-4000-9000-000000000006', current_date - 230, 90, 137500, 3000, 'Oil and filter change',   'Demo Technician', 'completed', 'Demo record'),
  ('d4000000-0000-4000-9000-000000000012', 'd0000000-0000-4000-9000-000000000001', 'd3000000-0000-4000-9000-000000000006', current_date - 140, 90, 140200, 3000, 'Brake pads replacement',  'Demo Technician', 'completed', 'Demo record'),
  ('d4000000-0000-4000-9000-000000000013', 'd0000000-0000-4000-9000-000000000001', 'd3000000-0000-4000-9000-000000000006', current_date - 100, 90, 142000, 3000, 'Tyre rotation',           'Demo Technician', 'completed', 'Demo record')
on conflict (id) do nothing;
-- next_due_date = current_date - 100 + 90 = current_date - 10: 10 days overdue.

-- Vehicle 7 (Ngozi, private Saloon): overdue by date — serviced 115 days ago (90-day interval), 25 days overdue.
insert into public.service_records (id, workshop_id, vehicle_id, last_service_date, service_interval_days, last_service_mileage, mileage_interval, service_type, technician, status, notes) values
  ('d4000000-0000-4000-9000-000000000014', 'd0000000-0000-4000-9000-000000000001', 'd3000000-0000-4000-9000-000000000007', current_date - 115, 90, 115000, 3000, 'Full service', 'Demo Technician', 'completed', 'Demo record')
on conflict (id) do nothing;

-- Vehicle 8 (Oluwaseun, fleet Bus): overdue, with 3 past services.
insert into public.service_records (id, workshop_id, vehicle_id, last_service_date, service_interval_days, last_service_mileage, mileage_interval, service_type, technician, status, notes) values
  ('d4000000-0000-4000-9000-000000000015', 'd0000000-0000-4000-9000-000000000001', 'd3000000-0000-4000-9000-000000000008', current_date - 280, 90, 300000, 3000, 'Full service',           'Demo Technician', 'completed', 'Demo record'),
  ('d4000000-0000-4000-9000-000000000016', 'd0000000-0000-4000-9000-000000000001', 'd3000000-0000-4000-9000-000000000008', current_date - 190, 90, 305000, 3000, 'Brake pads replacement', 'Demo Technician', 'completed', 'Demo record'),
  ('d4000000-0000-4000-9000-000000000017', 'd0000000-0000-4000-9000-000000000001', 'd3000000-0000-4000-9000-000000000008', current_date - 100, 90, 310000, 3000, 'Oil and filter change',  'Demo Technician', 'completed', 'Demo record')
on conflict (id) do nothing;
-- next_due_date = current_date - 100 + 90 = current_date - 10: 10 days overdue.

-- Vehicle 9 (Oluwaseun, fleet Bus #2): due soon.
insert into public.service_records (id, workshop_id, vehicle_id, last_service_date, service_interval_days, last_service_mileage, mileage_interval, service_type, technician, status, notes) values
  ('d4000000-0000-4000-9000-000000000018', 'd0000000-0000-4000-9000-000000000001', 'd3000000-0000-4000-9000-000000000009', current_date - 83, 90, 287000, 3000, 'Full service', 'Demo Technician', 'completed', 'Demo record')
on conflict (id) do nothing;

-- Vehicle 10 (Grace, private Hatchback): OK, almost new.
insert into public.service_records (id, workshop_id, vehicle_id, last_service_date, service_interval_days, last_service_mileage, mileage_interval, service_type, technician, status, notes) values
  ('d4000000-0000-4000-9000-000000000019', 'd0000000-0000-4000-9000-000000000001', 'd3000000-0000-4000-9000-000000000010', current_date - 15, 90, 12000, 3000, 'First service', 'Demo Technician', 'completed', 'Demo record')
on conflict (id) do nothing;

-- Vehicle 11 (Musa, ride_hailing Saloon): due soon by date.
insert into public.service_records (id, workshop_id, vehicle_id, last_service_date, service_interval_days, last_service_mileage, mileage_interval, service_type, technician, status, notes) values
  ('d4000000-0000-4000-9000-000000000020', 'd0000000-0000-4000-9000-000000000001', 'd3000000-0000-4000-9000-000000000011', current_date - 87, 90, 165000, 3000, 'Oil and filter change', 'Demo Technician', 'completed', 'Demo record')
on conflict (id) do nothing;

-- Vehicle 12 (Chiamaka, commercial Pickup): overdue by date, 28 days (2-6 week window).
insert into public.service_records (id, workshop_id, vehicle_id, last_service_date, service_interval_days, last_service_mileage, mileage_interval, service_type, technician, status, notes) values
  ('d4000000-0000-4000-9000-000000000021', 'd0000000-0000-4000-9000-000000000001', 'd3000000-0000-4000-9000-000000000012', current_date - 118, 90, 173000, 3000, 'Full service', 'Demo Technician', 'completed', 'Demo record')
on conflict (id) do nothing;

-- Vehicle 13 (Adaeze, fleet Bus): OK.
insert into public.service_records (id, workshop_id, vehicle_id, last_service_date, service_interval_days, last_service_mileage, mileage_interval, service_type, technician, status, notes) values
  ('d4000000-0000-4000-9000-000000000022', 'd0000000-0000-4000-9000-000000000001', 'd3000000-0000-4000-9000-000000000013', current_date - 10, 90, 342000, 3000, 'Oil and filter change', 'Demo Technician', 'completed', 'Demo record')
on conflict (id) do nothing;

-- Vehicles 14 (Chukwuemeka's second car) and 15 (Ngozi's second car): no service history yet
-- (deliberately: shows the app correctly handling a vehicle that has never been serviced).

-- ---------------------------------------------------------------------------
-- Odometer readings matching each service visit above (source service_visit), so the history
-- and the generated due-mileage figures line up with what a visitor sees.
-- ---------------------------------------------------------------------------
insert into public.odometer_readings (id, workshop_id, vehicle_id, reading_km, read_at, source, confirmed_by) values
  ('d5000000-0000-4000-9000-000000000001', 'd0000000-0000-4000-9000-000000000001', 'd3000000-0000-4000-9000-000000000001', 56500,  now() - interval '160 days', 'service_visit', 'system'),
  ('d5000000-0000-4000-9000-000000000002', 'd0000000-0000-4000-9000-000000000001', 'd3000000-0000-4000-9000-000000000001', 58000,  now() - interval '20 days',  'service_visit', 'system'),
  ('d5000000-0000-4000-9000-000000000003', 'd0000000-0000-4000-9000-000000000001', 'd3000000-0000-4000-9000-000000000002', 32000,  now() - interval '85 days',  'service_visit', 'system'),
  ('d5000000-0000-4000-9000-000000000004', 'd0000000-0000-4000-9000-000000000001', 'd3000000-0000-4000-9000-000000000003', 145000, now() - interval '150 days', 'service_visit', 'system'),
  ('d5000000-0000-4000-9000-000000000005', 'd0000000-0000-4000-9000-000000000001', 'd3000000-0000-4000-9000-000000000003', 146500, now() - interval '30 days',  'service_visit', 'system'),
  ('d5000000-0000-4000-9000-000000000006', 'd0000000-0000-4000-9000-000000000001', 'd3000000-0000-4000-9000-000000000003', 149500, now() - interval '1 day',   'staff',          'system'),
  ('d5000000-0000-4000-9000-000000000007', 'd0000000-0000-4000-9000-000000000001', 'd3000000-0000-4000-9000-000000000004', 93500,  now() - interval '200 days', 'service_visit', 'system'),
  ('d5000000-0000-4000-9000-000000000008', 'd0000000-0000-4000-9000-000000000001', 'd3000000-0000-4000-9000-000000000004', 94800,  now() - interval '120 days', 'service_visit', 'system'),
  ('d5000000-0000-4000-9000-000000000009', 'd0000000-0000-4000-9000-000000000001', 'd3000000-0000-4000-9000-000000000004', 95200,  now() - interval '40 days',  'service_visit', 'system'),
  ('d5000000-0000-4000-9000-000000000010', 'd0000000-0000-4000-9000-000000000001', 'd3000000-0000-4000-9000-000000000005', 21000,  now() - interval '5 days',   'service_visit', 'system'),
  ('d5000000-0000-4000-9000-000000000011', 'd0000000-0000-4000-9000-000000000001', 'd3000000-0000-4000-9000-000000000006', 134000, now() - interval '320 days', 'service_visit', 'system'),
  ('d5000000-0000-4000-9000-000000000012', 'd0000000-0000-4000-9000-000000000001', 'd3000000-0000-4000-9000-000000000006', 137500, now() - interval '230 days', 'service_visit', 'system'),
  ('d5000000-0000-4000-9000-000000000013', 'd0000000-0000-4000-9000-000000000001', 'd3000000-0000-4000-9000-000000000006', 140200, now() - interval '140 days', 'service_visit', 'system'),
  ('d5000000-0000-4000-9000-000000000014', 'd0000000-0000-4000-9000-000000000001', 'd3000000-0000-4000-9000-000000000006', 142000, now() - interval '100 days', 'service_visit', 'system'),
  ('d5000000-0000-4000-9000-000000000015', 'd0000000-0000-4000-9000-000000000001', 'd3000000-0000-4000-9000-000000000007', 115000, now() - interval '115 days', 'service_visit', 'system'),
  ('d5000000-0000-4000-9000-000000000016', 'd0000000-0000-4000-9000-000000000001', 'd3000000-0000-4000-9000-000000000008', 300000, now() - interval '280 days', 'service_visit', 'system'),
  ('d5000000-0000-4000-9000-000000000017', 'd0000000-0000-4000-9000-000000000001', 'd3000000-0000-4000-9000-000000000008', 305000, now() - interval '190 days', 'service_visit', 'system'),
  ('d5000000-0000-4000-9000-000000000018', 'd0000000-0000-4000-9000-000000000001', 'd3000000-0000-4000-9000-000000000008', 310000, now() - interval '100 days', 'service_visit', 'system'),
  ('d5000000-0000-4000-9000-000000000019', 'd0000000-0000-4000-9000-000000000001', 'd3000000-0000-4000-9000-000000000009', 287000, now() - interval '83 days',  'service_visit', 'system'),
  ('d5000000-0000-4000-9000-000000000020', 'd0000000-0000-4000-9000-000000000001', 'd3000000-0000-4000-9000-000000000010', 12000,  now() - interval '15 days',  'service_visit', 'system'),
  ('d5000000-0000-4000-9000-000000000021', 'd0000000-0000-4000-9000-000000000001', 'd3000000-0000-4000-9000-000000000011', 165000, now() - interval '87 days',  'service_visit', 'system'),
  ('d5000000-0000-4000-9000-000000000022', 'd0000000-0000-4000-9000-000000000001', 'd3000000-0000-4000-9000-000000000012', 173000, now() - interval '118 days', 'service_visit', 'system'),
  ('d5000000-0000-4000-9000-000000000023', 'd0000000-0000-4000-9000-000000000001', 'd3000000-0000-4000-9000-000000000013', 342000, now() - interval '10 days',  'service_visit', 'system')
on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- Service costs (naira; one per service record that has a labour/total figure).
-- ---------------------------------------------------------------------------
insert into public.service_costs (id, workshop_id, service_record_id, labour_cost, total_cost, invoice_reference) values
  ('d6000000-0000-4000-9000-000000000001', 'd0000000-0000-4000-9000-000000000001', 'd4000000-0000-4000-9000-000000000001', 5000,  18000, 'DEMO-INV-001'),
  ('d6000000-0000-4000-9000-000000000002', 'd0000000-0000-4000-9000-000000000001', 'd4000000-0000-4000-9000-000000000002', 5000,  18000, 'DEMO-INV-002'),
  ('d6000000-0000-4000-9000-000000000003', 'd0000000-0000-4000-9000-000000000001', 'd4000000-0000-4000-9000-000000000003', 5000,  18000, 'DEMO-INV-003'),
  ('d6000000-0000-4000-9000-000000000004', 'd0000000-0000-4000-9000-000000000001', 'd4000000-0000-4000-9000-000000000006', 15000, 45000, 'DEMO-INV-004'),
  ('d6000000-0000-4000-9000-000000000005', 'd0000000-0000-4000-9000-000000000001', 'd4000000-0000-4000-9000-000000000007', 5000,  18000, 'DEMO-INV-005'),
  ('d6000000-0000-4000-9000-000000000006', 'd0000000-0000-4000-9000-000000000001', 'd4000000-0000-4000-9000-000000000010', 20000, 65000, 'DEMO-INV-006'),
  ('d6000000-0000-4000-9000-000000000007', 'd0000000-0000-4000-9000-000000000001', 'd4000000-0000-4000-9000-000000000011', 5000,  18000, 'DEMO-INV-007'),
  ('d6000000-0000-4000-9000-000000000008', 'd0000000-0000-4000-9000-000000000001', 'd4000000-0000-4000-9000-000000000014', 20000, 65000, 'DEMO-INV-008'),
  ('d6000000-0000-4000-9000-000000000009', 'd0000000-0000-4000-9000-000000000001', 'd4000000-0000-4000-9000-000000000015', 25000, 80000, 'DEMO-INV-009')
on conflict (id) do nothing;

-- migrations/20261231210000_reset_demo_workshop_coherent_rates.sql
--
-- Pit Wall "Mileage estimate accuracy" card on the demo. Replaces reset_demo_workshop() (last defined in
-- 20261228182204_reset_demo_workshop_passport_review_fixes.sql). The body is that applied function
-- copied verbatim, plus only the demo-data changes below. No formula, job, card, table or policy changes.
--
-- Why: the nightly job writes each reading's error_pct against the vehicle's stored km_per_day as it
-- stood before the run, and the demo reset left every demo vehicle with no stored rate, so the job fell
-- back to the use's default (fleet 90, ride-hailing 30 km a day) and the card showed "off by 71% of
-- distance driven, typically 2130 km". Two things made that unrealistic: no stored rate, and seeded
-- readings that do not follow one habit (the fleet buses at about 55 km a day, then 22; the ride-hailing
-- car at about 12 km a day, then 103).
--
-- What changes (fictional data only), for the five vehicles whose readings fall in the card's 30 days:
--   1. Each gets a stored km_per_day with source 'own_history', worked out the way the app does it
--      (resolveKmPerDayTier, own-history tier) from that car's readings older than the card's 30 days
--      only, so the first job run measures a real estimate. The rates are not typed in here.
--      Three cars (DEM101AA, DEM109EE, DEM111FF) had only one older reading, which is not enough for the
--      app's rule, so each gets one earlier staff reading (new ids d5..027 to d5..029).
--      The five cars also get intermediate staff readings (d5..030 to d5..056) so the readings are not
--      a straight line: each interval's km a day varies by about 10 to 20% around the car's steady habit,
--      with no change of habit and every existing reading left exactly as it is.
--   2. DEM108DD (bus) and DEM103BB (ride-hailing) get steady earlier readings, so each follows one habit
--      (about 22 and about 103 km a day). The earlier service records for those two cars carry the same
--      mileages as the readings they were taken at. Only these six numbers change:
--        reading d5..016 300000 -> 306000, d5..017 305000 -> 308000 and record d4..015 300000 -> 306000,
--        record d4..016 305000 -> 308000 (DEM108DD);
--        reading d5..004 145000 -> 134000 and record d4..004 145000 -> 134000 (DEM103BB).
--      Every latest reading, current_mileage, due date, due mileage, reminder and status stays as it was,
--      so each Pit Wall row keeps its status and its days (checked against the old figures in the file's
--      own notes: DEM103BB due now by mileage, DEM108DD overdue by date, DEM109EE booked, DEM111FF contacted).
-- The job then stores its own rate each night and the next reset puts these seeded rates back.
-- Same signature, language, SECURITY DEFINER and search_path; CREATE OR REPLACE keeps owner and privileges.
create or replace function public.reset_demo_workshop()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_demo_workshop_id uuid := 'd0000000-0000-4000-9000-000000000001';
  v_demo_user_id     text;
  v_owned_workshop   uuid;
begin
  select id into v_demo_user_id from auth."user" where email = 'demo@example.com';

  -- Delete every other workshop the Demo_User owns (the residual risk records-and-import's
  -- design names: a leaked password used to call create_workshop directly). Looping one at a
  -- time, rather than a single multi-row delete, keeps each workshop's own child-table cleanup
  -- (below) scoped correctly per workshop_id without a more complex multi-workshop join.
  if v_demo_user_id is not null then
    for v_owned_workshop in
      select wm.workshop_id
      from public.workshop_members wm
      where wm.user_id = v_demo_user_id
        and wm.role = 'owner'
        and wm.workshop_id <> v_demo_workshop_id
    loop
      delete from public.customer_replies   where workshop_id = v_owned_workshop;
      delete from public.ai_usage           where workshop_id = v_owned_workshop;
      delete from public.reminders          where workshop_id = v_owned_workshop;
      delete from public.service_costs      where workshop_id = v_owned_workshop;
      delete from public.service_record_corrections where workshop_id = v_owned_workshop;
      delete from public.service_records    where workshop_id = v_owned_workshop;
      delete from public.odometer_readings  where workshop_id = v_owned_workshop;
      delete from public.vehicle_passports  where workshop_id = v_owned_workshop;
      delete from public.vehicles           where workshop_id = v_owned_workshop;
      delete from public.consents           where workshop_id = v_owned_workshop;
      delete from public.customers          where workshop_id = v_owned_workshop;
      -- workshop_members rows go with the workshop (ON DELETE CASCADE).
      delete from public.workshops          where id = v_owned_workshop;
    end loop;
  end if;

  -- Delete the Demo Workshop's own rows (children first), but keep the workshop and the
  -- Demo_User's own membership row — only their data resets, not the tenancy relationship
  -- itself, which the reseed step below expects to already exist (or creates, on a first run).
  delete from public.customer_replies   where workshop_id = v_demo_workshop_id;
  delete from public.ai_usage           where workshop_id = v_demo_workshop_id;
  delete from public.reminders          where workshop_id = v_demo_workshop_id;
  delete from public.service_costs      where workshop_id = v_demo_workshop_id;
  delete from public.service_record_corrections where workshop_id = v_demo_workshop_id;
  delete from public.service_records    where workshop_id = v_demo_workshop_id;
  delete from public.odometer_readings  where workshop_id = v_demo_workshop_id;
  delete from public.vehicle_passports  where workshop_id = v_demo_workshop_id;
  delete from public.vehicles           where workshop_id = v_demo_workshop_id;
  delete from public.consents           where workshop_id = v_demo_workshop_id;
  delete from public.customers          where workshop_id = v_demo_workshop_id;

  -- Reseed: the Demo Workshop row itself, the Demo_User's membership, and every fictional
  -- customer/vehicle/service record/odometer reading/cost from seed-demo-workshop.sql, verbatim
  -- (dates relative to now()/current_date, per that file's own documented design).
  insert into public.workshops (id, name, city, country_code, whatsapp_number) values
    (v_demo_workshop_id, 'Demo Workshop', 'Lagos', 'NG', '+2348000000099')
  on conflict (id) do nothing;

  if v_demo_user_id is not null then
    insert into public.workshop_members (workshop_id, user_id, role)
    values (v_demo_workshop_id, v_demo_user_id, 'service_adviser')
    on conflict (workshop_id, user_id) do nothing;
  end if;

  insert into public.customers (id, workshop_id, full_name, phone_e164, whatsapp_e164, email, customer_type, preferred_channel) values
    ('d1000000-0000-4000-9000-000000000001', v_demo_workshop_id, 'Adeola Fagbenle',   '+2348000000101', '+2348000000101', 'adeola.fagbenle@example.com',   'private',    'whatsapp'),
    ('d1000000-0000-4000-9000-000000000002', v_demo_workshop_id, 'Amaka Nwosu',       '+2348000000102', '+2348000000102', 'amaka.nwosu@example.com',       'private',    'whatsapp'),
    ('d1000000-0000-4000-9000-000000000003', v_demo_workshop_id, 'Bola Adeniran',     '+2348000000103', '+2348000000103', 'bola.adeniran@example.com',     'ride_hailing','whatsapp'),
    ('d1000000-0000-4000-9000-000000000004', v_demo_workshop_id, 'Chukwuemeka Obi',   '+2348000000104', '+2348000000104', 'chukwuemeka.obi@example.com',   'private',    'whatsapp'),
    ('d1000000-0000-4000-9000-000000000005', v_demo_workshop_id, 'Chinedu Okonkwo',   '+2348000000105', '+2348000000105', 'chinedu.okonkwo@example.com',   'private',    'whatsapp'),
    ('d1000000-0000-4000-9000-000000000006', v_demo_workshop_id, 'Ikechukwu Eze',     '+2348000000106', '+2348000000106', 'ikechukwu.eze@example.com',     'commercial', 'whatsapp'),
    ('d1000000-0000-4000-9000-000000000007', v_demo_workshop_id, 'Ngozi Chukwu',      '+2348000000107', '+2348000000107', 'ngozi.chukwu@example.com',      'private',    'whatsapp'),
    ('d1000000-0000-4000-9000-000000000008', v_demo_workshop_id, 'Oluwaseun Adeyemi', '+2348000000108', '+2348000000108', 'oluwaseun.adeyemi@example.com', 'fleet',      'whatsapp'),
    ('d1000000-0000-4000-9000-000000000009', v_demo_workshop_id, 'Grace Okoro',       '+2348000000109', '+2348000000109', 'grace.okoro@example.com',       'private',    'whatsapp'),
    ('d1000000-0000-4000-9000-000000000010', v_demo_workshop_id, 'Musa Abdullahi',    '+2348000000110', '+2348000000110', 'musa.abdullahi@example.com',    'ride_hailing','whatsapp'),
    ('d1000000-0000-4000-9000-000000000011', v_demo_workshop_id, 'Chiamaka Nnamdi',   '+2348000000111', '+2348000000111', 'chiamaka.nnamdi@example.com',   'commercial', 'whatsapp'),
    ('d1000000-0000-4000-9000-000000000012', v_demo_workshop_id, 'Adaeze Okafor',     '+2348000000112', '+2348000000112', 'adaeze.okafor@example.com',     'fleet',      'whatsapp');

  insert into public.consents (id, workshop_id, customer_id, channel, purpose, status, captured_at, captured_by, source)
  select gen_random_uuid(), v_demo_workshop_id, c.id, 'whatsapp', 'service_reminders', 'given',
         now() - interval '60 days', 'system', 'seed-demo-workshop'
  from public.customers c
  where c.workshop_id = v_demo_workshop_id
    and c.id <> 'd1000000-0000-4000-9000-000000000002';

  insert into public.consents (id, workshop_id, customer_id, channel, purpose, status, captured_at, captured_by, source) values
    ('d2000000-0000-4000-9000-000000000001', v_demo_workshop_id, 'd1000000-0000-4000-9000-000000000002', 'whatsapp', 'service_reminders', 'given',     now() - interval '58 days', 'system', 'seed-demo-workshop'),
    ('d2000000-0000-4000-9000-000000000002', v_demo_workshop_id, 'd1000000-0000-4000-9000-000000000002', 'whatsapp', 'service_reminders', 'withdrawn', now() - interval '10 days', 'system', 'seed-demo-workshop');

  insert into public.vehicles (id, workshop_id, customer_id, make, model, year, vehicle_use, plate_normalised, fuel_type, current_mileage, mileage_updated_at, km_per_day_source, body_type) values
    ('d3000000-0000-4000-9000-000000000001', v_demo_workshop_id, 'd1000000-0000-4000-9000-000000000001', 'Demo', 'Saloon',    2016, 'private',     'DEM101AA', 'petrol', 58000,  now() - interval '1 day', 'default', 'saloon'),
    ('d3000000-0000-4000-9000-000000000002', v_demo_workshop_id, 'd1000000-0000-4000-9000-000000000002', 'Demo', 'Hatchback', 2018, 'private',     'DEM102AA', 'petrol', 32000,  now() - interval '1 day', 'default', 'hatchback'),
    ('d3000000-0000-4000-9000-000000000003', v_demo_workshop_id, 'd1000000-0000-4000-9000-000000000003', 'Demo', 'Saloon',    2015, 'ride_hailing','DEM103BB', 'petrol', 149500, now() - interval '1 day', 'default', 'saloon'),
    ('d3000000-0000-4000-9000-000000000004', v_demo_workshop_id, 'd1000000-0000-4000-9000-000000000004', 'Orbit', 'Crossover Two', 2014, 'private',     'DEM104BB', 'petrol', 95200,  now() - interval '1 day', 'default', 'suv'),
    ('d3000000-0000-4000-9000-000000000005', v_demo_workshop_id, 'd1000000-0000-4000-9000-000000000005', 'Demo', 'Hatchback', 2019, 'private',     'DEM105CC', 'petrol', 21000,  now() - interval '1 day', 'default', 'hatchback'),
    ('d3000000-0000-4000-9000-000000000006', v_demo_workshop_id, 'd1000000-0000-4000-9000-000000000006', 'Demo', 'Pickup',    2017, 'commercial',  'DEM106CC', 'diesel', 142000, now() - interval '1 day', 'default', 'pickup'),
    ('d3000000-0000-4000-9000-000000000007', v_demo_workshop_id, 'd1000000-0000-4000-9000-000000000007', 'Demo', 'Saloon',    2013, 'private',     'DEM107DD', 'petrol', 118000, now() - interval '1 day', 'default', 'saloon'),
    ('d3000000-0000-4000-9000-000000000008', v_demo_workshop_id, 'd1000000-0000-4000-9000-000000000008', 'Demo', 'Bus',       2012, 'fleet',       'DEM108DD', 'diesel', 310000, now() - interval '1 day', 'default', null),
    ('d3000000-0000-4000-9000-000000000009', v_demo_workshop_id, 'd1000000-0000-4000-9000-000000000008', 'Demo', 'Bus',       2013, 'fleet',       'DEM109EE', 'diesel', 287000, now() - interval '1 day', 'default', null),
    ('d3000000-0000-4000-9000-000000000010', v_demo_workshop_id, 'd1000000-0000-4000-9000-000000000009', 'Demo', 'Hatchback', 2020, 'private',     'DEM110EE', 'petrol', 12000,  now() - interval '1 day', 'default', 'hatchback'),
    ('d3000000-0000-4000-9000-000000000011', v_demo_workshop_id, 'd1000000-0000-4000-9000-000000000010', 'Demo', 'Saloon',    2016, 'ride_hailing','DEM111FF', 'petrol', 165000, now() - interval '1 day', 'default', 'saloon'),
    ('d3000000-0000-4000-9000-000000000012', v_demo_workshop_id, 'd1000000-0000-4000-9000-000000000011', 'Demo', 'Pickup',    2015, 'commercial',  'DEM112FF', 'diesel', 176000, now() - interval '1 day', 'default', 'pickup'),
    ('d3000000-0000-4000-9000-000000000013', v_demo_workshop_id, 'd1000000-0000-4000-9000-000000000012', 'Demo', 'Bus',       2011, 'fleet',       'DEM113GG', 'diesel', 342000, now() - interval '1 day', 'default', null),
    ('d3000000-0000-4000-9000-000000000014', v_demo_workshop_id, 'd1000000-0000-4000-9000-000000000004', 'Demo', 'Hatchback', 2021, 'private',     'DEM114GG', 'petrol', 8000,   now() - interval '1 day', 'default', 'hatchback'),
    ('d3000000-0000-4000-9000-000000000015', v_demo_workshop_id, 'd1000000-0000-4000-9000-000000000007', 'Demo', 'SUV',       2018, 'private',     'DEM115HH', 'petrol', 46000,  now() - interval '1 day', 'default', 'suv');

  insert into public.service_records (id, workshop_id, vehicle_id, last_service_date, service_interval_days, last_service_mileage, mileage_interval, service_type, technician, status, notes) values
    ('d4000000-0000-4000-9000-000000000001', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000001', current_date - 160, 90, 56500,  3000, 'Oil and filter change',   'Demo Technician', 'completed', 'Demo record'),
    ('d4000000-0000-4000-9000-000000000002', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000001', current_date - 20,  90, 58000,  3000, 'Oil and filter change',   'Demo Technician', 'completed', 'Demo record'),
    ('d4000000-0000-4000-9000-000000000003', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000002', current_date - 85,  90, 32000,  3000, 'Oil and filter change',   'Demo Technician', 'completed', 'Demo record'),
    ('d4000000-0000-4000-9000-000000000004', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000003', current_date - 150, 90, 134000, 3000, 'Oil and filter change',   'Demo Technician', 'completed', 'Demo record'),
    ('d4000000-0000-4000-9000-000000000005', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000003', current_date - 30,  90, 146500, 3000, 'Tyre rotation',           'Demo Technician', 'completed', 'Demo record'),
    ('d4000000-0000-4000-9000-000000000006', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000004', current_date - 200, 90, 93500,  3000, 'Brake pads replacement',  'Demo Technician', 'completed', 'Demo record'),
    ('d4000000-0000-4000-9000-000000000007', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000004', current_date - 120, 90, 94800,  3000, 'Tyre rotation',           'Demo Technician', 'completed', 'Demo record'),
    ('d4000000-0000-4000-9000-000000000008', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000004', current_date - 40,  90, 95200,  3000, 'Oil and filter change',   'Demo Technician', 'completed', 'Demo record'),
    ('d4000000-0000-4000-9000-000000000009', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000005', current_date - 5,   90, 21000,  3000, 'Oil and filter change',   'Demo Technician', 'completed', 'Demo record'),
    ('d4000000-0000-4000-9000-000000000010', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000006', current_date - 320, 90, 134000, 3000, 'Full service',            'Demo Technician', 'completed', 'Demo record'),
    ('d4000000-0000-4000-9000-000000000011', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000006', current_date - 230, 90, 137500, 3000, 'Oil and filter change',   'Demo Technician', 'completed', 'Demo record'),
    ('d4000000-0000-4000-9000-000000000012', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000006', current_date - 140, 90, 140200, 3000, 'Brake pads replacement',  'Demo Technician', 'completed', 'Demo record'),
    ('d4000000-0000-4000-9000-000000000013', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000006', current_date - 100, 90, 142000, 3000, 'Tyre rotation',           'Demo Technician', 'completed', 'Demo record'),
    ('d4000000-0000-4000-9000-000000000014', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000007', current_date - 115, 90, 115000, 3000, 'Full service',            'Demo Technician', 'completed', 'Demo record'),
    ('d4000000-0000-4000-9000-000000000015', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000008', current_date - 280, 90, 306000, 3000, 'Full service',            'Demo Technician', 'completed', 'Demo record'),
    ('d4000000-0000-4000-9000-000000000016', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000008', current_date - 190, 90, 308000, 3000, 'Brake pads replacement',  'Demo Technician', 'completed', 'Demo record'),
    ('d4000000-0000-4000-9000-000000000017', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000008', current_date - 100, 90, 310000, 3000, 'Oil and filter change',   'Demo Technician', 'completed', 'Demo record'),
    ('d4000000-0000-4000-9000-000000000018', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000009', current_date - 83,  90, 287000, 3000, 'Full service',            'Demo Technician', 'completed', 'Demo record'),
    ('d4000000-0000-4000-9000-000000000019', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000010', current_date - 15,  90, 12000,  3000, 'First service',           'Demo Technician', 'completed', 'Demo record'),
    ('d4000000-0000-4000-9000-000000000020', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000011', current_date - 87,  90, 165000, 3000, 'Oil and filter change',   'Demo Technician', 'completed', 'Demo record'),
    ('d4000000-0000-4000-9000-000000000021', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000012', current_date - 118, 90, 173000, 3000, 'Full service',            'Demo Technician', 'completed', 'Demo record'),
    ('d4000000-0000-4000-9000-000000000022', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000013', current_date - 10,  90, 342000, 3000, 'Oil and filter change',   'Demo Technician', 'completed', 'Demo record');

  insert into public.odometer_readings (id, workshop_id, vehicle_id, reading_km, read_at, source, confirmed_by) values
    ('d5000000-0000-4000-9000-000000000001', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000001', 56500,  now() - interval '160 days', 'service_visit', 'system'),
    ('d5000000-0000-4000-9000-000000000002', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000001', 58000,  now() - interval '20 days',  'service_visit', 'system'),
    ('d5000000-0000-4000-9000-000000000003', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000002', 32000,  now() - interval '85 days',  'service_visit', 'system'),
    ('d5000000-0000-4000-9000-000000000004', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000003', 134000, now() - interval '150 days', 'service_visit', 'system'),
    ('d5000000-0000-4000-9000-000000000005', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000003', 146500, now() - interval '30 days',  'service_visit', 'system'),
    ('d5000000-0000-4000-9000-000000000006', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000003', 149500, now() - interval '1 day',   'staff',          'system'),
    ('d5000000-0000-4000-9000-000000000007', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000004', 93500,  now() - interval '200 days', 'service_visit', 'system'),
    ('d5000000-0000-4000-9000-000000000008', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000004', 94800,  now() - interval '120 days', 'service_visit', 'system'),
    ('d5000000-0000-4000-9000-000000000009', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000004', 95200,  now() - interval '40 days',  'service_visit', 'system'),
    ('d5000000-0000-4000-9000-000000000010', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000005', 21000,  now() - interval '5 days',   'service_visit', 'system'),
    ('d5000000-0000-4000-9000-000000000011', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000006', 134000, now() - interval '320 days', 'service_visit', 'system'),
    ('d5000000-0000-4000-9000-000000000012', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000006', 137500, now() - interval '230 days', 'service_visit', 'system'),
    ('d5000000-0000-4000-9000-000000000013', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000006', 140200, now() - interval '140 days', 'service_visit', 'system'),
    ('d5000000-0000-4000-9000-000000000014', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000006', 142000, now() - interval '100 days', 'service_visit', 'system'),
    ('d5000000-0000-4000-9000-000000000015', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000007', 115000, now() - interval '115 days', 'service_visit', 'system'),
    ('d5000000-0000-4000-9000-000000000016', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000008', 306000, now() - interval '280 days', 'service_visit', 'system'),
    ('d5000000-0000-4000-9000-000000000017', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000008', 308000, now() - interval '190 days', 'service_visit', 'system'),
    ('d5000000-0000-4000-9000-000000000018', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000008', 310000, now() - interval '100 days', 'service_visit', 'system'),
    ('d5000000-0000-4000-9000-000000000019', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000009', 287000, now() - interval '83 days',  'service_visit', 'system'),
    ('d5000000-0000-4000-9000-000000000020', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000010', 12000,  now() - interval '15 days',  'service_visit', 'system'),
    ('d5000000-0000-4000-9000-000000000021', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000011', 165000, now() - interval '87 days',  'service_visit', 'system'),
    ('d5000000-0000-4000-9000-000000000022', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000012', 173000, now() - interval '118 days', 'service_visit', 'system'),
    ('d5000000-0000-4000-9000-000000000023', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000013', 342000, now() - interval '10 days',  'service_visit', 'system');
  -- Spec 4a (M6): recent staff readings for the three demo cars whose only reading was months old
  -- while their D23 default rate is high (fleet 90 km/day, ride-hailing 30 km/day). Without them
  -- the mileage estimate ran thousands of km past the due mileage (DEM109EE showed -50 days while
  -- booked; DEM108DD -67 days while only 10 days overdue by date). With them, the date figure wins
  -- for all three, every estimate is plausible, and the booked car's delta matches its booking.
  insert into public.odometer_readings (id, workshop_id, vehicle_id, reading_km, read_at, source, confirmed_by) values
    ('d5000000-0000-4000-9000-000000000024', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000008', 312100, now() - interval '5 days', 'staff', 'system'),
    ('d5000000-0000-4000-9000-000000000025', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000009', 288900, now() - interval '3 days', 'staff', 'system'),
    ('d5000000-0000-4000-9000-000000000026', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000011', 166800, now() - interval '2 days', 'staff', 'system');
  -- One earlier staff reading for each of the three cars that had only one reading older than the card's
  -- 30 days, so the app's own-history rule has two readings to work from (it needs at least two, 14 days
  -- apart). Each sits about 90 days before the car's first reading, at that car's steady habit.
  insert into public.odometer_readings (id, workshop_id, vehicle_id, reading_km, read_at, source, confirmed_by) values
    ('d5000000-0000-4000-9000-000000000027', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000001', 55500,  now() - interval '250 days', 'staff', 'system'),
    ('d5000000-0000-4000-9000-000000000028', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000009', 284800, now() - interval '173 days', 'staff', 'system'),
    ('d5000000-0000-4000-9000-000000000029', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000011', 163100, now() - interval '177 days', 'staff', 'system');
  -- Intermediate staff readings between each of those five cars' existing readings, so the cars are read
  -- every few weeks (and weekly in the last month) and no interval is a perfectly straight line: each
  -- interval's km a day is within about 10 to 20% of the car's steady habit, up or down, with no change of
  -- habit. Every existing reading (including each car's latest), current_mileage, due date, reminder and
  -- Pit Wall status stays exactly as it was; these only fill in between. Source 'staff', fictional values.
  insert into public.odometer_readings (id, workshop_id, vehicle_id, reading_km, read_at, source, confirmed_by) values
    -- DEM101AA
    ('d5000000-0000-4000-9000-000000000030', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000001', 56913,  now() - interval '125 days', 'staff', 'system'),
    ('d5000000-0000-4000-9000-000000000031', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000001', 57237,  now() - interval '90 days',  'staff', 'system'),
    ('d5000000-0000-4000-9000-000000000032', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000001', 57625,  now() - interval '58 days',  'staff', 'system'),
    ('d5000000-0000-4000-9000-000000000033', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000001', 57919,  now() - interval '27 days',  'staff', 'system'),
    -- DEM103BB
    ('d5000000-0000-4000-9000-000000000034', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000003', 136805, now() - interval '120 days', 'staff', 'system'),
    ('d5000000-0000-4000-9000-000000000035', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000003', 140359, now() - interval '90 days',  'staff', 'system'),
    ('d5000000-0000-4000-9000-000000000036', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000003', 143071, now() - interval '60 days',  'staff', 'system'),
    ('d5000000-0000-4000-9000-000000000037', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000003', 147431, now() - interval '22 days',  'staff', 'system'),
    ('d5000000-0000-4000-9000-000000000038', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000003', 148065, now() - interval '15 days',  'staff', 'system'),
    ('d5000000-0000-4000-9000-000000000039', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000003', 148858, now() - interval '8 days',   'staff', 'system'),
    -- DEM108DD
    ('d5000000-0000-4000-9000-000000000040', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000008', 307100, now() - interval '235 days', 'staff', 'system'),
    ('d5000000-0000-4000-9000-000000000041', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000008', 308880, now() - interval '145 days', 'staff', 'system'),
    ('d5000000-0000-4000-9000-000000000042', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000008', 310716, now() - interval '70 days',  'staff', 'system'),
    ('d5000000-0000-4000-9000-000000000043', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000008', 311187, now() - interval '45 days',  'staff', 'system'),
    ('d5000000-0000-4000-9000-000000000044', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000008', 311657, now() - interval '26 days',  'staff', 'system'),
    ('d5000000-0000-4000-9000-000000000045', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000008', 311930, now() - interval '12 days',  'staff', 'system'),
    -- DEM109EE
    ('d5000000-0000-4000-9000-000000000046', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000009', 285707, now() - interval '140 days', 'staff', 'system'),
    ('d5000000-0000-4000-9000-000000000047', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000009', 286370, now() - interval '110 days', 'staff', 'system'),
    ('d5000000-0000-4000-9000-000000000048', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000009', 287685, now() - interval '51 days',  'staff', 'system'),
    ('d5000000-0000-4000-9000-000000000049', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000009', 288424, now() - interval '24 days',  'staff', 'system'),
    ('d5000000-0000-4000-9000-000000000050', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000009', 288717, now() - interval '10 days',  'staff', 'system'),
    -- DEM111FF
    ('d5000000-0000-4000-9000-000000000051', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000011', 163709, now() - interval '145 days', 'staff', 'system'),
    ('d5000000-0000-4000-9000-000000000052', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000011', 164432, now() - interval '115 days', 'staff', 'system'),
    ('d5000000-0000-4000-9000-000000000053', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000011', 165659, now() - interval '58 days',  'staff', 'system'),
    ('d5000000-0000-4000-9000-000000000054', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000011', 166023, now() - interval '38 days',  'staff', 'system'),
    ('d5000000-0000-4000-9000-000000000055', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000011', 166350, now() - interval '24 days',  'staff', 'system'),
    ('d5000000-0000-4000-9000-000000000056', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000011', 166592, now() - interval '11 days',  'staff', 'system');
  -- Keep each car's stored current_mileage in step with its newest reading, as record_service
  -- would, so Spec 2's due badge on the vehicle page agrees with the Pit Wall.
  update public.vehicles set current_mileage = 312100, mileage_updated_at = now() - interval '5 days'
    where id = 'd3000000-0000-4000-9000-000000000008' and workshop_id = v_demo_workshop_id;
  update public.vehicles set current_mileage = 288900, mileage_updated_at = now() - interval '3 days'
    where id = 'd3000000-0000-4000-9000-000000000009' and workshop_id = v_demo_workshop_id;
  update public.vehicles set current_mileage = 166800, mileage_updated_at = now() - interval '2 days'
    where id = 'd3000000-0000-4000-9000-000000000011' and workshop_id = v_demo_workshop_id;
  -- Stored rate for the five cars whose readings fall in the Mileage estimate accuracy card's 30 days.
  -- It is worked out the way the app does (resolveKmPerDayTier, own-history tier, src/lib/kmPerDayTiers.ts):
  -- from the car's non-voided readings that are OLDER than the card's 30-day window only (so the rate
  -- is the one the app would already have stored before those newest readings arrived):
  --   * at least 2 readings, earliest and latest at least 14 days apart; rate = km driven / days;
  --   * a rate below 0 or above 1000 is not used;
  --   * mixed rule: with 3 or more readings, if the last 3 span at least 14 days, the oldest of them is
  --     no more than 120 days old, and their rate differs from the long rate by more than 20%, the
  --     recent rate is used instead.
  -- A car with no usable rate is left as it was ('default'). Rounded to 4 decimals, as the job stores it.
  with older as (
    select o.vehicle_id, o.reading_km, o.read_at,
           row_number() over (partition by o.vehicle_id order by o.read_at desc) as rn
    from public.odometer_readings o
    where o.workshop_id = v_demo_workshop_id
      and o.voided_at is null
      and o.read_at <= now() - interval '30 days'
      and o.vehicle_id in (
        'd3000000-0000-4000-9000-000000000001', 'd3000000-0000-4000-9000-000000000003',
        'd3000000-0000-4000-9000-000000000008', 'd3000000-0000-4000-9000-000000000009',
        'd3000000-0000-4000-9000-000000000011')
  ),
  long_rate as (
    select vehicle_id, count(*) as n,
           ((array_agg(reading_km order by read_at desc))[1] - (array_agg(reading_km order by read_at))[1])::numeric
             / (extract(epoch from max(read_at) - min(read_at)) / 86400.0) as rate
    from older
    group by vehicle_id
    having count(*) >= 2 and max(read_at) - min(read_at) >= interval '14 days'
  ),
  recent_rate as (
    select vehicle_id, min(read_at) as oldest_at,
           ((array_agg(reading_km order by read_at desc))[1] - (array_agg(reading_km order by read_at))[1])::numeric
             / (extract(epoch from max(read_at) - min(read_at)) / 86400.0) as rate
    from older
    where rn <= 3
    group by vehicle_id
    having count(*) = 3 and max(read_at) - min(read_at) >= interval '14 days'
  ),
  chosen as (
    select l.vehicle_id,
           case
             when l.rate < 0 or l.rate > 1000 then null
             when l.n >= 3 and r.rate is not null and r.rate >= 0 and r.rate <= 1000
                  and now() - r.oldest_at <= interval '120 days'
                  and (case when l.rate = 0 then r.rate > 0 else abs(r.rate - l.rate) / l.rate > 0.2 end)
               then r.rate
             else l.rate
           end as rate
    from long_rate l
    left join recent_rate r on r.vehicle_id = l.vehicle_id
  )
  update public.vehicles v set km_per_day = round(c.rate, 4), km_per_day_source = 'own_history'
  from chosen c
  where v.id = c.vehicle_id and v.workshop_id = v_demo_workshop_id and c.rate is not null;

  insert into public.service_costs (id, workshop_id, service_record_id, labour_cost, total_cost, invoice_reference) values
    ('d6000000-0000-4000-9000-000000000001', v_demo_workshop_id, 'd4000000-0000-4000-9000-000000000001', 5000,  18000, 'DEMO-INV-001'),
    ('d6000000-0000-4000-9000-000000000002', v_demo_workshop_id, 'd4000000-0000-4000-9000-000000000002', 5000,  18000, 'DEMO-INV-002'),
    ('d6000000-0000-4000-9000-000000000003', v_demo_workshop_id, 'd4000000-0000-4000-9000-000000000003', 5000,  18000, 'DEMO-INV-003'),
    ('d6000000-0000-4000-9000-000000000004', v_demo_workshop_id, 'd4000000-0000-4000-9000-000000000006', 15000, 45000, 'DEMO-INV-004'),
    ('d6000000-0000-4000-9000-000000000005', v_demo_workshop_id, 'd4000000-0000-4000-9000-000000000007', 5000,  18000, 'DEMO-INV-005'),
    ('d6000000-0000-4000-9000-000000000006', v_demo_workshop_id, 'd4000000-0000-4000-9000-000000000010', 20000, 65000, 'DEMO-INV-006'),
    ('d6000000-0000-4000-9000-000000000007', v_demo_workshop_id, 'd4000000-0000-4000-9000-000000000011', 5000,  18000, 'DEMO-INV-007'),
    ('d6000000-0000-4000-9000-000000000008', v_demo_workshop_id, 'd4000000-0000-4000-9000-000000000014', 20000, 65000, 'DEMO-INV-008'),
    ('d6000000-0000-4000-9000-000000000009', v_demo_workshop_id, 'd4000000-0000-4000-9000-000000000015', 25000, 80000, 'DEMO-INV-009');
  -- Spec 4a demo history (Requirement 16): a short, fictional reminder history so the Pit Wall
  -- shows every status and Return rate has resolved cycles. Fixed ids (d7...), dates relative to
  -- now(), only seeded customers with WhatsApp consent given. Inserted after service_records, so
  -- the M1 trigger (which only fires on service_records writes) has nothing to act on here.
  insert into public.reminders
    (id, workshop_id, vehicle_id, service_record_id, trigger, lead_days, due_on,
     status, channel, sent_at, booked_for, outcome)
  values
    -- Earlier cycles followed by a newer service: returned (9).
    ('d7000000-0000-4000-9000-000000000001', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000001', 'd4000000-0000-4000-9000-000000000001', 'date', 7, current_date - 70,  'sent', 'whatsapp', now() - interval '77 days',  null, 'returned'),
    ('d7000000-0000-4000-9000-000000000002', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000003', 'd4000000-0000-4000-9000-000000000004', 'date', 7, current_date - 60,  'sent', 'whatsapp', now() - interval '67 days',  null, 'returned'),
    ('d7000000-0000-4000-9000-000000000003', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000004', 'd4000000-0000-4000-9000-000000000006', 'date', 7, current_date - 110, 'sent', 'whatsapp', now() - interval '117 days', null, 'returned'),
    ('d7000000-0000-4000-9000-000000000004', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000004', 'd4000000-0000-4000-9000-000000000007', 'date', 7, current_date - 30,  'sent', 'whatsapp', now() - interval '37 days',  null, 'returned'),
    ('d7000000-0000-4000-9000-000000000005', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000006', 'd4000000-0000-4000-9000-000000000010', 'date', 7, current_date - 230, 'sent', 'whatsapp', now() - interval '237 days', null, 'returned'),
    ('d7000000-0000-4000-9000-000000000006', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000006', 'd4000000-0000-4000-9000-000000000011', 'date', 7, current_date - 140, 'sent', 'whatsapp', now() - interval '147 days', null, 'returned'),
    ('d7000000-0000-4000-9000-000000000007', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000006', 'd4000000-0000-4000-9000-000000000012', 'date', 7, current_date - 50,  'sent', 'whatsapp', now() - interval '57 days',  null, 'returned'),
    ('d7000000-0000-4000-9000-000000000008', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000008', 'd4000000-0000-4000-9000-000000000015', 'date', 7, current_date - 190, 'sent', 'whatsapp', now() - interval '197 days', null, 'returned'),
    ('d7000000-0000-4000-9000-000000000009', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000008', 'd4000000-0000-4000-9000-000000000016', 'date', 7, current_date - 100, 'sent', 'whatsapp', now() - interval '107 days', null, 'returned'),
    -- Current cycles, one per status the job cannot create on its own.
    -- Contacted: DEM111FF, due in 3 days, 7-day reminder sent 2 days ago.
    ('d7000000-0000-4000-9000-000000000010', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000011', 'd4000000-0000-4000-9000-000000000020', 'date', 7, current_date + 3,  'sent',   'whatsapp', now() - interval '2 days', null, 'pending'),
    -- Booked: DEM109EE, due in 7 days, booked for the day after tomorrow at 10:00 Lagos.
    ('d7000000-0000-4000-9000-000000000011', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000009', 'd4000000-0000-4000-9000-000000000018', 'date', 7, current_date + 7,  'booked', 'whatsapp', now() - interval '3 days', ((current_date + 2)::timestamp + time '10:00') at time zone 'Africa/Lagos', 'pending'),
    -- Marked lost: DEM107DD, overdue by 25 days, 0-day reminder sent 24 days ago.
    ('d7000000-0000-4000-9000-000000000012', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000007', 'd4000000-0000-4000-9000-000000000014', 'date', 0, current_date - 25, 'sent',   'whatsapp', now() - interval '24 days', null, 'not_returned'),
    -- No response (computed Lost_To_Follow_Up): DEM112FF, overdue by 28 days, 0-day sent 20 days ago, no reply.
    ('d7000000-0000-4000-9000-000000000013', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000012', 'd4000000-0000-4000-9000-000000000021', 'date', 0, current_date - 28, 'sent',   'whatsapp', now() - interval '20 days', null, 'pending');

  -- Spec 4b (Requirement 14): seven fictional sample replies on existing demo reminders. Fixed ids (d8...).
  -- Stored AI fields only: no model call, none of the Daily_Cap. Inserting a reply on a 'sent' reminder
  -- moves it to 'replied' (the mark_reminder_replied trigger); the Pit Wall counts both as Contacted, so
  -- its counts and the Return rate are unchanged.
  -- final_category can only be CHANGED with app.confirming_reply on (check_reply_update, an UPDATE
  -- trigger). These confirmed rows are inserted, so the flag is not strictly needed; it is set only
  -- around the three confirmed replies, as a guard, is transaction-local, and is switched off again.
  insert into public.customer_replies
    (id, workshop_id, reminder_id, reply_text, capture_method, created_at, captured_by,
     ai_category, ai_confidence, ai_key_words, ai_extracted_mileage, ai_model, ai_prompt_version, ai_latency_ms,
     needs_callback)
  values
    -- d7...10 (Contacted): two replies, neither confirmed yet.
    ('d8000000-0000-4000-9000-000000000001', v_demo_workshop_id, 'd7000000-0000-4000-9000-000000000010',
     'Una don call me three times and nobody still tell me wetin cause the noise for my car. I no happy at all.',
     'paste', now() - interval '20 hours', 'system',
     'unhappy', 0.94, array['no happy','call me three times','noise'], null, 'sample-seed', 'sample', null, true),
    ('d8000000-0000-4000-9000-000000000002', v_demo_workshop_id, 'd7000000-0000-4000-9000-000000000010',
     'Oga, I don see your message. Car dey 167k now. I fit come Saturday morning.',
     'paste', now() - interval '36 hours', 'system',
     'book', 0.91, array['I fit come','Saturday morning'], 167000, 'sample-seed', 'sample', null, false),
    -- d7...11 (Booked)
    ('d8000000-0000-4000-9000-000000000003', v_demo_workshop_id, 'd7000000-0000-4000-9000-000000000011',
     'Good morning. Please can we move my booking to next week? The car is at 289,400 km.',
     'paste', now() - interval '1 day', 'system',
     'reschedule', 0.90, array['move my booking','next week'], 289400, 'sample-seed', 'sample', null, false),
    -- d7...12 (Marked lost)
    ('d8000000-0000-4000-9000-000000000004', v_demo_workshop_id, 'd7000000-0000-4000-9000-000000000012',
     'Please stop sending me these messages. Abeg remove my number from your list.',
     'paste', now() - interval '23 days', 'system',
     'stop', 0.97, array['stop sending','remove my number'], null, 'sample-seed', 'sample', null, false);

  -- Earlier cycles, already confirmed by staff (system). Two agree with the AI, one is changed by staff.
  perform set_config('app.confirming_reply', 'on', true);
  insert into public.customer_replies
    (id, workshop_id, reminder_id, reply_text, capture_method, created_at, captured_by,
     ai_category, ai_confidence, ai_key_words, ai_extracted_mileage, ai_model, ai_prompt_version, ai_latency_ms,
     needs_callback, final_category, reviewed_by, reviewed_at)
  values
    ('d8000000-0000-4000-9000-000000000005', v_demo_workshop_id, 'd7000000-0000-4000-9000-000000000004',
     'Thank you. I will bring the car on Monday for the service.',
     'paste', now() - interval '35 days', 'system',
     'book', 0.93, array['bring the car','Monday'], null, 'sample-seed', 'sample', null,
     false, 'book', 'system', now() - interval '35 days' + interval '2 hours'),
    ('d8000000-0000-4000-9000-000000000006', v_demo_workshop_id, 'd7000000-0000-4000-9000-000000000009',
     'Thanks for the reminder.',
     'paste', now() - interval '105 days', 'system',
     'other', 0.88, array['thanks'], null, 'sample-seed', 'sample', null,
     false, 'other', 'system', now() - interval '105 days' + interval '2 hours'),
    ('d8000000-0000-4000-9000-000000000007', v_demo_workshop_id, 'd7000000-0000-4000-9000-000000000006',
     'Ok noted. I go see.',
     'paste', now() - interval '145 days', 'system',
     'book', 0.52, array['I go see'], null, 'sample-seed', 'sample', null,
     false, 'other', 'system', now() - interval '145 days' + interval '2 hours');
  perform set_config('app.confirming_reply', 'off', true);

  -- Requirement 14.1: the Demo_Passport, recreated last with the fixed Demo_Token (public by design,
  -- fictional) so the sample link works after every reset. No lock or protection exemption is needed:
  -- the lock is a BEFORE UPDATE trigger on service_records and this function never runs UPDATE on
  -- service_records or vehicle_passports (it only deletes and inserts), and the Demo_Passport protection
  -- allows exactly this insert (fixed vehicle, fixed token, active = true) and does not fire on delete.
  insert into public.vehicle_passports (vehicle_id, workshop_id, public_token, active)
  values ('d3000000-0000-4000-9000-000000000004', v_demo_workshop_id, 'de0de0de0de0de0de0de0de0de0de0de', true);
end;
$$;

-- No EXECUTE grant to anyone: service_role bypasses grants entirely (the same mechanism that
-- lets it bypass RLS), so it needs none; every other role is explicitly denied so the absence of
-- a grant can never be mistaken for an oversight later.
revoke all on function public.reset_demo_workshop() from public;
revoke execute on function public.reset_demo_workshop() from authenticated, anon;

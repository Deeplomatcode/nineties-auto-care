# Design Document

## Overview

Spec 3 builds one AWS Lambda function, `daily-reminder-job`, deployed by its own AWS SAM stack
(separate from the frontend's `amplify.jsonc`/`npm run deploy:preview` path), invoked once a day
by an Amazon EventBridge Scheduler `ScheduleV2` event. The function calls the Amplify Gen 3 Data
API as `service_role` (an `awsCredentialsProvider` client, no publishable key), exactly the
pattern already verified against the real deployed preview backend in Spec 1's and Spec 2's test
suites. In one run it: resets the public demo to a clean slate (environment-configured), writes
`odometer_readings.error_pct` for any reading that qualifies, recomputes every vehicle's
`km_per_day` (D23's three tiers), and creates `queued` reminders for whichever Due_Cycle has
reached its most urgent unreached lead time. It also extends the existing GitHub Actions uptime
workflow with a demo-login health check.

This is the first Lambda and the first EventBridge Scheduler schedule in the project (D9). No
other AWS service is added without asking first — in particular, the demo password is kept
entirely outside any new AWS service (D29, withdrawn, see below), once it turned out the Lambda
has no IAM action available to call for restoring it in the first place.

## Key decisions

| Decision | Why |
|---|---|
| One Lambda function, one SAM stack, deployed and versioned independently of the frontend | Matches the documented pattern (`backend-lambda-deploy.md`): "Deploy your app first, with `aws amplifygen3 deploy`, and then the function" — each has its own release cadence and rollback path |
| The job is one handler with four internal steps run in a fixed order (reset → error_pct → km/day → reminders), not four separate Lambda invocations | A single invocation keeps the steps' required ordering (Requirement 9.7) trivially correct — there is no risk of EventBridge invoking step 3 before step 2 finishes, which four separate scheduled triggers would have to coordinate around |
| Due_Cycle selection, Effective_Days_To_Due, the lead-time rule, the tier-1 rule and the `error_pct` formula are all pure, framework-free TypeScript functions in `src/lib/` (reused unchanged from the Lambda's handler and from the test suite) | Same reasoning as Spec 2's normalisers: a pure function with no network dependency is trivial to property-test at high iteration counts, and the Lambda bundles the exact same code the tests already proved correct, not a reimplementation |
| The job reads every vehicle/service-record/reading/consent row it needs with a small number of broad `service_role` queries at the start of a step, rather than one query per vehicle | `service_role` bypasses RLS, so there is no per-row access check to avoid; a handful of table-wide reads per run (bounded by the Demo_Workshop plus however many real workshops exist) costs nothing meaningful against the free plan's BCU allowance, and keeps the Lambda's own logic simple and easy to reason about end to end |
| The demo password lives only in `.secrets/demo-password`, the user's password manager, and the GitHub Actions secret `DEMO_PASSWORD` — no AWS secret-storage service of any kind (D29, withdrawn) | Once the password-restore IAM finding (below) showed no narrow action exists for the Lambda to call, nothing automated was left that would ever read a stored copy — adding Parameter Store (or Secrets Manager) for a value nothing reads would be an unneeded new AWS service, not a free one worth adding anyway |
| The Reminder_Job never sets the Demo_User's password, in either direction | No documented, resource-scoped IAM action exists for that control-plane call (verified against the AWS Service Authorization Reference, not assumed) — see "Password restore," below |
| Due_Cycle's SQL selection uses `distinct on (vehicle_id) ... order by vehicle_id, last_service_date desc nulls last, created_at desc`, read once per run, not a per-vehicle query | Postgres's `distinct on` is the direct, set-based expression of "latest row per vehicle, by this ordering" — exactly Requirement 2's rule — and avoids N+1 queries for a workshop with many vehicles |
| `error_pct` is computed from a snapshot of each vehicle's `km_per_day` taken before the km/day recomputation step runs in the same invocation | The literal mechanism behind Requirement 6.1/6.2: a snapshot `Map<vehicleId, kmPerDay>` built once at the start of the run, read by the `error_pct` step, never touched by the km/day step |

## Atomic demo reset: a database function, not raw SQL over the Data API

**Corrected 14 Dec (delete order).** The SQL below is the function as it now stands, after
`migrations/20261214160914_reset_demo_workshop_fk_order.sql`. The first version deleted
`reminders` and `customer_replies` after `service_records`, so once the job had created any demo
reminder every reset failed (SQLSTATE 23503). It also deleted `workshop_members` explicitly
inside the owned-workshop loop, which `private.check_last_owner()` refuses for a sole owner
(P0001). Deletes now run children before parents across every foreign key into these tables,
and members go with their workshop through `ON DELETE CASCADE`.

**Corrected from the previous draft:** the Data API has no path for executing an arbitrary SQL
script (`seed-demo-workshop.sql`'s own statements) — it only ever speaks PostgREST-style
`/rest/<table>` calls and `POST /rest/rpc/<fn>` for a database function. A Lambda calling the
Data API as `service_role` can delete and insert rows table by table, but cannot submit raw SQL
over that API at all, and cannot practically or atomically replicate `seed-demo-workshop.sql`'s
full logic (18+ statements with `on conflict do nothing`, cross-table id references, `select ...
from auth."user" where email = ...`) as a sequence of separate Data API calls with any
transactional guarantee between them.

**Fix: one new Postgres function, `reset_demo_workshop()`, holding the reset-and-reseed logic in
one transaction, callable only by `service_role`.** `seed-demo-workshop.sql` itself is rewritten
to call this same function, so there is exactly one place the Demo_Workshop's seed data is
defined — the file and the Lambda both invoke it, neither duplicates its content.

```sql
-- migrations/<timestamp>_reset_demo_workshop_function.sql
--
-- reset_demo_workshop(): deletes every row belonging to the Demo Workshop and to any other
-- workshop the Demo_User (demo@example.com) owns, then reseeds the Demo Workshop to exactly its
-- documented fictional starting state — all in one transaction, so a visitor or the nightly job
-- never sees a half-deleted or half-reseeded state, and a failure partway through rolls back to
-- the state before the reset started rather than leaving the demo broken.
--
-- SECURITY DEFINER (like create_workshop and get_vehicle_passport): the tables this function
-- deletes from grant no DELETE to `authenticated` or `anon` at all (Spec 1's design), so the
-- function must run with elevated privilege to perform the delete step; the elevated privilege
-- is scoped to exactly this one function's body, not handed out as a general grant.
--
-- EXECUTE is revoked from PUBLIC, authenticated and anon explicitly, and granted to no role at
-- all: service_role bypasses every grant and policy by construction (per the Amplify Gen 3 Data
-- API's own documented behaviour), so it can call this function with no EXECUTE grant whatsoever
-- — the same mechanism that already lets service_role bypass RLS applies equally to a function's
-- own EXECUTE privilege. The absence of a grant to any real role is itself the access control:
-- there is no role a normal signed-in user (including an owner or manager of any real workshop)
-- could hold that would let them call this function, by construction, not by a policy check
-- inside the function body.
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
      delete from public.reminders          where workshop_id = v_owned_workshop;
      delete from public.service_costs      where workshop_id = v_owned_workshop;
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
  delete from public.reminders          where workshop_id = v_demo_workshop_id;
  delete from public.service_costs      where workshop_id = v_demo_workshop_id;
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

  insert into public.vehicles (id, workshop_id, customer_id, make, model, year, vehicle_use, plate_normalised, fuel_type, current_mileage, mileage_updated_at, km_per_day_source) values
    ('d3000000-0000-4000-9000-000000000001', v_demo_workshop_id, 'd1000000-0000-4000-9000-000000000001', 'Demo', 'Saloon',    2016, 'private',     'DEM101AA', 'petrol', 58000,  now() - interval '1 day', 'default'),
    ('d3000000-0000-4000-9000-000000000002', v_demo_workshop_id, 'd1000000-0000-4000-9000-000000000002', 'Demo', 'Hatchback', 2018, 'private',     'DEM102AA', 'petrol', 32000,  now() - interval '1 day', 'default'),
    ('d3000000-0000-4000-9000-000000000003', v_demo_workshop_id, 'd1000000-0000-4000-9000-000000000003', 'Demo', 'Saloon',    2015, 'ride_hailing','DEM103BB', 'petrol', 149500, now() - interval '1 day', 'default'),
    ('d3000000-0000-4000-9000-000000000004', v_demo_workshop_id, 'd1000000-0000-4000-9000-000000000004', 'Demo', 'SUV',       2014, 'private',     'DEM104BB', 'petrol', 95200,  now() - interval '1 day', 'default'),
    ('d3000000-0000-4000-9000-000000000005', v_demo_workshop_id, 'd1000000-0000-4000-9000-000000000005', 'Demo', 'Hatchback', 2019, 'private',     'DEM105CC', 'petrol', 21000,  now() - interval '1 day', 'default'),
    ('d3000000-0000-4000-9000-000000000006', v_demo_workshop_id, 'd1000000-0000-4000-9000-000000000006', 'Demo', 'Pickup',    2017, 'commercial',  'DEM106CC', 'diesel', 142000, now() - interval '1 day', 'default'),
    ('d3000000-0000-4000-9000-000000000007', v_demo_workshop_id, 'd1000000-0000-4000-9000-000000000007', 'Demo', 'Saloon',    2013, 'private',     'DEM107DD', 'petrol', 118000, now() - interval '1 day', 'default'),
    ('d3000000-0000-4000-9000-000000000008', v_demo_workshop_id, 'd1000000-0000-4000-9000-000000000008', 'Demo', 'Bus',       2012, 'fleet',       'DEM108DD', 'diesel', 310000, now() - interval '1 day', 'default'),
    ('d3000000-0000-4000-9000-000000000009', v_demo_workshop_id, 'd1000000-0000-4000-9000-000000000008', 'Demo', 'Bus',       2013, 'fleet',       'DEM109EE', 'diesel', 287000, now() - interval '1 day', 'default'),
    ('d3000000-0000-4000-9000-000000000010', v_demo_workshop_id, 'd1000000-0000-4000-9000-000000000009', 'Demo', 'Hatchback', 2020, 'private',     'DEM110EE', 'petrol', 12000,  now() - interval '1 day', 'default'),
    ('d3000000-0000-4000-9000-000000000011', v_demo_workshop_id, 'd1000000-0000-4000-9000-000000000010', 'Demo', 'Saloon',    2016, 'ride_hailing','DEM111FF', 'petrol', 165000, now() - interval '1 day', 'default'),
    ('d3000000-0000-4000-9000-000000000012', v_demo_workshop_id, 'd1000000-0000-4000-9000-000000000011', 'Demo', 'Pickup',    2015, 'commercial',  'DEM112FF', 'diesel', 176000, now() - interval '1 day', 'default'),
    ('d3000000-0000-4000-9000-000000000013', v_demo_workshop_id, 'd1000000-0000-4000-9000-000000000012', 'Demo', 'Bus',       2011, 'fleet',       'DEM113GG', 'diesel', 342000, now() - interval '1 day', 'default'),
    ('d3000000-0000-4000-9000-000000000014', v_demo_workshop_id, 'd1000000-0000-4000-9000-000000000004', 'Demo', 'Hatchback', 2021, 'private',     'DEM114GG', 'petrol', 8000,   now() - interval '1 day', 'default'),
    ('d3000000-0000-4000-9000-000000000015', v_demo_workshop_id, 'd1000000-0000-4000-9000-000000000007', 'Demo', 'SUV',       2018, 'private',     'DEM115HH', 'petrol', 46000,  now() - interval '1 day', 'default');

  insert into public.service_records (id, workshop_id, vehicle_id, last_service_date, service_interval_days, last_service_mileage, mileage_interval, service_type, technician, status, notes) values
    ('d4000000-0000-4000-9000-000000000001', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000001', current_date - 160, 90, 56500,  3000, 'Oil and filter change',   'Demo Technician', 'completed', 'Demo record'),
    ('d4000000-0000-4000-9000-000000000002', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000001', current_date - 20,  90, 58000,  3000, 'Oil and filter change',   'Demo Technician', 'completed', 'Demo record'),
    ('d4000000-0000-4000-9000-000000000003', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000002', current_date - 85,  90, 32000,  3000, 'Oil and filter change',   'Demo Technician', 'completed', 'Demo record'),
    ('d4000000-0000-4000-9000-000000000004', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000003', current_date - 150, 90, 145000, 3000, 'Oil and filter change',   'Demo Technician', 'completed', 'Demo record'),
    ('d4000000-0000-4000-9000-000000000005', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000003', current_date - 30,  90, 146500, 3000, 'Tyre rotation',           'Demo Technician', 'completed', 'Demo record'),
    ('d4000000-0000-4000-9000-000000000006', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000004', current_date - 200, 90, 93500,  3000, 'Brake pads replacement',  'Demo Technician', 'completed', 'Demo record'),
    ('d4000000-0000-4000-9000-000000000007', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000004', current_date - 120, 90, 94800,  3000, 'Oil and filter change',   'Demo Technician', 'completed', 'Demo record'),
    ('d4000000-0000-4000-9000-000000000008', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000004', current_date - 40,  90, 95200,  3000, 'Tyre rotation',           'Demo Technician', 'completed', 'Demo record'),
    ('d4000000-0000-4000-9000-000000000009', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000005', current_date - 5,   90, 21000,  3000, 'Oil and filter change',   'Demo Technician', 'completed', 'Demo record'),
    ('d4000000-0000-4000-9000-000000000010', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000006', current_date - 320, 90, 134000, 3000, 'Full service',            'Demo Technician', 'completed', 'Demo record'),
    ('d4000000-0000-4000-9000-000000000011', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000006', current_date - 230, 90, 137500, 3000, 'Oil and filter change',   'Demo Technician', 'completed', 'Demo record'),
    ('d4000000-0000-4000-9000-000000000012', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000006', current_date - 140, 90, 140200, 3000, 'Brake pads replacement',  'Demo Technician', 'completed', 'Demo record'),
    ('d4000000-0000-4000-9000-000000000013', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000006', current_date - 100, 90, 142000, 3000, 'Tyre rotation',           'Demo Technician', 'completed', 'Demo record'),
    ('d4000000-0000-4000-9000-000000000014', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000007', current_date - 115, 90, 115000, 3000, 'Full service',            'Demo Technician', 'completed', 'Demo record'),
    ('d4000000-0000-4000-9000-000000000015', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000008', current_date - 280, 90, 300000, 3000, 'Full service',            'Demo Technician', 'completed', 'Demo record'),
    ('d4000000-0000-4000-9000-000000000016', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000008', current_date - 190, 90, 305000, 3000, 'Brake pads replacement',  'Demo Technician', 'completed', 'Demo record'),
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
    ('d5000000-0000-4000-9000-000000000004', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000003', 145000, now() - interval '150 days', 'service_visit', 'system'),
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
    ('d5000000-0000-4000-9000-000000000016', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000008', 300000, now() - interval '280 days', 'service_visit', 'system'),
    ('d5000000-0000-4000-9000-000000000017', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000008', 305000, now() - interval '190 days', 'service_visit', 'system'),
    ('d5000000-0000-4000-9000-000000000018', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000008', 310000, now() - interval '100 days', 'service_visit', 'system'),
    ('d5000000-0000-4000-9000-000000000019', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000009', 287000, now() - interval '83 days',  'service_visit', 'system'),
    ('d5000000-0000-4000-9000-000000000020', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000010', 12000,  now() - interval '15 days',  'service_visit', 'system'),
    ('d5000000-0000-4000-9000-000000000021', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000011', 165000, now() - interval '87 days',  'service_visit', 'system'),
    ('d5000000-0000-4000-9000-000000000022', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000012', 173000, now() - interval '118 days', 'service_visit', 'system'),
    ('d5000000-0000-4000-9000-000000000023', v_demo_workshop_id, 'd3000000-0000-4000-9000-000000000013', 342000, now() - interval '10 days',  'service_visit', 'system');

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
end;
$$;

-- No EXECUTE grant to anyone: service_role bypasses grants entirely (the same mechanism that
-- lets it bypass RLS), so it needs none; every other role is explicitly denied so the absence of
-- a grant can never be mistaken for an oversight later.
revoke all on function public.reset_demo_workshop() from public;
revoke execute on function public.reset_demo_workshop() from authenticated, anon;
```

**Finding on deleting `consents` rows, checked before writing the function above, as required.**
Spec 1's own design (`data-foundation/design.md`, "Key decisions") states plainly: "`consents`
has no UPDATE/DELETE grant at all... Makes the append-only rule a grant fact, not a
trust-the-app-code fact." Checking `migrations/20261210212228_customers_and_consents.sql`
directly confirms it: `grant select on public.consents to authenticated; grant insert (...) on
public.consents to authenticated;` — no `UPDATE` or `DELETE` grant to `authenticated` or `anon`
anywhere. **This is a restriction on those two roles specifically, not an absolute
database-level immutability.** `service_role` (and, equivalently, a `SECURITY DEFINER`
function's elevated body) bypasses grants entirely, the same mechanism that lets it bypass RLS —
and the existing isolation test suite's own cleanup helper (`tests/helpers.ts`'s `Cleanup`
class) already relies on exactly this: it deletes `consents` rows via `serviceClient()` once a
test is done, specifically because `authenticated` cannot. `reset_demo_workshop()`'s `delete
from public.consents where workshop_id = ...` statements are therefore consistent with Spec 1's
own established pattern, not a new exception being carved out — the append-only guarantee holds
for every real signed-in user and the anonymous caller exactly as designed; it was never meant
to apply to `service_role`'s own administrative cleanup path, which Spec 1 already uses this way.

**`seed-demo-workshop.sql` becomes a one-line caller of the same function**, so the file and the
Lambda share one source of truth and can never drift apart:

```sql
-- seed-demo-workshop.sql (rewritten)
--
-- Runs the same reset_demo_workshop() function the Reminder_Job calls nightly, as service_role,
-- so the manually-run file and the automated job can never define the Demo Workshop's seed
-- state differently. See migrations/<timestamp>_reset_demo_workshop_function.sql for the
-- function's own definition and the documented fictional data it creates.
--
-- PREREQUISITE: the Demo_User must exist BEFORE running this (SQL cannot set a password):
--   cat .secrets/demo-password | aws amplifygen3 local backend user create \
--     --email demo@example.com --email-verified
-- If the user does not exist yet, the function skips the workshop_members row (no error).
--
-- Only service_role can call this function (no EXECUTE grant to any other role); `backend seed`
-- runs every seed file as service_role already, so this works unchanged from the CLI.
select public.reset_demo_workshop();
```

This removes `seed-demo-workshop.sql`'s own ~230 lines of duplicated `insert` statements
entirely — the function is now the only place that data is written out, and the file is reduced
to the one call that was always its real purpose.

### Required tests for `reset_demo_workshop()`

1. **Who can call it.** An integration example test asserting `service_role` can execute
   `reset_demo_workshop()` successfully (local, and a `{ numRuns: 5 }`-style single-shot smoke
   call against preview once deployed, matching Spec 1's local-vs-preview iteration convention),
   and that `authenticated` (any role, including a real owner/manager of a real workshop),
   `anon`, and the Demo_User's own signed-in client all get `42501 permission denied` (no
   `EXECUTE` grant exists for any of them) when attempting `rpc('reset_demo_workshop')`. The
   Demo_User's own client is tested explicitly, not assumed to behave like any other
   `authenticated` caller, since it is the one identity a leaked password could let someone
   reach directly (`records-and-import/design.md`'s own residual-risk framing) — proving even
   that caller cannot invoke the reset closes the one path that would matter if the password did
   leak.
2. **Deleting `consents` rows works as designed, not by accident.** An integration example test
   seeding a Demo_Workshop with at least one `consents` row (both a `given` and a `withdrawn`
   row for the same customer, matching the real seed data's own Amaka case), calling
   `reset_demo_workshop()` as `service_role`, and asserting the old `consents` rows are gone and
   the reseeded ones match the documented state — proving the "finding" above in running code,
   not only in the design's own prose.
3. **Atomicity under a forced failure.** An integration example test that makes the function's
   own transaction fail partway through — the most direct way to force this without editing the
   function itself is a temporary, test-only `before insert` trigger on one of the tables the
   reseed step writes late (for example `service_costs`, the last table reseeded) that raises an
   exception for one specific row's `invoice_reference`, installed and removed by the test around
   its one call — then asserting the Demo_Workshop's data is **completely unchanged** from
   whatever it was before the call (still mid-reset, not half-reseeded), proving the function's
   implicit transaction actually rolls back rather than leaving a partially-deleted or
   partially-reseeded workshop.
4. **Other workshops are untouched.** An integration example test seeding a non-demo workshop
   (with its own customers, vehicles, service records and consents) alongside the Demo_Workshop,
   calling `reset_demo_workshop()`, and asserting the non-demo workshop's every row, in every
   table, is byte-for-byte identical before and after the call — not merely "still exists," but
   unchanged in every column.

## D29 — withdrawn: no automated reader after the password-restore IAM finding

D29 originally proposed AWS Systems Manager Parameter Store for the demo password. **Withdrawn,
by the user's own instruction, once the next section's finding was in**: since no narrow IAM
action exists to let the Lambda set the Demo_User's password at all, the Lambda never reads the
password either — there is no automated reader left that Parameter Store would actually serve.
Standing up a new AWS service (Systems Manager, however free at this scale) for a value nothing
automated reads would be exactly the kind of unneeded addition the project's "ask before adding
a service" rule exists to prevent.

**The demo password instead lives in exactly three places, all already established by Spec 2,
none of them new:**

1. `.secrets/demo-password` — the local file `vite.config.ts` reads at build time to inline
   `__DEMO_PASSWORD__` into the deployed frontend bundle (unchanged from Spec 2).
2. The user's own password manager — the durable record a human reads from to run the manual
   restore command, replacing Parameter Store's withdrawn role as that durable copy.
3. The GitHub Actions encrypted repository secret `DEMO_PASSWORD` — read only by the
   Demo_Login_Health_Check (below), kept in sync by hand with the other two whenever the
   password changes.

No AWS service beyond Amplify, the Amplify Bedrock integration, this one Lambda function and
this one EventBridge Scheduler schedule is added by this spec, for any reason, following from
this withdrawal.

## Password restore: no narrow IAM action exists — dropped from the Lambda, kept as a manual step

**Verified against the authoritative source, not assumed.** The AWS Service Authorization
Reference's own page for this service — [Actions, resources, and condition keys for AWS Amplify
Gen 3](https://docs.aws.amazon.com/service-authorization/latest/reference/list_amplifygen3.html)
(service prefix `amplifygen3`) — lists every IAM action the service defines. Searching that
page's full action list for anything matching "User," "Auth," "Password" or "Backend" returns
**zero results**: there is no `amplifygen3:EditUser`, `amplifygen3:SetUserPassword`, or any
other action corresponding to `backend user edit`'s password-setting call. The skill's own
reference set independently confirms this gap (`backend-auth-users.md` documents the CLI
behaviour of `backend user create|list|get|edit|delete` in detail, but never names a specific
IAM action gating any of them).

**Consequence: there is no resource-scoped IAM permission to grant the Lambda for this one
operation.** The only way to let the function call it at all would be to grant it some
unacceptably broad surface, which the project's least-privilege rule rules out. Per the user's
instruction: **the automatic password-restore capability is dropped from the Reminder_Job
entirely.** `runDemoReset` (below) performs the data reset and reseed only; it never attempts to
change the Demo_User's password. The password is restored only by:

1. **The Demo_Login_Health_Check** (unchanged in intent, see below) catching a broken demo
   password within 15 minutes and failing the uptime workflow, which triggers the user's
   existing phone/email alerting.
2. **The documented manual restore command** (`docs/build-diary.md`), run by hand by whoever is
   already authorized to administer the AWS account — the same `nineties-comp` profile every
   other manual `aws amplifygen3` command in this project already uses. No new IAM role is
   created for this path, because none can be scoped narrower than what already exists, given
   the gap just evidenced.

This also simplifies Requirement 9.6 in practice: the Demo_Reset step never touches the
Demo_User's password at all, in either direction, so there is nothing to get wrong about
"restore, never rotate" inside the job itself — the password is simply outside the Reminder_Job's
responsibility now.

## Backend-pause prevention: what is actually documented

Requirement 12 asks this to be stated honestly rather than assumed. The skill's own reference
(`backend-environments.md`) says: "On the free plan, an unused backend is paused. Once none of
its branches has been used for 7 days, the service pauses the app's whole backend, every
branch," and names `BCU-hours this month` / `Last used` (via `app get`/`branch get`) as the
measures of "use." **The documentation does not state, at the level of an individual request
type, whether a `service_role`-signed Data API call specifically counts toward that "used"
measure**, as distinct from, say, only counting traffic through the deployed frontend's own
pages. No other reference file in the skill narrows this further.

Given that gap, this design's position: the Reminder_Job's own daily run issues real reads and
writes against the Postgres database behind the Data API (the same database `BCU-hours` and
`Last used` are measured against, per the same doc), not merely a ping against an unrelated
endpoint — so by any reasonable reading of "used," it should count. But "should" is not
"documented to," so this design does not add any automated AWS-side check for it: **GitHub
Actions has no AWS credentials configured anywhere in this project** (the uptime workflow only
ever calls the public site URL with plain `curl`), so a workflow step that calls `aws
amplifygen3 app get` would need new IAM credentials wired into GitHub Actions — itself a bigger
change than the thing it is trying to verify cheaply, and outside this spec's scope to add
without being asked.

**Instead: a one-time manual verification task, in this spec's own task list, not an ongoing
automated check.** After the Reminder_Job's first scheduled run on preview (Checkpoint
reached in the tasks that follow this design), run `aws amplifygen3 app get --app
nineties-auto-care --profile nineties-comp --region eu-west-1 --output json` by hand and confirm
`Backend.DatabaseUsage.Last used` moved to a timestamp around 02:00 Africa/Lagos (01:00 UTC) that
day — direct, one-time evidence that the job's own traffic does register as backend activity,
rather than an assumption either way. If it does, the daily job's own existence is the
pause-prevention mechanism, with no further monitoring added. If it does not, that is itself the
signal to revisit this section with real evidence instead of guessing at a fix in advance.

## Architecture

```mermaid
flowchart TB
    subgraph Scheduler["Amazon EventBridge Scheduler"]
        Sched["ScheduleV2: cron(0 2 * * ? *), timezone Africa/Lagos"]
    end

    subgraph Lambda["AWS Lambda: daily-reminder-job"]
        Handler["handler()"]
        Step1["1. reset_demo_workshop() RPC (configured env only)"]
        Step2["2. Write error_pct (pre-run km/day snapshot)"]
        Step3["3. Recompute km_per_day (D23 tiers)"]
        Step4["4. Create queued reminders"]
        Handler --> Step1 --> Step2 --> Step3 --> Step4
    end

    subgraph DataAPI["Amplify Gen 3 Data API (preview branch)"]
        RLS["RLS bypassed: service_role"]
        ResetFn[/"reset_demo_workshop() — no EXECUTE grant to any role"/]
    end

    Sched -- "invoke" --> Handler
    Step1 -- "POST /rest/rpc/reset_demo_workshop" --> ResetFn
    Handler -- "service_role, SigV4, awsCredentialsProvider" --> RLS
    RLS --> Business[("workshops, vehicles, service_records,\nodometer_readings, reminders, consents")]

    subgraph CI["GitHub Actions"]
        Secret[/"secrets.DEMO_PASSWORD (GitHub-managed, no AWS service)"/]
        Uptime["uptime.yml: site 200 + demo sign-in + sign-out"]
        Secret --> Uptime
    end
    Uptime -. "signs in, then out, as Demo_User" .-> DataAPI
```

## Components and interfaces

### Pure functions (`src/lib/`, new in this spec)

- **`dueCycle.ts`** — `selectDueCycle(records: ServiceRecordRow[]): ServiceRecordRow | null`:
  given every `service_records` row for one vehicle, returns the one row latest by
  `last_service_date` (nulls last), then `created_at`, among rows with `status !== 'cancelled'`;
  `null` if none qualify. A thin SQL counterpart (`distinct on (vehicle_id) order by vehicle_id,
  last_service_date desc nulls last, created_at desc`) does the same selection server-side for
  the Lambda's actual query; the TypeScript function is the property-test target and a
  from-scratch reference implementation the SQL is checked against with fixed scenarios.
- **`effectiveDaysToDue.ts`** — `estimatedCurrentMileage(lastReadingKm, kmPerDay, daysSince):
  number` (Requirement 3.1); `effectiveDaysToDue(input: { nextDueDate, nextDueMileage,
  estimatedCurrentMileage, kmPerDay, today }): { days: number; trigger: 'date' | 'mileage' } |
  null` implementing Requirement 3's whichever-is-smaller rule, the `'date'`-wins tie-break, and
  the one-sided cases when only one figure is available; `null` when neither applies.
- **`leadTime.ts`** — `LEAD_TIMES = [30, 14, 7, 0] as const`;
  `nextLeadTimeToFire(effectiveDays: number, existingLeadDays: readonly number[]): number | null`
  implementing Requirement 4's "smallest unreached `L` with `effectiveDays <= L`, skip if any
  existing `lead_days <= L`" rule, returning `null` when no new reminder should fire. Also
  exports `validateConfiguredLeadTimes(configured: number[]): number[]` (Requirement 7), which
  throws with a clear message if any configured value is outside `{30, 14, 7, 0}`.
- **`kmPerDayTiers.ts`** (extends the existing `src/lib/kmPerDay.ts`, which keeps its tier-3
  constants unchanged) — `hasEnoughOwnHistory(readings: OdometerReadingRow[]): boolean`
  (Requirement 5.1: at least 2 confirmed readings, earliest and latest at least 14 days apart);
  `tier1Rate(readings): number | null` (the own-history rate, or `null` if
  `hasEnoughOwnHistory` is false); `clampTier1Rate(rate: number): number | null` (Requirement
  5.2: `null` — meaning "fall through" — for a computed rate `< 0` or `> 1000`, otherwise the
  rate unchanged); `workshopAverageRate(vehiclesOfSameUse: { tier1Rate: number | null }[]):
  number | null` (Requirement 5's tier 2: the mean of every tier-1-eligible vehicle's own rate in
  the workshop for that `vehicle_use`, `null` unless at least 5 such vehicles qualify);
  `resolveKmPerDayTier(...)` composing all three tiers into one `{ value: number; source:
  'own_history' | 'workshop_average' | 'default' }` result.
- **`estimateError.ts`** — `estimateErrorPct(r1: { readingKm, readAt }, r2: { readingKm, readAt
  }, kmPerDayBeforeRun: number): number` implementing Requirement 6.1's exact formula.

Every one of these is exported with no import from `@aws-amplifygen3/*` or any network/DOM API,
so the Lambda's `index.mjs` and the test suite both import the same file unchanged, matching the
precedent Spec 2 set for `normalisePhone`/`normalisePlate`/`validateRow`.

### Lambda handler (`functions/daily-reminder-job/index.mjs`)

```js
// Pseudocode shape; exact field names match the pure functions' real signatures above.
export const handler = async () => {
  const admin = createClient(process.env.AMPLIFY_BACKEND_URL, { awsCredentialsProvider: fromNodeProviderChain() })
  const env = process.env.RESET_TARGET_ENV // 'preview' | 'production', set per deployed stack

  await runDemoReset(admin, env)                 // step 1 — Requirement 9
  const kmPerDaySnapshot = await loadKmPerDaySnapshot(admin)
  await writeEstimateErrors(admin, kmPerDaySnapshot) // step 2 — Requirement 6, uses the snapshot
  await recomputeKmPerDay(admin)                 // step 3 — Requirement 5
  await createReminders(admin)                   // step 4 — Requirements 2-4
}
```

Each of the four `run*`/`create*`/`recompute*`/`write*` functions is itself a thin orchestration
layer: it fetches the rows it needs with `service_role`, calls the matching pure function from
`src/lib/` per row (or per vehicle, or per Due_Cycle), and issues the resulting
insert/update/delete calls. None of the decision logic itself lives in these orchestration
functions — they are glue, so the pure functions stay the single source of truth the test suite
exercises directly.

### Demo reset (`runDemoReset`)

1. Reads `RESET_TARGET_ENV` (a Lambda environment variable, one value per deployed stack copy —
   `preview` for the preview stack, `production` for a later production stack) to decide which
   environment's backend this invocation's `AMPLIFY_BACKEND_URL` actually points at; the function
   itself runs identically regardless, since it always operates against whatever backend its own
   `AMPLIFY_BACKEND_URL` names (set per-stack at `sam deploy` time, the same pattern
   `backend-lambda-deploy.md` documents) — there is no cross-environment branching inside the
   function body itself, only a single backend per deployed copy.
2. Calls `admin.rpc('reset_demo_workshop')` — one Data API call to the database function defined
   above, which performs the entire delete-then-reseed sequence in one transaction, server-side.
   The Lambda issues no per-table delete or insert calls of its own for the reset; the function
   is the single source of truth for what "reset" means, shared with the manually-run
   `seed-demo-workshop.sql`.
3. Does **not** touch the Demo_User's password in either direction — see "Password restore,"
   above, for why that capability was dropped from this step entirely.

### Reminder creation (`createReminders`)

1. One query selects every vehicle's current Due_Cycle (the `distinct on` query above).
2. For each Due_Cycle, fetch its vehicle's latest confirmed `odometer_readings` row (if any),
   `vehicles.km_per_day`, and the owning customer's current `service_reminders` consent (via
   `current_consents`).
3. Compute `effectiveDaysToDue`; if it yields a result, compute `nextLeadTimeToFire` against that
   Due_Cycle's existing `reminders` rows (fetched in the same initial batch, keyed by
   `service_record_id`).
   **Consent rule (decided 14 Dec):** a customer counts as Consent_Given when at least one
   channel's current `service_reminders` consent is `given`. A withdrawal on one channel does
   not block reminders that another channel still permits. The reminder row itself names no
   channel, so **Spec 4's send step must send only on channels whose current consent is
   `given`, trying the customer's `preferred_channel` first when it is one of them**, and must
   never send on a withdrawn channel.
4. WHERE consent is given AND a lead time result exists, insert one `reminders` row with
   `status = 'queued'`, the computed `lead_days`, `trigger`, and `due_on`.

## Infrastructure as code

### SAM template (`functions/template.yaml`)

```yaml
AWSTemplateFormatVersion: '2010-09-09'
Transform: AWS::Serverless-2016-10-31

Parameters:
  BackendUrl:
    Type: String
  BranchArn:
    Type: String
  ResetTargetEnv:
    Type: String
    AllowedValues: [preview, production]
  ReminderLeadDays:
    Type: String
    Default: '30,14,7,0'
    Description: Comma-separated reminder lead times in days, each one of 30, 14, 7, 0. An invalid value is logged and the default is used.

Resources:
  DailyReminderJob:
    Type: AWS::Serverless::Function
    # Pre-bundled by `npm run build:job` (esbuild, run from the repo root so the bundle includes
    # src/lib/ and both dependencies). Deploy only with `npm run deploy:job:preview`, which always
    # rebuilds first. No sam build step: SAM packages this folder as it is.
    Properties:
      CodeUri: daily-reminder-job/dist/
      Handler: index.handler
      Runtime: nodejs22.x
      Architectures: [arm64]
      Timeout: 60
      MemorySize: 256
      Environment:
        Variables:
          AMPLIFY_BACKEND_URL: !Ref BackendUrl
          RESET_TARGET_ENV: !Ref ResetTargetEnv
          REMINDER_LEAD_DAYS: !Ref ReminderLeadDays
      # Explicit role (14 Dec): SAM's generated role always attaches AWSLambdaBasicExecutionRole,
      # which allows logs:* on every log group. This one grants only what the function needs.
      Role: !GetAtt DailyReminderJobRole.Arn
      Events:
        Daily:
          Type: ScheduleV2
          Properties:
            ScheduleExpression: 'cron(0 2 * * ? *)'
            ScheduleExpressionTimezone: Africa/Lagos

  # Same logical ID as the role SAM generated before, so CloudFormation updates it in place.
  DailyReminderJobRole:
    Type: AWS::IAM::Role
    Properties:
      AssumeRolePolicyDocument:
        Version: '2012-10-17'
        Statement:
          - Effect: Allow
            Principal:
              Service: lambda.amazonaws.com
            Action: sts:AssumeRole
      Policies:
        - PolicyName: ConnectToBackendBranch
          PolicyDocument:
            Version: '2012-10-17'
            Statement:
              - Sid: ConnectToBackendBranch
                Effect: Allow
                Action: amplifygen3:Connect
                Resource: !Ref BranchArn

  # Separate from the role so there is no cycle (role -> function -> log group -> role).
  DailyReminderJobLogsPolicy:
    Type: AWS::IAM::Policy
    Properties:
      PolicyName: WriteOwnLogGroupOnly
      Roles:
        - !Ref DailyReminderJobRole
      PolicyDocument:
        Version: '2012-10-17'
        Statement:
          - Sid: WriteOwnLogGroupOnly
            Effect: Allow
            Action:
              - logs:CreateLogStream
              - logs:PutLogEvents
            Resource: !GetAtt DailyReminderJobLogGroup.Arn

  DailyReminderJobLogGroup:
    Type: AWS::Logs::LogGroup
    Properties:
      LogGroupName: !Sub '/aws/lambda/${DailyReminderJob}'
      RetentionInDays: 30

Outputs:
  FunctionName:
    Value: !Ref DailyReminderJob
  FunctionArn:
    Value: !GetAtt DailyReminderJob.Arn
```

- **Schedule fix:** `ScheduleExpressionTimezone: Africa/Lagos` makes the `cron` expression itself
  read in Lagos local time, not UTC — the previous draft wrote `cron(0 1 * * ? *)` as if it still
  needed to be the UTC-converted value, which would have fired at 01:00 Lagos time (02:00 UTC)
  instead of 02:00 Lagos time once combined with the timezone field. The corrected expression is
  `cron(0 2 * * ? *)`, read directly as 02:00, every day, in Africa/Lagos.
- **No AWS secret-storage permissions on this function at all.** The demo password is read only
  by the GitHub Actions health check (below), from a GitHub-managed secret, never by the Lambda —
  the Lambda neither restores the password (see "Password restore," above) nor reads it for any
  other reason, and D29 is withdrawn, so there is no AWS-side store to grant access to in the
  first place.
- **Packaging (changed 14 Dec):** SAM's built-in esbuild step copies only `CodeUri` to a temp
  folder, so it cannot reach `src/lib/` (`sam build` failed with "Could not resolve
  ../../src/lib/*.ts"). The handler is therefore pre-bundled by `npm run build:job`: esbuild, run
  from the repo root, writes one file, `functions/daily-reminder-job/dist/index.mjs`, containing
  the handler, every `src/lib/*.ts` pure function it imports and both dependencies. `CodeUri`
  points at `dist/`, and `sam deploy --template-file template.yaml` uploads that folder as it is
  (no `sam build` step). The Lambda still runs exactly the `src/lib` files the tests import;
  nothing hand-maintains a second copy. The only supported deploy is `npm run deploy:job:preview`
  (`scripts/deploy-job.sh`): account check, `backend info`, `build:job`, a check that no
  `.secrets/` value is in the bundle, `sam validate --lint`, then `sam deploy`. It always rebuilds,
  so a stale bundle cannot ship. `dist/` is git-ignored.
- **Log retention:** an explicit `AWS::Logs::LogGroup` for `/aws/lambda/<function>` with 30-day
  retention (user decision, 14 Dec), instead of the never-expiring group Lambda would create.
- `ScheduleV2`'s own IAM role (which AWS SAM generates automatically for a `ScheduleV2` event,
  scoped by SAM to invoke only the function it is attached to) is the "scheduler role allowed
  only to invoke this one function" named in Requirement 1.7 — this is SAM's own default
  behavior for this event type, not a hand-written policy, and is confirmed by reading the
  generated stack's IAM role in the task phase before this checkpoint closes.
- `ResetTargetEnv` is supplied per `sam deploy --parameter-overrides`, once per deployed stack
  copy (preview now; production later) — the same per-environment pattern
  `backend-lambda-deploy.md` documents for `BackendUrl`/`PublishableKey`.

### IAM permissions, named and justified

| Principal | Permission | Justification |
|---|---|---|
| `DailyReminderJob`'s execution role (`DailyReminderJobRole`, defined explicitly in the template since 14 Dec) | `amplifygen3:Connect` on the preview branch ARN only | The one permission the Lambda needs to call the Data API as `service_role` at all (`backend-lambda.md`); scoped to one branch ARN, not the account's whole Amplify surface |
| `DailyReminderJob`'s execution role | `logs:CreateLogStream` and `logs:PutLogEvents` on the function's own log group only (`DailyReminderJobLogsPolicy`, resource `!GetAtt DailyReminderJobLogGroup.Arn`) | Requirement 1.6. **Changed 14 Dec:** SAM's generated role always attaches the AWS managed `AWSLambdaBasicExecutionRole`, which the first preview deploy showed allows `logs:*` actions on every log group (`Resource: *`), not this one. The role is now written out by hand with no managed policy. `logs:CreateLogGroup` is not needed because the template creates the log group itself (30-day retention). The logs policy is a separate resource to avoid a role → function → log group → role cycle |
| `ScheduleV2`'s generated role | `lambda:InvokeFunction` on `DailyReminderJob`'s ARN only | SAM's own default for this event type; satisfies Requirement 1.7 by construction, confirmed by reading the deployed stack's generated role before the checkpoint closes |
| The Demo_Login_Health_Check (GitHub Actions) | A GitHub Actions encrypted repository secret, `DEMO_PASSWORD` (not an AWS IAM permission at all — no AWS credentials are configured in GitHub Actions for this project) | Kept in sync by hand with `.secrets/demo-password` and the user's password manager (D29 withdrawn: no AWS store to read from instead); see "Health check," below |
| The manual password-restore path | Whatever AWS identity runs `aws amplifygen3 backend user edit` (today: the `nineties-comp` profile's existing `AdministratorAccess`) | No narrower, documented IAM action exists for this one control-plane call — verified against the AWS Service Authorization Reference's own `amplifygen3` action list (see "Password restore," above); stated honestly rather than inventing a policy that cannot be verified against a real IAM action name |

**No principal in this spec is granted any `ssm:*` or `kms:*` permission, and no such permission
exists to grant: D29 is withdrawn.** The Lambda never reads the demo password; only the GitHub
Actions health check reads it, from a GitHub-managed secret — so no AWS credentials of any kind
are needed in GitHub Actions for this spec.

## Migrations

**One new migration is proposed**, to let `error_pct`'s "never recomputed once set" rule
(Requirement 6.3) be enforced as a database fact rather than only as application logic the
Lambda must remember to honor correctly every time:

```sql
-- migrations/<timestamp>_odometer_readings_error_pct_immutable.sql
--
-- Once odometer_readings.error_pct is set (non-null), it must never be changed again — the
-- Reminder_Job's own rule (Requirement 6.3) that a reading's estimate error is written once,
-- by the next run after the reading arrives, and never recomputed. Enforcing this as a trigger,
-- not only as application logic, means a future bug in the job (or a different future writer)
-- cannot silently corrupt a previously-recorded accuracy figure; it fails loudly instead.
--
-- odometer_readings already has no UPDATE grant to `authenticated` at all (Spec 1), so this
-- trigger's only real audience is `service_role` (the Reminder_Job itself) and any other
-- service_role caller, since service_role bypasses grants and RLS alike, matching the same
-- reasoning Spec 1's `block_workshop_id_change` trigger already uses for the same table.
create or replace function private.block_error_pct_change()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.error_pct is not null and new.error_pct is distinct from old.error_pct then
    raise exception 'error_pct cannot be changed once set (odometer_readings.id = %)', old.id;
  end if;
  return new;
end;
$$;

create trigger odometer_readings_block_error_pct_change
  before update on public.odometer_readings
  for each row execute function private.block_error_pct_change();
```

- This does not touch any existing grant, policy, column or index — it adds one trigger function
  and one trigger, both new objects, to an existing table. No Spec 1 migration file is edited.
- `error_pct` itself already exists as a nullable `numeric` column on `odometer_readings` (Spec
  1's migration `0003`); this migration adds no column.
- **Not applied until the user approves it separately**, per the project's standing rule and
  Requirement 11.3.

No other migration is needed: `reminders.lead_days`'s existing `check (lead_days in (30,14,7,0))`
and `unique (service_record_id, lead_days)` constraints (Spec 1) already cover Requirement 4's
domain and uniqueness needs exactly; `vehicles.km_per_day`/`km_per_day_source` already exist with
the right shape (Spec 1); nothing about the Due_Cycle rule needs a schema change, since it is a
selection rule over existing columns, not a new fact to store.

## Health check: extending the uptime workflow

`.github/workflows/uptime.yml` gains one additional step, after the existing site-200 check,
within the same job (so the two checks share one scheduled run and one alerting path). The
`apikey` header name is confirmed directly from the skill's own documented raw-HTTP example
(`backend-auth-data-api.md`: `curl ... -H "apikey: $KEY" ...`), not assumed. Sign-in and sign-out
both use the SDK (`@aws-amplifygen3/backend-client-js`, already a project dependency) rather than
hand-rolled `curl` for the sign-in call, because the raw-HTTP sign-out endpoint path is not
documented anywhere in the skill's reference set, while the SDK's `auth.signOut()` method is the
same call Spec 2's own `signOutUser()` (`src/auth.ts`) already uses successfully against this
backend — reusing a verified, working call instead of guessing at an undocumented raw path:

```yaml
      # The script needs the repo and the backend client package, which the site-200 check does
      # not, so the job checks out and installs first (added 14 Dec: the step as first designed
      # would fail on the runner, with no checkout and no node_modules).
      - name: Check out the repository
        uses: actions/checkout@v4
      - name: Set up Node.js
        uses: actions/setup-node@v4
        with:
          node-version: 22
          cache: npm
      - name: Install dependencies
        run: npm ci --ignore-scripts --no-audit --no-fund
      - name: Sign in as the demo user, then sign out
        env:
          BACKEND_URL: ${{ vars.BACKEND_URL }}
          PUBLISHABLE_KEY: ${{ vars.PUBLISHABLE_KEY }}
          DEMO_PASSWORD: ${{ secrets.DEMO_PASSWORD }}
        run: node .github/scripts/demo-login-health-check.mjs
```

```js
// .github/scripts/demo-login-health-check.mjs
import { createClient } from '@aws-amplifygen3/backend-client-js'

const client = createClient(process.env.BACKEND_URL, process.env.PUBLISHABLE_KEY)
const { error: signInError } = await client.auth.signIn.email({
  email: 'demo@example.com',
  password: process.env.DEMO_PASSWORD,
})
if (signInError) {
  console.error('❌ Demo sign-in failed:', signInError.code ?? signInError.status ?? 'unknown error')
  process.exit(1)
}
console.log('✅ Demo sign-in works')

const { error: signOutError } = await client.auth.signOut()
if (signOutError) {
  // The sign-in already succeeded (the real check this step exists for); a sign-out failure is
  // logged but does not fail the workflow — it would otherwise alert on a session cleanup
  // problem as if the demo itself were broken, which it is not.
  console.warn('⚠️ Sign-out after the successful check did not complete cleanly:', signOutError.code ?? 'unknown error')
}
```

- `DEMO_PASSWORD` is a GitHub Actions **encrypted repository secret** (`secrets.DEMO_PASSWORD`,
  set once via the GitHub UI or `gh secret set`, never committed, and kept in step with
  `.secrets/demo-password` and the user's password manager by hand whenever any one of the three
  changes — D29's withdrawal means there is no fourth, AWS-side copy to keep in sync) — GitHub's
  own secret masking means a value matching it is automatically
  redacted from the workflow's log output if it were ever accidentally logged, which satisfies
  Requirement 11.4 by platform behaviour as well as by this script never logging
  `process.env.DEMO_PASSWORD` itself (only each call's `error.code`/`error.status`, never the
  error's full object, since some SDK error shapes could otherwise echo request details).
- **Runner cost (14 Dec):** every 15-minute run now also checks out the repo and runs `npm ci`
  (cached), which uses more GitHub Actions minutes than the `curl`-only site check did. The
  install uses `--ignore-scripts`, so no package install script runs in the workflow.
- `BACKEND_URL`/`PUBLISHABLE_KEY` are plain (non-secret) repository variables (`vars.*`),
  matching the existing `vars.APP_URL` pattern the workflow already uses for the site-200 check.
- The script signs out after a successful sign-in, so the health check never leaves a session
  open on the backend; the sign-in failure path exits before any session exists to close.
- A failed sign-in fails the whole workflow run, which already triggers the user's existing
  phone/email alerting (Requirement 11.3) — no new alerting channel is added. A sign-out failure
  alone does not fail the run, since the thing this check exists to catch (a broken demo
  password) has already been proven not to be the case by that point.
- This step is read-only against the backend's business data (a sign-in/sign-out pair creates
  and ends a session, not a row); it runs on the existing 15-minute schedule, so a broken demo is
  caught within 15 minutes, not once a day.

## Error handling

| Situation | What happens | Where it's defined |
|---|---|---|
| A configured Lead_Time outside `{30,14,7,0}` (`REMINDER_LEAD_DAYS`, set by the `ReminderLeadDays` stack parameter, default `30,14,7,0`), or a value that is not a comma-separated list of whole numbers | **Changed 14 Dec by the user's decision:** the job logs one structured error line (`step: "config"`) naming the bad value, runs every step with the default `30,14,7,0`, then ends the invocation as failed so the misconfiguration is visible in Lambda. This replaces the earlier "throw at the start of the run" rule, so a configuration mistake never stops real customers' reminders (Requirement 7.2, reworded to match) | `parseLeadDaysSetting` in `src/lib/leadTime.ts`, `runNightlyJob` |
| A Due_Cycle has neither a usable date nor mileage figure | `effectiveDaysToDue` returns `null`; no reminder is created for that cycle this run, no error | `effectiveDaysToDue` |
| `reset_demo_workshop()`'s reseed step fails partway (a constraint violation) | The whole transaction rolls back (the function's own `plpgsql` body is one implicit transaction), leaving the Demo_Workshop exactly as it was before the call; the handler logs one structured error line (`{"level":"error","step":"demo_reset",...}`), still runs the later steps (`error_pct`, km/day, reminders), then ends the invocation as failed so the failure is visible in Lambda and AWS may retry it. **Changed 14 Dec by the user's decision:** a demo-data failure must not stop real customers' reminders. This replaces the earlier rule that no later step ran after a failed reset. The next scheduled run (or a retry) resets again from a consistent (if stale) state | `reset_demo_workshop()`'s own transactional body |
| Step 2 (`error_pct`) fails, wholly or for some vehicles (or the km/day snapshot it needs cannot be read) | The failure is logged as a structured error line; km/day and reminders still run; the invocation ends as failed. **Added 14 Dec by the user's decision, with one safeguard:** km/day is not recomputed for any vehicle whose `error_pct` is still unwritten (for every vehicle if that is unknown). Recomputing first would make the next run measure those readings against the new rate, and `error_pct` can never be corrected once written (Requirements 6.2 and 6.3) | `runNightlyJob` in `functions/daily-reminder-job/index.mjs`, `StepError.pendingVehicleIds` |
| Step 3 (km/day) fails for some or all vehicles | Logged; reminders still run using each vehicle's last stored `km_per_day` (or its vehicle use's default when none is stored); the invocation ends as failed. Safe because the stored rate is the one the previous run used, and a vehicle whose update failed keeps it unchanged. A failed update never leaves a half-written value (each vehicle is one update) | `runNightlyJob`, `recomputeKmPerDay` |
| Step 4 (reminders) fails for some Due_Cycles | Each failed insert is logged and the others still go ahead; the invocation ends as failed. A duplicate-key rejection (SQLSTATE 23505, a reminder that already exists) is not a failure | `createReminders` |
| The uptime workflow's demo sign-in step fails | The script exits 1, failing the whole run and the user's existing alert; no sign-out is attempted, since no session was created | `.github/scripts/demo-login-health-check.mjs` |
| The uptime workflow's demo sign-out call fails after a successful sign-in | Logged as a warning; the workflow run still succeeds, since the check this step exists for (can the demo sign in) already passed | `.github/scripts/demo-login-health-check.mjs` |

## Data models

No new table and no new column. Every row this spec reads or writes already exists in Spec 1's
schema (`workshops`, `workshop_members`, `customers`, `consents`, `vehicles`,
`odometer_readings`, `service_records`, `reminders`) and Spec 2's own writes to it. The one
schema change this spec proposes is behavioural, not structural: a `BEFORE UPDATE` trigger on
`odometer_readings` (see "Migrations", above) that rejects any change to an already-non-null
`error_pct`, enforcing Requirement 6.3 as a database fact. No column, index, grant or policy on
`odometer_readings` or any other table changes.

| Table | Columns this spec reads | Columns this spec writes |
|---|---|---|
| `service_records` | `id`, `vehicle_id`, `status`, `last_service_date`, `created_at`, `next_due_date`, `next_due_mileage` | none |
| `odometer_readings` | `vehicle_id`, `reading_km`, `read_at`, `error_pct` | `error_pct` (once, only while null) |
| `vehicles` | `id`, `workshop_id`, `customer_id`, `vehicle_use`, `km_per_day`, `km_per_day_source` | `km_per_day`, `km_per_day_source` (only when the resolved tier's value differs from what is stored) |
| `current_consents` (view) | `customer_id`, `purpose`, `status` | none (read-only view, unchanged) |
| `reminders` | `service_record_id`, `lead_days` (existing rows, to decide what not to duplicate) | `workshop_id`, `vehicle_id`, `service_record_id`, `trigger`, `lead_days`, `due_on`, `status` (insert only, `status = 'queued'`) |
| `workshops`, `workshop_members`, `customers`, `consents`, `vehicles`, `odometer_readings`, `service_records`, `service_costs`, `reminders`, `customer_replies`, `vehicle_passports` (Demo_Reset only) | every column, for the Demo_Workshop and any workshop the Demo_User owns | deleted, then reinserted, all inside `reset_demo_workshop()` (called via `rpc()` by the Lambda, and via `select public.reset_demo_workshop();` by `seed-demo-workshop.sql`) |

## Correctness Properties

Each property is a universal statement, generated with fast-check at ≥100 iterations (local) /
5 iterations (preview smoke), mapped one-to-one to a decision above.

### Property 1: Due_Cycle selection

For all vehicles `v` and all sets of `service_records` rows belonging to `v`, `selectDueCycle`
returns the row with `status ≠ 'cancelled'` that is latest by `last_service_date` (nulls treated
as earliest), then by `created_at`, or `null` if no such row exists; no other row belonging to
`v` is ever used by any later step.

**Validates: Requirements 2.1, 2.2, 2.3**

### Property 2: Estimated current mileage arithmetic

For all last-confirmed-reading values `r`, all `km_per_day ≥ 0`, and all non-negative elapsed
day counts `d`, `estimatedCurrentMileage(r, km_per_day, d) = r + km_per_day × d`.

**Validates: Requirements 3.1**

### Property 3: Effective days to due, whichever is smaller

For all Due_Cycles with both a date figure and a mileage figure available,
`effectiveDaysToDue` returns the smaller of the two, with `trigger` naming whichever produced
it, and `trigger = 'date'` when the two are equal; for a Due_Cycle with only one figure
available, it returns that figure alone with the matching `trigger`; for a Due_Cycle with
neither, it returns `null`.

**Validates: Requirements 3.2, 3.3, 3.4, 3.5**

### Property 4: Smallest unreached lead time, no back-filling

For all effective-days values `e` and all sets of existing `lead_days` values `S` for a
Due_Cycle, `nextLeadTimeToFire(e, S)` returns the smallest `L ∈ {30,14,7,0}` such that `e ≤ L`
and no member of `S` is `≤ L`, or `null` if no such `L` exists; it never returns an `L` for which
some larger, unreached `L' > L` with `e ≤ L'` was skipped in a prior run.

**Validates: Requirements 4.1, 4.2, 4.3, 4.4, 4.5**

### Property 5: Tier-1 eligibility and clamp

For all generated sequences of confirmed `odometer_readings` for one vehicle, `hasEnoughOwnHistory`
returns true if and only if there exist two readings whose `read_at` values are at least 14 days
apart; `clampTier1Rate` returns `null` for any computed rate `< 0` or `> 1000`, and the rate
unchanged otherwise.

**Validates: Requirements 5.1, 5.2**

### Property 6: Three-tier fallback selection

For all generated per-workshop sets of vehicles sharing one `vehicle_use`, `resolveKmPerDayTier`
selects `own_history` when that vehicle's own Property 5 conditions hold; otherwise
`workshop_average` when at least 5 other vehicles of the same `vehicle_use` in the same workshop
satisfy Property 5 themselves; otherwise `default`, matching `src/lib/kmPerDay.ts`'s constant
for that `vehicle_use`.

**Validates: Requirements 5.3**

### Property 7: Estimate error formula

For all confirmed reading pairs `(R1, R2)` with `R1.read_at < R2.read_at`, and all
`km_per_day_before_run ≥ 0`, `estimateErrorPct(R1, R2, km_per_day_before_run)` equals
`(R2.readingKm − (R1.readingKm + km_per_day_before_run × daysBetween(R1.readAt, R2.readAt))) ÷
R2.readingKm × 100`.

**Validates: Requirements 6.1**

## Testing strategy

- **Due_Cycle selection** (Requirement 2, 14.3): property test generating sets of
  `service_records` rows (varying `status`, `last_service_date`, `created_at`) against
  `selectDueCycle`'s reference behavior; a fixed example test proving an older non-cancelled row
  with its own qualifying `next_due_date`/`next_due_mileage` never produces a reminder once a
  newer row exists for the same vehicle.
- **Effective_Days_To_Due** (Requirement 3, 14.1): property test over generated
  `next_due_date`/`next_due_mileage`/`current_mileage`/`km_per_day`/elapsed-days combinations,
  including the one-sided cases (only a date, only a mileage figure, neither).
- **Lead-time rule, no back-fill** (Requirement 4, 14.4): property test over generated
  effective-days values and sets of pre-existing `lead_days`, against `nextLeadTimeToFire`'s
  reference behavior; a fixed example test for the specific back-fill scenario (a cycle already
  past 30 and 14 days with no reminder created for either, reaching 7 days, must create only the
  7-day reminder, never a 30- or 14-day one).
- **km/day tiers and the tier-1 boundary** (Requirement 5, 14.2): property test over generated
  per-vehicle reading histories (count, day-gaps, computed rate) and per-workshop vehicle counts,
  including the exact 14-day and 5-vehicle boundaries and the 0/1000 clamp boundaries.
- **`error_pct` formula and ordering** (Requirement 6, 14.8, 14.9): property test for the formula
  itself over generated R1/R2/km_per_day combinations; an integration example test proving a
  reading that would also trigger a tier change in the same run still has its `error_pct`
  computed from the pre-run `km_per_day` value, by comparing the stored `error_pct` against both
  the pre-run and post-run rates and asserting it matches only the former.
- **Consent gating** (Requirement 4.6, 14.6): integration example test, a consent-withdrawn
  customer and a never-consented customer, across all four lead times, asserting zero reminders
  either way.
- **No duplicate/idempotency** (Requirement 6 job-level, 14.5): integration example test running
  the whole handler twice against the same seeded data, diffing every affected table's full
  contents before and after the second run and asserting no difference.
- **Demo reset correctness** (Requirement 9, 14.7): the four tests under "Required tests for
  `reset_demo_workshop()`" above — who can call it, that consent rows are correctly deleted,
  atomicity under a forced mid-function failure, and that other workshops are byte-for-byte
  unchanged — plus an integration example test seeding a non-demo workshop alongside a
  deliberately "dirtied" Demo_Workshop (extra rows, a second workshop owned by the Demo_User),
  running the reset, and asserting the Demo_Workshop and the extra workshop match
  `seed-demo-workshop.sql`'s documented state exactly.
- **Immutable `error_pct` migration**: a fixed example test attempting a `service_role` UPDATE of
  an already-set `error_pct` and asserting it is rejected with the trigger's own message.
- All tests run at `--test-concurrency=1`, matching Specs 1 and 2's convention.

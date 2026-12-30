-- add foreign key indexes
--
-- The preview database lint reported 9 foreign keys with no covering index (performance only).
-- Each index below is on the exact referencing columns of one foreign key, in the same order as the
-- constraint, so deletes and joins on the parent no longer scan the whole child table.
-- Plain btree indexes; no data, policy, trigger, function or constraint changes.
-- IF NOT EXISTS makes a second run harmless.

-- odometer_readings_vehicle_fk
create index if not exists odometer_readings_workshop_vehicle_idx
  on public.odometer_readings (workshop_id, vehicle_id);

-- reminders_service_record_fk
create index if not exists reminders_workshop_service_record_idx
  on public.reminders (workshop_id, service_record_id);

-- reminders_vehicle_fk
create index if not exists reminders_workshop_vehicle_idx
  on public.reminders (workshop_id, vehicle_id);

-- service_costs_service_record_fk
create index if not exists service_costs_workshop_service_record_idx
  on public.service_costs (workshop_id, service_record_id);

-- service_records_vehicle_fk
create index if not exists service_records_workshop_vehicle_idx
  on public.service_records (workshop_id, vehicle_id);

-- service_records_corrects_fk (a record that corrects another record)
create index if not exists service_records_workshop_corrects_record_idx
  on public.service_records (workshop_id, corrects_record_id);

-- vehicles_customer_fk
create index if not exists vehicles_workshop_customer_idx
  on public.vehicles (workshop_id, customer_id);

-- vehicle_passports_vehicle_fk
create index if not exists vehicle_passports_workshop_vehicle_idx
  on public.vehicle_passports (workshop_id, vehicle_id);

-- service_record_corrections_record_fk
create index if not exists service_record_corrections_workshop_record_idx
  on public.service_record_corrections (workshop_id, record_id);

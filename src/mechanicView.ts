// Mechanic_View: read-only vehicles and service records, using exactly the query shapes the
// design specifies (Requirement 8.3), plus "add mileage reading" (insert-only on
// odometer_readings). No query here ever names customers.*, consents.*, service_costs.*,
// labour_cost, total_cost or invoice_reference — enforced by the exhaustive query-shape test
// (tests/mechanic-view.test.ts), which scans this file's own source for exactly that.
import type { createClient } from '@aws-amplifygen3/backend-client-js'

export type MechanicClient = Pick<ReturnType<typeof createClient>, 'from'>

export interface MechanicVehicleRow {
  id: string
  make: string | null
  model: string | null
  year: number | null
  plate_normalised: string | null
  current_mileage: number | null
  vehicle_use: string | null
}

export interface MechanicServiceRecordRow {
  id: string
  vehicle_id: string
  last_service_date: string | null
  next_due_date: string | null
  next_due_mileage: number | null
  status: string | null
  service_type: string | null
}

export async function listMechanicVehicles(
  client: MechanicClient,
  workshopId: string,
): Promise<{ vehicles: MechanicVehicleRow[]; error: string | null }> {
  const { data, error } = await client
    .from('vehicles')
    .select('id, make, model, year, plate_normalised, current_mileage, vehicle_use')
    .eq('workshop_id', workshopId)
    .order('make')
  if (error) return { vehicles: [], error: "We couldn't load vehicles. Please try again." }
  return { vehicles: (data ?? []) as unknown as MechanicVehicleRow[], error: null }
}

export async function listMechanicServiceRecords(
  client: MechanicClient,
  vehicleId: string,
): Promise<{ records: MechanicServiceRecordRow[]; error: string | null }> {
  const { data, error } = await client
    .from('service_records')
    .select('id, vehicle_id, last_service_date, next_due_date, next_due_mileage, status, service_type')
    .eq('vehicle_id', vehicleId)
    .order('last_service_date', { ascending: false })
  if (error) return { records: [], error: "We couldn't load the service history. Please try again." }
  return { records: (data ?? []) as unknown as MechanicServiceRecordRow[], error: null }
}

export function validateMechanicReading(readingKm: string): string | null {
  const n = Number(readingKm)
  if (!readingKm.trim() || !Number.isInteger(n) || n < 0) return 'Enter a mileage of 0 or more.'
  return null
}

/** Adds a mileage reading. Mechanic_View's own readings are tagged 'staff' (the mechanic typed
 * it in, as distinct from a service visit's own reading, 'service_visit'). */
export async function addMechanicReading(
  client: MechanicClient,
  workshopId: string,
  vehicleId: string,
  readingKm: string,
): Promise<{ error: string | null }> {
  const invalid = validateMechanicReading(readingKm)
  if (invalid) return { error: invalid }
  const { error } = await client
    .from('odometer_readings')
    .insert({ workshop_id: workshopId, vehicle_id: vehicleId, reading_km: Number(readingKm), source: 'staff' })
  if (error) return { error: "We couldn't save this reading. Please try again." }
  return { error: null }
}

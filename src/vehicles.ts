// Vehicles: add/edit under an existing customer (owner/manager/service_adviser only; RLS enforces
// this too), with the plate normalised and vehicle_use shown as plain-English labels.
import type { createClient } from '@aws-amplifygen3/backend-client-js'
import { normalisePlate } from './lib/normalisePlate'
import type { VehicleUse } from './lib/kmPerDay'

export type VehicleClient = Pick<ReturnType<typeof createClient>, 'from'>

export interface VehicleSummary {
  id: string
  customer_id: string
  make: string | null
  model: string | null
  plate_normalised: string | null
  vehicle_use: string | null
  current_mileage: number | null
}

export interface VehicleDetails extends VehicleSummary {
  year: number | null
  vin: string | null
  fuel_type: string | null
  body_type: string | null
  current_mileage: number | null
  notes: string | null
}

/**
 * The four plain-English choices Requirement 6.5 names, each mapped to exactly one
 * `vehicles.vehicle_use` database value. No brand names anywhere in the label set.
 */
export const VEHICLE_USE_LABELS: Readonly<Record<VehicleUse, string>> = {
  private: 'Private',
  ride_hailing: 'Ride-hailing / taxi',
  commercial: 'Commercial (delivery, business)',
  fleet: 'Company / fleet',
}

export const VEHICLE_USE_OPTIONS: readonly VehicleUse[] = ['private', 'ride_hailing', 'commercial', 'fleet']

const VEHICLE_COLUMNS = 'id, customer_id, make, model, year, vehicle_use, plate_normalised, vin, fuel_type, body_type, current_mileage, notes'

export async function listVehiclesForCustomer(
  client: VehicleClient,
  customerId: string,
): Promise<{ vehicles: VehicleSummary[]; error: string | null }> {
  const { data, error } = await client
    .from('vehicles')
    .select('id, customer_id, make, model, plate_normalised, vehicle_use, current_mileage')
    .eq('customer_id', customerId)
    .order('make')
  if (error) return { vehicles: [], error: "We couldn't load this customer's vehicles. Please try again." }
  return { vehicles: (data ?? []) as unknown as VehicleSummary[], error: null }
}

export async function getVehicle(
  client: VehicleClient,
  vehicleId: string,
): Promise<{ vehicle: VehicleDetails | null; error: string | null }> {
  const { data, error } = await client.from('vehicles').select(VEHICLE_COLUMNS).eq('id', vehicleId).single()
  if (error || !data) return { vehicle: null, error: "We couldn't load this vehicle. Please try again." }
  return { vehicle: data as unknown as VehicleDetails, error: null }
}

export interface VehicleInput {
  make: string
  model: string
  year: string
  vehicleUse: VehicleUse
  plate: string
  vin: string
  fuelType: string
  /** Optional: only forms that show the body type choice set it (saloon, suv, pickup, hatchback, or '' for none). */
  bodyType?: string
  currentMileage: string
  notes: string
}

/** Returns a message if the form values are not usable, otherwise null. Runs before any network call. */
export function validateVehicle(input: VehicleInput): string | null {
  if (!VEHICLE_USE_OPTIONS.includes(input.vehicleUse)) return 'Choose how the vehicle is used.'
  if (input.year.trim()) {
    const y = Number(input.year)
    const thisYear = new Date().getFullYear()
    if (!Number.isInteger(y) || y < 1980 || y > thisYear + 1) return 'Enter a valid year.'
  }
  if (input.currentMileage.trim()) {
    const m = Number(input.currentMileage)
    if (!Number.isInteger(m) || m < 0) return 'Enter a mileage of 0 or more.'
  }
  return null
}

function toRow(input: VehicleInput) {
  return {
    make: input.make.trim() || null,
    model: input.model.trim() || null,
    year: input.year.trim() ? Number(input.year) : null,
    vehicle_use: input.vehicleUse,
    plate_normalised: input.plate.trim() ? normalisePlate(input.plate) : null,
    vin: input.vin.trim() || null,
    fuel_type: input.fuelType.trim() || null,
    // Only sent when the form supplied it, so editing from a screen without the select never clears it.
    ...(input.bodyType !== undefined ? { body_type: input.bodyType || null } : {}),
    current_mileage: input.currentMileage.trim() ? Number(input.currentMileage) : null,
    notes: input.notes.trim() || null,
  }
}

export async function addVehicle(
  client: VehicleClient,
  workshopId: string,
  customerId: string,
  input: VehicleInput,
): Promise<{ vehicle: VehicleDetails | null; error: string | null }> {
  const invalid = validateVehicle(input)
  if (invalid) return { vehicle: null, error: invalid }
  const { data, error } = await client
    .from('vehicles')
    .insert({ workshop_id: workshopId, customer_id: customerId, ...toRow(input) })
    .select(VEHICLE_COLUMNS)
    .single()
  if (error || !data) return { vehicle: null, error: "We couldn't save this vehicle. Please try again." }
  return { vehicle: data as unknown as VehicleDetails, error: null }
}

export async function editVehicle(
  client: VehicleClient,
  vehicleId: string,
  input: VehicleInput,
): Promise<{ vehicle: VehicleDetails | null; error: string | null }> {
  const invalid = validateVehicle(input)
  if (invalid) return { vehicle: null, error: invalid }
  const { data, error } = await client
    .from('vehicles')
    .update(toRow(input))
    .eq('id', vehicleId)
    .select(VEHICLE_COLUMNS)
    .single()
  if (error || !data) return { vehicle: null, error: "We couldn't save this vehicle. Please try again." }
  return { vehicle: data as unknown as VehicleDetails, error: null }
}

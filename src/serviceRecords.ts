// Service_Record_Form: records a completed service, its cost and the mileage read at the visit,
// atomically, via the record_service(...) Postgres function (migration
// 20261213090235_record_service_function.sql). One RPC call = one transaction: service_records +
// service_costs (if any cost field was given) + odometer_readings (if a visit mileage was given)
// + vehicles.current_mileage (only moved forward, never backward) all commit together or not at
// all. The function is SECURITY INVOKER, so every RLS policy on those tables still applies to the
// caller exactly as it would for separate client calls (a mechanic or an outside-workshop caller
// is rejected, the function grants nothing RLS does not already grant).
//
// The Default_Interval (Requirement 7.2/7.3): 3,000 km or 3 months (90 days), whichever comes
// first, pre-filled and independently editable, capped at 4,000 km / 6 months (180 days) on
// submission. This is a form default, not a database default or constraint (Spec 1's own
// mileage_interval/service_interval_days columns only check > 0).
import type { createClient } from '@aws-amplifygen3/backend-client-js'
import { activeReadings } from './lib/readings'

export type ServiceRecordClient = Pick<ReturnType<typeof createClient>, 'from' | 'rpc'>

export const DEFAULT_MILEAGE_INTERVAL = 3000
export const DEFAULT_SERVICE_INTERVAL_DAYS = 90
export const MAX_MILEAGE_INTERVAL = 4000
export const MAX_SERVICE_INTERVAL_DAYS = 180
export const DEFAULT_INTERVAL_LABEL = '3 months (90 days)'
export const MAX_INTERVAL_LABEL = '6 months (180 days)'

export interface ServiceRecordInput {
  serviceType: string
  lastServiceDate: string
  lastServiceMileage: string
  mileageInterval: string
  serviceIntervalDays: string
  technician: string
  notes: string
  labourCost: string
  totalCost: string
  invoiceReference: string
}

/** Today's date as YYYY-MM-DD, the shape an <input type="date"> and Spec 1's date column both
 * use. Takes the system clock so it can be stubbed in a test rather than hard-coding "today". */
export function todayIsoDate(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10)
}

/**
 * Default values shown on open: today's date, the Default_Interval (3,000 km / 90 days), and,
 * if given, the vehicle's own latest known mileage (vehicles.current_mileage) pre-filled as the
 * visit mileage — a service adviser overwrites it only when the real reading differs.
 */
export function defaultServiceRecordInput(currentMileage?: number | null): ServiceRecordInput {
  return {
    serviceType: '',
    lastServiceDate: todayIsoDate(),
    lastServiceMileage: currentMileage !== null && currentMileage !== undefined ? String(currentMileage) : '',
    mileageInterval: String(DEFAULT_MILEAGE_INTERVAL),
    serviceIntervalDays: String(DEFAULT_SERVICE_INTERVAL_DAYS),
    technician: '',
    notes: '',
    labourCost: '',
    totalCost: '',
    invoiceReference: '',
  }
}

/** Property 8: accepts an interval pair iff 0 < mileageInterval <= 4000 and 0 < serviceIntervalDays <= 180. */
export function isValidInterval(mileageInterval: number, serviceIntervalDays: number): boolean {
  return (
    Number.isFinite(mileageInterval) &&
    Number.isFinite(serviceIntervalDays) &&
    mileageInterval > 0 &&
    mileageInterval <= MAX_MILEAGE_INTERVAL &&
    serviceIntervalDays > 0 &&
    serviceIntervalDays <= MAX_SERVICE_INTERVAL_DAYS
  )
}

/**
 * Returns a message if the form values are not usable, otherwise null. Runs before any network
 * call. Every Spec 1-mandatory field for service_records (Requirement 7.4): vehicle_id is always
 * known from the page the form is reached from, so the only field this form itself must require
 * is service_type (there is no sensible completed-service record without naming the service);
 * last_service_date/last_service_mileage are optional in the database but, if entered, must be
 * valid, and the interval fields are checked against the cap whenever either is edited.
 */
export function validateServiceRecord(input: ServiceRecordInput): string | null {
  if (!input.serviceType.trim()) return 'Enter the type of service done.'
  const mileageInterval = Number(input.mileageInterval)
  const serviceIntervalDays = Number(input.serviceIntervalDays)
  if (!isValidInterval(mileageInterval, serviceIntervalDays)) {
    return `The service interval can be at most 4,000 km or ${MAX_INTERVAL_LABEL}. Edit it to within these limits.`
  }
  if (input.lastServiceMileage.trim()) {
    const m = Number(input.lastServiceMileage)
    if (!Number.isInteger(m) || m < 0) return 'Enter a mileage of 0 or more for the last service.'
  }
  if (input.labourCost.trim() && (!Number.isFinite(Number(input.labourCost)) || Number(input.labourCost) < 0)) {
    return 'Enter a labour cost of 0 or more.'
  }
  if (input.totalCost.trim() && (!Number.isFinite(Number(input.totalCost)) || Number(input.totalCost) < 0)) {
    return 'Enter a total cost of 0 or more.'
  }
  return null
}

export interface SavedServiceRecord {
  serviceRecordId: string
}

/** One row of a vehicle's service history, as shown on the customer page: latest first, with
 * the generated due-date/due-mileage columns (never written directly; Spec 1 computes them from
 * last_service_date/service_interval_days and last_service_mileage/mileage_interval). */
export interface ServiceHistoryRow {
  id: string
  service_type: string | null
  last_service_date: string | null
  last_service_mileage: number | null
  next_due_date: string | null
  next_due_mileage: number | null
  status: string | null
  /** Set when a correction replaced or withdrew this record (service-passport). Optional so older callers still type-check. */
  replaced_at?: string | null
  service_interval_days?: number | null
  mileage_interval?: number | null
}

/** Lists one vehicle's service history, latest first (Requirement: customer page per-vehicle
 * history). Reads only columns service_records already grants to owner/manager/service_adviser. */
export async function listServiceHistory(
  client: ServiceRecordClient,
  vehicleId: string,
): Promise<{ history: ServiceHistoryRow[]; error: string | null }> {
  const { data, error } = await client
    .from('service_records')
    .select(
      'id, service_type, last_service_date, last_service_mileage, next_due_date, next_due_mileage, status, replaced_at, service_interval_days, mileage_interval',
    )
    .eq('vehicle_id', vehicleId)
    .order('last_service_date', { ascending: false, nullsFirst: false })
  if (error) return { history: [], error: "We couldn't load the service history. Please try again." }
  return { history: (data ?? []) as unknown as ServiceHistoryRow[], error: null }
}

/**
 * The mileage to pre-fill when opening Service_Record_Form for a vehicle: the latest
 * odometer_readings row for that vehicle (by read_at), since that is the vehicle's true latest
 * known mileage — a service visit's own last_service_mileage, a mechanic's "staff" reading, or a
 * confirmed customer reply can all be more recent than vehicles.current_mileage was last set to.
 * Falls back to vehicles.current_mileage (passed in by the caller) when there is no reading yet.
 */
export async function getLatestMileage(
  client: Pick<ReturnType<typeof createClient>, 'from'>,
  vehicleId: string,
  fallback: number | null,
): Promise<number | null> {
  const { data, error } = await client
    .from('odometer_readings')
    .select('reading_km, read_at, voided_at')
    .eq('vehicle_id', vehicleId)
    .order('read_at', { ascending: false })
  if (error || !data) return fallback
  // A voided reading is never the vehicle's latest reading (Requirement 12.13).
  const latest = activeReadings(data as unknown as { reading_km: number; voided_at: string | null }[])[0]
  return latest ? latest.reading_km : fallback
}

/**
 * Submits the form via the atomic record_service RPC: one service_records row, one
 * service_costs row (only if a cost field was entered), one odometer_readings row for the visit
 * mileage (source: 'service_visit', only if a mileage was entered), and a vehicles.current_mileage
 * bump (only if the visit mileage is higher than what is already on file). All in one transaction.
 */
export async function submitServiceRecord(
  client: ServiceRecordClient,
  workshopId: string,
  vehicleId: string,
  input: ServiceRecordInput,
): Promise<{ result: SavedServiceRecord | null; error: string | null }> {
  const invalid = validateServiceRecord(input)
  if (invalid) return { result: null, error: invalid }

  const { data, error } = await client.rpc('record_service', {
    p_workshop_id: workshopId,
    p_vehicle_id: vehicleId,
    p_service_type: input.serviceType.trim(),
    p_last_service_date: input.lastServiceDate.trim() || null,
    p_last_service_mileage: input.lastServiceMileage.trim() ? Number(input.lastServiceMileage) : null,
    p_mileage_interval: Number(input.mileageInterval),
    p_service_interval_days: Number(input.serviceIntervalDays),
    p_technician: input.technician.trim() || null,
    p_notes: input.notes.trim() || null,
    p_labour_cost: input.labourCost.trim() ? Number(input.labourCost) : null,
    p_total_cost: input.totalCost.trim() ? Number(input.totalCost) : null,
    p_invoice_reference: input.invoiceReference.trim() || null,
  })
  if (error || !data) return { result: null, error: "We couldn't save this service. Please try again." }
  return { result: { serviceRecordId: data as unknown as string }, error: null }
}

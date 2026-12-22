// Reading history data layer (reply-capture-ai, task 23): lists a vehicle's mileage readings, voided
// ones included, and voids one. Every call uses the signed-in user's own client, so row-level security
// applies exactly as it is. The database is the real gate for a void (owner or manager only, caller's
// own id, a 3 to 200 character reason, voided_at set by the database); the checks here only give a
// friendly answer before a request is made. No raw error text ever reaches the screen.
import type { createClient } from '@aws-amplifygen3/backend-client-js'
import { validateVoidReason } from './lib/readings'
import type { WorkshopRole } from './workshops'

export type ReadingsClient = Pick<ReturnType<typeof createClient>, 'from'>

/** One row of a vehicle's reading history. The void fields are all null for an active reading. */
export interface ReadingRow {
  id: string
  reading_km: number
  read_at: string
  source: string | null
  voided_at: string | null
  voided_by: string | null
  void_reason: string | null
}

export const READINGS_LOAD_FAILED = "We couldn't load the mileage readings. Please try again."
export const VOID_NOT_ALLOWED = 'Only an owner or manager can void a reading.'
export const VOID_FAILED = "We couldn't void this reading. Nothing has changed. Please try again."
export const VOID_ALREADY_DONE = 'This reading is already voided, or you cannot change it. Please refresh the page.'

/** Only an owner or manager may void a reading (Requirement 12.1, 12.6). */
export function canVoidReadings(role: WorkshopRole | null): boolean {
  return role === 'owner' || role === 'manager'
}

/** A vehicle's readings, latest first, with the void columns. */
export async function listReadings(
  client: ReadingsClient,
  vehicleId: string,
): Promise<{ readings: ReadingRow[]; error: string | null }> {
  try {
    const { data, error } = await client
      .from('odometer_readings')
      .select('id, reading_km, read_at, source, voided_at, voided_by, void_reason')
      .eq('vehicle_id', vehicleId)
      .order('read_at', { ascending: false })
    if (error) return { readings: [], error: READINGS_LOAD_FAILED }
    return { readings: (data ?? []) as unknown as ReadingRow[], error: null }
  } catch {
    return { readings: [], error: READINGS_LOAD_FAILED }
  }
}

export type VoidResult = { ok: true } | { ok: false; message: string }

/**
 * Voids one reading: sets voided_by to the caller and the reason; the database sets voided_at.
 * The reading's figure, date and source are never touched. A mechanic or an adviser is refused here
 * before any request, and by the database if this check were ever skipped.
 */
export async function voidReading(
  client: ReadingsClient,
  role: WorkshopRole | null,
  userId: string | null,
  readingId: string,
  reason: string,
): Promise<VoidResult> {
  if (!canVoidReadings(role) || !userId) return { ok: false, message: VOID_NOT_ALLOWED }
  const checked = validateVoidReason(reason)
  if (!checked.ok) return { ok: false, message: checked.message }
  try {
    const { data, error } = await client
      .from('odometer_readings')
      .update({ voided_by: userId, void_reason: checked.reason })
      .eq('id', readingId)
      .select('id')
    if (error) return { ok: false, message: VOID_FAILED }
    // Row-level security hides a row the caller cannot void, or one that is already voided: no row back.
    if (!data || data.length === 0) return { ok: false, message: VOID_ALREADY_DONE }
    return { ok: true }
  } catch {
    return { ok: false, message: VOID_FAILED }
  }
}

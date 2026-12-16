// CSV import's data layer: fetches the duplicate-detection snapshot and writes confirmed rows,
// one at a time, through the normal `authenticated` Data API calls (Requirement 10.6) — the same
// RLS and grants a manually typed row goes through, no privileged or batched path.
import type { createClient } from '@aws-amplifygen3/backend-client-js'
import type { ExistingRecordsIndex } from './lib/findDuplicate'
import type { NormalisedRow } from './lib/validateRow'
import { CONSENT_CHANNELS } from './customers'

export type ImportClient = Pick<ReturnType<typeof createClient>, 'from' | 'rpc'>

/** Fetched once when the file is uploaded (Requirement 10.1's "existing records" side of
 * duplicate detection): only the columns findDuplicate needs, nothing beyond that. */
export async function fetchExistingRecords(
  client: ImportClient,
  workshopId: string,
): Promise<{ existing: ExistingRecordsIndex; error: string | null }> {
  const [customers, vehicles] = await Promise.all([
    client.from('customers').select('id, full_name, phone_e164').eq('workshop_id', workshopId),
    client.from('vehicles').select('id, customer_id, plate_normalised, vin, make, model').eq('workshop_id', workshopId),
  ])
  if (customers.error || vehicles.error) {
    return { existing: { customers: [], vehicles: [] }, error: "We couldn't check for duplicates. Please try again." }
  }
  const customerRows = (customers.data ?? []) as unknown as (ExistingRecordsIndex['customers'][number])[]
  const customerById = new Map(customerRows.map((c) => [c.id, c]))
  const vehicleRows = (vehicles.data ?? []) as unknown as Array<Omit<ExistingRecordsIndex['vehicles'][number], 'owner_name' | 'owner_phone'> & { customer_id: string }>
  return {
    existing: {
      customers: customerRows,
      vehicles: vehicleRows.map((v) => {
        const owner = customerById.get(v.customer_id)
        return { ...v, owner_name: owner?.full_name ?? null, owner_phone: owner?.phone_e164 ?? null }
      }),
    },
    error: null,
  }
}

/** What the Signed_In_User decided for a flagged Duplicate_Match row, or 'none' when the row had
 * no match to resolve. */
export type RowResolution = 'none' | 'skip' | 'link'

export interface ImportedIds {
  customerId: string
  vehicleId: string
}

export type ImportRowOutcome =
  | ({ kind: 'imported' } & ImportedIds)
  | ({ kind: 'imported-service-error'; reason: string } & ImportedIds)
  /** A plate/VIN match resolved as "Link to existing" (Checkpoint G Chrome-check fix): no new
   * customer or vehicle is created — the row's service history and odometer reading (if any)
   * are written to the existing vehicle, under its current owner. No ownership transfer. */
  | { kind: 'linked-to-vehicle'; vehicleId: string }
  | { kind: 'skipped' }
  | { kind: 'failed'; reason: string }

/**
 * Imports one confirmed row: customer (insert, or reuse the linked existing id) -> vehicle
 * (insert, or reuse the linked existing id) -> record_service (only if the row carries a full
 * service trio) -> consent (only if the row's consent column read Y). A row's own customer/vehicle
 * write succeeding while its service write fails is reported as 'imported-service-error', not
 * 'failed': the customer and vehicle are genuinely saved, so a plain 'failed' would mislead the
 * adviser into re-importing a row that would now show up as a duplicate. A successful import
 * returns the ids it wrote or reused, so a later row in the same file that matched this one
 * ("Add to row N's customer") can look them up without a round trip back to the database.
 *
 * A plate/VIN match resolved as "link" never creates a customer or vehicle (Checkpoint G
 * Chrome-check fix: this used to insert both, leaving an orphan customer with no vehicle,
 * counted as "Imported"). It only writes the row's own service history/odometer reading to the
 * vehicle `linkedVehicleId` already names, under that vehicle's current owner.
 */
export async function importOneRow(
  client: ImportClient,
  workshopId: string,
  row: NormalisedRow,
  resolution: RowResolution,
  linkedCustomerId: string | null,
  linkedVehicleId: string | null,
): Promise<ImportRowOutcome> {
  if (resolution === 'skip') return { kind: 'skipped' }

  // A plate/VIN match linked to an existing vehicle: write only service history/odometer to it,
  // nothing else. No customer or vehicle insert, on either branch below.
  if (resolution === 'link' && linkedVehicleId && !linkedCustomerId) {
    try {
      if (row.lastServiceDate && row.lastServiceMileage !== null && row.serviceType) {
        const { error } = await client.rpc('record_service', {
          p_workshop_id: workshopId,
          p_vehicle_id: linkedVehicleId,
          p_service_type: row.serviceType,
          p_last_service_date: row.lastServiceDate,
          p_last_service_mileage: row.lastServiceMileage,
          p_mileage_interval: row.mileageInterval,
          p_service_interval_days: row.serviceIntervalDays,
        })
        if (error) return { kind: 'failed', reason: "We couldn't save this row's service history." }
      }
      return { kind: 'linked-to-vehicle', vehicleId: linkedVehicleId }
    } catch {
      return { kind: 'failed', reason: "We couldn't save this row." }
    }
  }

  try {
    let customerId = resolution === 'link' ? linkedCustomerId : null
    if (!customerId) {
      const { data, error } = await client
        .from('customers')
        .insert({ workshop_id: workshopId, full_name: row.fullName, phone_e164: row.phone, whatsapp_e164: row.whatsapp, email: row.email })
        .select('id')
        .single()
      if (error || !data) return { kind: 'failed', reason: "We couldn't save this customer." }
      customerId = (data as { id: string }).id
    }

    let vehicleId = resolution === 'link' ? linkedVehicleId : null
    if (!vehicleId) {
      const { data, error } = await client
        .from('vehicles')
        .insert({
          workshop_id: workshopId,
          customer_id: customerId,
          make: row.make,
          model: row.model,
          year: row.year,
          vehicle_use: row.vehicleUse,
          plate_normalised: row.plate,
          vin: row.vin,
        })
        .select('id')
        .single()
      if (error || !data) return { kind: 'failed', reason: "We couldn't save this vehicle." }
      vehicleId = (data as { id: string }).id
    }

    if (row.consentGiven) {
      const { error } = await client
        .from('consents')
        // One row per channel in a single insert, as recordConsent does (D31: consent per channel).
        .insert(CONSENT_CHANNELS.map((channel) => ({
          workshop_id: workshopId,
          customer_id: customerId,
          channel,
          purpose: 'service_reminders',
          status: 'given',
          source: 'import (from workshop records)',
        })))
      // A consent-write failure does not fail the whole row: the customer and vehicle are
      // already saved, and consent can be recorded by hand afterward. Surfaced as a service-type
      // partial error, the same shape as a record_service failure, so the adviser sees it either way.
      if (error) return { kind: 'imported-service-error', reason: "We couldn't save the consent decision for this row.", customerId, vehicleId }
    }

    if (row.lastServiceDate && row.lastServiceMileage !== null && row.serviceType) {
      const { error } = await client.rpc('record_service', {
        p_workshop_id: workshopId,
        p_vehicle_id: vehicleId,
        p_service_type: row.serviceType,
        p_last_service_date: row.lastServiceDate,
        p_last_service_mileage: row.lastServiceMileage,
        p_mileage_interval: row.mileageInterval,
        p_service_interval_days: row.serviceIntervalDays,
      })
      if (error) return { kind: 'imported-service-error', reason: "We couldn't save this row's service history.", customerId, vehicleId }
    }

    return { kind: 'imported', customerId, vehicleId }
  } catch {
    return { kind: 'failed', reason: "We couldn't save this row." }
  }
}

export interface ImportSummaryCounts {
  imported: number
  importedServiceError: number
  linkedToVehicle: number
  skipped: number
  failed: number
}

export function summariseOutcomes(outcomes: readonly ImportRowOutcome[]): ImportSummaryCounts {
  const counts: ImportSummaryCounts = { imported: 0, importedServiceError: 0, linkedToVehicle: 0, skipped: 0, failed: 0 }
  for (const o of outcomes) {
    if (o.kind === 'imported') counts.imported++
    else if (o.kind === 'imported-service-error') counts.importedServiceError++
    else if (o.kind === 'linked-to-vehicle') counts.linkedToVehicle++
    else if (o.kind === 'skipped') counts.skipped++
    else counts.failed++
  }
  return counts
}

// Duplicate detection for CSV import (Requirement 10.1): checks phone, then plate, then VIN, in
// that order, against both earlier rows already seen in this upload and a snapshot of the
// workshop's existing customers/vehicles. The first field that matches, and which side it
// matched, is returned — never a count or a "most matches" heuristic, so the precedence stays
// exactly phone > plate > VIN regardless of how many fields happen to collide.
//
// Within-file duplicates (Checkpoint G Chrome-check fix): only a later row is flagged against an
// earlier one. The earlier occurrence is not itself a duplicate of anything yet — it is the
// first and only sighting of that phone/plate/VIN at the point it is checked — so it imports
// normally, exactly like a real adviser reading down a spreadsheet top to bottom.
import { toLocalPhoneFormat } from './display'
import type { NormalisedRow } from './validateRow'

export type MatchField = 'phone' | 'plate' | 'vin'
export type MatchSide = 'existing' | 'file'

export interface Match {
  field: MatchField
  side: MatchSide
  /** The id of the matched existing customer/vehicle row; null when the match is against an
   * earlier row in the same file (not saved yet at preview time). */
  existingId: string | null
  /** The 1-based row number of the earlier file row this one matches; null for an `existing` match. */
  fileRowNumber: number | null
  /** A plain-English label naming what this row matches, for the preview ("Matches Adeola
   * Fagbenle · 0803 123 4567", "Same phone as row 3"). Never includes a cost or consent value. */
  label: string
  /** True only for a plate/VIN match against an existing vehicle whose owner's phone differs
   * from this row's own phone (Checkpoint G Chrome-check fix): no ownership transfer happens on
   * import, so the preview must call this out before the adviser links the row, since "Link to
   * existing" here attaches the row's service history to the current owner, not a new one. */
  differentPhoneFromOwner: boolean
}

export interface ExistingCustomerRecord {
  id: string
  full_name: string
  phone_e164: string | null
}

export interface ExistingVehicleRecord {
  id: string
  plate_normalised: string | null
  vin: string | null
  /** The vehicle's own owner, for the "Matches <vehicle> · owner <name>" label (Checkpoint G
   * Chrome-check fix) — never a cost or consent field. */
  make: string | null
  model: string | null
  owner_name: string | null
  owner_phone: string | null
}

export interface ExistingRecordsIndex {
  customers: readonly ExistingCustomerRecord[]
  vehicles: readonly ExistingVehicleRecord[]
}

/** One earlier row already checked in this upload, with the row number the preview and the
 * "Same phone as row N" label refer back to. */
export interface InFileRow {
  rowNumber: number
  row: NormalisedRow
}

function vehicleLabel(v: ExistingVehicleRecord, countryCode: string): string {
  const vehicle = [v.make, v.model].filter(Boolean).join(' ') || 'Vehicle'
  if (!v.owner_name) return vehicle
  const ownerPhone = v.owner_phone ? ` \u00b7 ${toLocalPhoneFormat(v.owner_phone, countryCode)}` : ''
  return `${vehicle} \u00b7 owner ${v.owner_name}${ownerPhone}`
}

/**
 * Finds the highest-priority Duplicate_Match for `row`, checking phone against
 * `existing.customers` and earlier `inFileRows`, then plate, then VIN, against
 * `existing.vehicles` and earlier `inFileRows`. Returns null when no field matches on either
 * side. `inFileRows` must contain only rows that come strictly before `row` in the file (the
 * caller owns that ordering, since only the caller knows each row's position). `countryCode` is
 * the workshop's own setting, used only to format a matched record's phone number for display
 * (Checkpoint G Chrome-check fix) — never to change what is matched.
 */
export function findDuplicate(
  row: NormalisedRow,
  existing: ExistingRecordsIndex,
  inFileRows: readonly InFileRow[],
  countryCode: string,
): Match | null {
  if (row.phone) {
    const existingHit = existing.customers.find((c) => c.phone_e164 === row.phone)
    if (existingHit) {
      return {
        field: 'phone',
        side: 'existing',
        existingId: existingHit.id,
        fileRowNumber: null,
        label: `Matches ${existingHit.full_name} \u00b7 ${toLocalPhoneFormat(existingHit.phone_e164, countryCode)}`,
        differentPhoneFromOwner: false,
      }
    }
    const fileHit = inFileRows.find((r) => r.row.phone === row.phone)
    if (fileHit) {
      return {
        field: 'phone', side: 'file', existingId: null, fileRowNumber: fileHit.rowNumber,
        label: `Same phone as row ${fileHit.rowNumber}`, differentPhoneFromOwner: false,
      }
    }
  }

  if (row.plate) {
    const existingHit = existing.vehicles.find((v) => v.plate_normalised === row.plate)
    if (existingHit) {
      return {
        field: 'plate', side: 'existing', existingId: existingHit.id, fileRowNumber: null,
        label: `Matches ${vehicleLabel(existingHit, countryCode)}`,
        differentPhoneFromOwner: Boolean(row.phone && existingHit.owner_phone && row.phone !== existingHit.owner_phone),
      }
    }
    const fileHit = inFileRows.find((r) => r.row.plate === row.plate)
    if (fileHit) {
      return {
        field: 'plate', side: 'file', existingId: null, fileRowNumber: fileHit.rowNumber,
        label: `Same plate as row ${fileHit.rowNumber}`, differentPhoneFromOwner: false,
      }
    }
  }

  if (row.vin) {
    const existingHit = existing.vehicles.find((v) => v.vin === row.vin)
    if (existingHit) {
      return {
        field: 'vin', side: 'existing', existingId: existingHit.id, fileRowNumber: null,
        label: `Matches ${vehicleLabel(existingHit, countryCode)}`,
        differentPhoneFromOwner: Boolean(row.phone && existingHit.owner_phone && row.phone !== existingHit.owner_phone),
      }
    }
    const fileHit = inFileRows.find((r) => r.row.vin === row.vin)
    if (fileHit) {
      return {
        field: 'vin', side: 'file', existingId: null, fileRowNumber: fileHit.rowNumber,
        label: `Same VIN as row ${fileHit.rowNumber}`, differentPhoneFromOwner: false,
      }
    }
  }

  return null
}

export const MAX_IMPORT_ROWS = 500

// The Row_Validator (Requirement 9.4-9.7): checks one CSV_Row against the CSV_Template's rules
// and returns either a normalised row or a list of per-field errors. Pure, framework-free, so it
// is the property-test target for Property 5 and runs identically in the browser and in tests.
import { normalisePhone } from './normalisePhone'
import { normalisePlate } from './normalisePlate'
import { parseDdMmYyyy } from './parseDdMmYyyy'
import type { VehicleUse } from './kmPerDay'
import {
  DEFAULT_MILEAGE_INTERVAL,
  DEFAULT_SERVICE_INTERVAL_DAYS,
  MAX_MILEAGE_INTERVAL,
  MAX_SERVICE_INTERVAL_DAYS,
} from '../serviceRecords'

export interface FieldError {
  field: string
  message: string
}

/** The four plain-English vehicle-use labels (matching VEHICLE_USE_LABELS in vehicles.ts),
 * matched case-insensitively, plus the raw enum values themselves as a convenience for a file
 * exported from another system (Checkpoint G plan, point 3). */
const VEHICLE_USE_ALIASES: Readonly<Record<string, VehicleUse>> = {
  private: 'private',
  'ride-hailing / taxi': 'ride_hailing',
  ride_hailing: 'ride_hailing',
  'ride-hailing': 'ride_hailing',
  taxi: 'ride_hailing',
  'commercial (delivery, business)': 'commercial',
  commercial: 'commercial',
  'company / fleet': 'fleet',
  fleet: 'fleet',
}

/** Blank `vehicle use` is assumed "private" (Checkpoint G plan, point 3), shown in the preview
 * as "assumed private" rather than silently treated the same as an explicit choice. */
export function resolveVehicleUse(raw: string): { vehicleUse: VehicleUse; assumed: boolean } | null {
  const trimmed = raw.trim()
  if (trimmed === '') return { vehicleUse: 'private', assumed: true }
  const match = VEHICLE_USE_ALIASES[trimmed.toLowerCase()]
  return match ? { vehicleUse: match, assumed: false } : null
}

export interface NormalisedRow {
  fullName: string
  phone: string
  whatsapp: string | null
  email: string | null
  plate: string
  vin: string | null
  make: string | null
  model: string | null
  year: number | null
  vehicleUse: VehicleUse
  vehicleUseAssumed: boolean
  /** ISO (YYYY-MM-DD), or null when no service fields were given at all. */
  lastServiceDate: string | null
  lastServiceMileage: number | null
  serviceType: string | null
  /** Defaults to DEFAULT_MILEAGE_INTERVAL/DEFAULT_SERVICE_INTERVAL_DAYS when the row's own
   * interval columns are blank (Checkpoint G plan, point 1). */
  mileageInterval: number
  serviceIntervalDays: number
  /** 'given' when the consent column reads Y, 'withdrawn' never arises from import (a blank or
   * N means "no row", not "withdrawn" — Checkpoint G plan, point 2), so this is either 'given' or
   * null (no consent row to write). */
  consentGiven: boolean
}

export type RowValidationResult =
  | { ok: true; row: NormalisedRow }
  | { ok: false; errors: FieldError[]; raw: RawRowFields }

/** The file's own raw text for the columns the preview shows on an error row, so a row with
 * errors still shows what the adviser actually typed (Checkpoint G Chrome-check fix), instead of
 * a blank dash for every value that failed to normalise. */
export interface RawRowFields {
  fullName: string
  phone: string
  plate: string
}

/** De-duplicates field errors by message text (not by field): the all-or-none service-field rule
 * raises the same message for two different fields (date and mileage, say), which must appear
 * once in the preview, not repeated — a cap error naming "interval km" and one naming "interval
 * days" have different text and both stay, since each names a different problem. */
function dedupeByMessage(errors: FieldError[]): FieldError[] {
  const seen = new Set<string>()
  return errors.filter((e) => {
    if (seen.has(e.message)) return false
    seen.add(e.message)
    return true
  })
}

const YES_VALUES = new Set(['y', 'yes'])
const NO_VALUES = new Set(['n', 'no', ''])

/**
 * Validates one CSV_Row (already keyed by CSV_COLUMNS' column names, e.g. via rowsToRecords).
 * `today` is injectable for deterministic "reject a future service date" tests.
 */
export function validateRow(row: Record<string, string>, today: Date = new Date()): RowValidationResult {
  const errors: FieldError[] = []

  const fullName = (row['customer name'] ?? '').trim()
  if (!fullName) errors.push({ field: 'customer name', message: 'Enter the customer\u2019s name.' })

  const rawPhone = (row['phone'] ?? '').trim()
  let phone = ''
  if (!rawPhone) {
    errors.push({ field: 'phone', message: 'Enter the phone number.' })
  } else {
    const normalised = normalisePhone(rawPhone, 'NG')
    if (!normalised.ok) {
      errors.push({ field: 'phone', message: "We couldn't read this phone number. Try it with the area code, like 080..." })
    } else {
      phone = normalised.value
    }
  }

  const rawPlate = (row['plate'] ?? '').trim()
  let plate = ''
  if (!rawPlate) {
    errors.push({ field: 'plate', message: 'Enter the plate number.' })
  } else {
    plate = normalisePlate(rawPlate)
    if (!plate) errors.push({ field: 'plate', message: "This plate doesn't look right." })
  }

  const rawWhatsapp = (row['whatsapp'] ?? '').trim()
  let whatsapp: string | null = null
  if (rawWhatsapp) {
    const normalised = normalisePhone(rawWhatsapp, 'NG')
    if (!normalised.ok) {
      errors.push({ field: 'whatsapp', message: "We couldn't read this WhatsApp number. Try it with the area code, like 080..." })
    } else {
      whatsapp = normalised.value
    }
  }

  const email = (row['email'] ?? '').trim() || null

  const rawYear = (row['year'] ?? '').trim()
  let year: number | null = null
  if (rawYear) {
    const y = Number(rawYear)
    const thisYear = today.getFullYear()
    if (!Number.isInteger(y) || y < 1980 || y > thisYear + 1) {
      errors.push({ field: 'year', message: 'Enter a valid year.' })
    } else {
      year = y
    }
  }

  const vehicleUseResult = resolveVehicleUse(row['vehicle use'] ?? '')
  if (!vehicleUseResult) {
    errors.push({ field: 'vehicle use', message: 'Use one of: Private, Ride-hailing / taxi, Commercial (delivery, business), Company / fleet.' })
  }

  // Service fields are all-or-none (Checkpoint G plan, point 1): if any of date, mileage or
  // service type is present, every one of the three is required, so a part-filled service
  // history is never silently written with the others left null.
  const rawDate = (row['last service date'] ?? '').trim()
  const rawMileage = (row['last service mileage'] ?? '').trim()
  const rawServiceType = (row['service type'] ?? '').trim()
  const anyServiceField = rawDate !== '' || rawMileage !== '' || rawServiceType !== ''

  let lastServiceDate: string | null = null
  let lastServiceMileage: number | null = null
  let serviceType: string | null = null

  if (anyServiceField) {
    if (!rawDate) {
      errors.push({ field: 'last service date', message: 'Enter the last service date, mileage and type together, or leave all three blank.' })
    } else {
      const parsed = parseDdMmYyyy(rawDate)
      if (!parsed.ok) {
        errors.push({ field: 'last service date', message: 'Use the DD/MM/YYYY format, for example 05/03/2024.' })
      } else {
        const todayIso = today.toISOString().slice(0, 10)
        if (parsed.value > todayIso) {
          errors.push({ field: 'last service date', message: 'The last service date cannot be in the future.' })
        } else {
          lastServiceDate = parsed.value
        }
      }
    }
    if (!rawMileage) {
      errors.push({ field: 'last service mileage', message: 'Enter the last service date, mileage and type together, or leave all three blank.' })
    } else {
      const m = Number(rawMileage)
      if (!Number.isInteger(m) || m < 0) {
        errors.push({ field: 'last service mileage', message: 'Enter a mileage of 0 or more.' })
      } else {
        lastServiceMileage = m
      }
    }
    if (!rawServiceType) {
      errors.push({ field: 'service type', message: 'Enter the last service date, mileage and type together, or leave all three blank.' })
    } else {
      serviceType = rawServiceType
    }
  }

  // Blank intervals default to the Default_Interval (Checkpoint G plan, point 1); an edited
  // value above the cap is a field error, same cap the Service_Record_Form enforces.
  const rawMileageInterval = (row['interval km'] ?? '').trim()
  let mileageInterval = DEFAULT_MILEAGE_INTERVAL
  if (rawMileageInterval) {
    const v = Number(rawMileageInterval)
    if (!Number.isInteger(v) || v <= 0 || v > MAX_MILEAGE_INTERVAL) {
      errors.push({ field: 'interval km', message: `Enter a value of at most ${MAX_MILEAGE_INTERVAL} km.` })
    } else {
      mileageInterval = v
    }
  }

  const rawServiceIntervalDays = (row['interval days'] ?? '').trim()
  let serviceIntervalDays = DEFAULT_SERVICE_INTERVAL_DAYS
  if (rawServiceIntervalDays) {
    const v = Number(rawServiceIntervalDays)
    if (!Number.isInteger(v) || v <= 0 || v > MAX_SERVICE_INTERVAL_DAYS) {
      errors.push({ field: 'interval days', message: `Enter a value of at most ${MAX_SERVICE_INTERVAL_DAYS} days.` })
    } else {
      serviceIntervalDays = v
    }
  }

  // Consent: blank or N -> no row; Y -> service-reminder consent only (Checkpoint G plan, point 2).
  const rawConsent = (row['consent'] ?? '').trim().toLowerCase()
  let consentGiven = false
  if (YES_VALUES.has(rawConsent)) {
    consentGiven = true
  } else if (!NO_VALUES.has(rawConsent)) {
    errors.push({ field: 'consent', message: 'Use Y or N.' })
  }

  if (errors.length > 0) {
    return {
      ok: false,
      errors: dedupeByMessage(errors),
      raw: { fullName: row['customer name'] ?? '', phone: row['phone'] ?? '', plate: row['plate'] ?? '' },
    }
  }

  return {
    ok: true,
    row: {
      fullName,
      phone,
      whatsapp,
      email,
      plate,
      vin: (row['VIN'] ?? '').trim() || null,
      make: (row['make'] ?? '').trim() || null,
      model: (row['model'] ?? '').trim() || null,
      year,
      vehicleUse: vehicleUseResult!.vehicleUse,
      vehicleUseAssumed: vehicleUseResult!.assumed,
      lastServiceDate,
      lastServiceMileage,
      serviceType,
      mileageInterval,
      serviceIntervalDays,
      consentGiven,
    },
  }
}

// Pure rules for the public Service Passport page: no network, no DOM. The page and its parts only
// render what buildPassportView returns. Dates use the shared display helpers (fixed English month
// names, so September is always "Sep", never "Sept") and the Africa/Lagos calendar day.
import { MONTHS, WEEKDAYS, capitaliseFirst, formatDisplayDate, formatWholeNumber, lagosIsoDate } from './display'

// ---- Fixed words shown on the page (reused by the UI tasks) ------------------------------------
export const NOT_RECORDED = 'Not recorded'
export const MILEAGE_NOT_RECORDED = 'Mileage not recorded'
export const NO_NEXT_SERVICE_TEXT = 'No next service date has been set yet.'
export const NO_COMPLETED_SERVICE_TEXT = 'No completed service has been recorded yet.'
export const DEFAULT_SERVICE_TITLE = 'Service'

// ---- Types: the 17 columns of get_vehicle_passport (local; src/db.types.ts is not touched) -----
export type PassportRow = {
  workshop_name: string | null
  workshop_whatsapp: string | null
  make: string | null
  model: string | null
  year: number | null
  fuel_type: string | null
  body_type: string | null
  masked_plate: string | null
  last_updated: string | null
  record_reference: string | null
  service_date: string | null
  service_type: string | null
  service_mileage: number | null
  next_due_date: string | null
  next_due_mileage: number | null
  service_interval_days: number | null
  corrected_on: string | null
}

/** The record columns of one row (all null on the single row of a passport with no records). */
export type PassportRecord = Pick<
  PassportRow,
  | 'record_reference' | 'service_date' | 'service_type' | 'service_mileage'
  | 'next_due_date' | 'next_due_mileage' | 'service_interval_days' | 'corrected_on'
>

/** The vehicle columns repeat on every row, so they are read once. */
export type PassportData = Pick<
  PassportRow,
  | 'workshop_name' | 'workshop_whatsapp' | 'make' | 'model' | 'year' | 'fuel_type'
  | 'body_type' | 'masked_plate' | 'last_updated'
> & { records: PassportRecord[] }

/** Folds the function's rows into PassportData. Rows with no service date are the "no records" row. */
export function passportFromRows(rows: readonly PassportRow[]): PassportData | null {
  const first = rows[0]
  if (!first) return null
  const records: PassportRecord[] = []
  for (const r of rows) {
    if (!r.service_date) continue
    records.push({
      record_reference: r.record_reference, service_date: r.service_date, service_type: r.service_type,
      service_mileage: r.service_mileage, next_due_date: r.next_due_date, next_due_mileage: r.next_due_mileage,
      service_interval_days: r.service_interval_days, corrected_on: r.corrected_on,
    })
  }
  return {
    workshop_name: first.workshop_name, workshop_whatsapp: first.workshop_whatsapp, make: first.make,
    model: first.model, year: first.year, fuel_type: first.fuel_type, body_type: first.body_type,
    masked_plate: first.masked_plate, last_updated: first.last_updated, records,
  }
}

// ---- Dates and numbers -------------------------------------------------------------------------
const ISO_DAY = /^\d{4}-\d{2}-\d{2}/

/** Whole days since 1970-01-01 for a YYYY-MM-DD calendar date (a longer timestamp uses its first ten characters). */
function dayNumber(iso: string): number | null {
  if (!ISO_DAY.test(iso)) return null
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number)
  const ms = Date.UTC(y, m - 1, d)
  return Number.isNaN(ms) ? null : Math.round(ms / 86_400_000)
}

/** "Fri 18 Dec 2026" for a calendar date (never shifted); "" when the date is missing or invalid. */
export function formatHeroDate(iso: string | null | undefined): string {
  if (!iso || dayNumber(iso) === null) return ''
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d))
  return `${WEEKDAYS[dt.getUTCDay()]} ${dt.getUTCDate()} ${MONTHS[dt.getUTCMonth()]} ${dt.getUTCFullYear()}`
}

/** "18 Dec 2026"; "" when missing or invalid (the shared helper's "no date" is not shown on this page). */
export function formatPassportDate(iso: string | null | undefined): string {
  if (!iso || dayNumber(iso) === null) return ''
  return formatDisplayDate(iso.slice(0, 10))
}

/** "61,000 km". */
export function formatKm(km: number): string {
  return `${formatWholeNumber(km)} km`
}

/** "58,000 km", or "Mileage not recorded" when there is no mileage. */
export function formatServiceMileage(km: number | null | undefined): string {
  return typeof km === 'number' && Number.isFinite(km) ? formatKm(km) : MILEAGE_NOT_RECORDED
}

// ---- Records -----------------------------------------------------------------------------------
/** Newest service date first. Equal dates keep their given order. Does not change the input. */
export function sortHistory<T extends Pick<PassportRecord, 'service_date'>>(records: readonly T[]): T[] {
  return records
    .map((r, i) => ({ r, i }))
    .sort((a, b) => {
      const da = a.r.service_date ?? ''
      const db = b.r.service_date ?? ''
      if (da !== db) return da < db ? 1 : -1
      return a.i - b.i
    })
    .map((x) => x.r)
}

/** The record with the latest service date, or null for an empty list. */
export function latestRecord<T extends Pick<PassportRecord, 'service_date'>>(records: readonly T[]): T | null {
  return sortHistory(records)[0] ?? null
}

/** Blank gives "Service"; code-like text (lower-case letters, digits, _ or -) becomes sentence case. */
export function plainServiceTitle(raw: string | null | undefined): string {
  const t = (raw ?? '').trim().replace(/\s+/g, ' ')
  if (!t) return DEFAULT_SERVICE_TITLE
  if (/^[a-z0-9_-]+$/.test(t)) {
    const words = t.replace(/[_-]+/g, ' ').trim()
    if (!words) return DEFAULT_SERVICE_TITLE
    return words.charAt(0).toUpperCase() + words.slice(1)
  }
  return t
}

// ---- Interval bar ------------------------------------------------------------------------------
export type IntervalProgress = {
  elapsedDays: number
  /** round(elapsed / interval x 100), never below 0 (can be above 100). */
  pct: number
  /** min(pct, 100): how full the bar is. */
  fill: number
  overdue: boolean
  overdueDays: number
  /** "N% of interval" or "Overdue by N days". */
  label: string
}

/** Progress between a service date and the Lagos calendar day of `now`. Null when no bar can be drawn. */
export function intervalProgress(
  serviceDate: string | null | undefined,
  intervalDays: number | null | undefined,
  now: Date,
): IntervalProgress | null {
  if (!serviceDate || typeof intervalDays !== 'number' || !Number.isFinite(intervalDays) || intervalDays <= 0) return null
  const start = dayNumber(serviceDate)
  const today = dayNumber(lagosIsoDate(now))
  if (start === null || today === null) return null
  const elapsedDays = today - start
  const pct = Math.max(0, Math.round((elapsedDays / intervalDays) * 100))
  const overdue = elapsedDays > intervalDays
  const overdueDays = overdue ? elapsedDays - intervalDays : 0
  return {
    elapsedDays, pct, fill: Math.min(pct, 100), overdue, overdueDays,
    label: overdue ? `Overdue by ${overdueDays} ${overdueDays === 1 ? 'day' : 'days'}` : `${pct}% of interval`,
  }
}

export type DueState = 'overdue' | 'due_soon' | 'on_schedule'

/** Overdue when more than the whole interval has passed; due soon from 80% up to 100%; otherwise on schedule. */
export function dueState(progress: IntervalProgress): DueState {
  if (progress.overdue) return 'overdue'
  if (progress.pct >= 80) return 'due_soon'
  return 'on_schedule'
}

export const DUE_STATE_WORDS: Readonly<Record<DueState, string>> = {
  overdue: 'Overdue',
  due_soon: 'Due soon',
  on_schedule: 'On schedule',
}

// ---- Car drawing -------------------------------------------------------------------------------
export type BodyTypeDrawing = 'saloon' | 'suv' | 'pickup' | 'hatchback'

export function bodyTypeDrawing(bodyType: string | null | undefined): BodyTypeDrawing {
  const v = (bodyType ?? '').trim().toLowerCase()
  return v === 'suv' || v === 'pickup' || v === 'hatchback' || v === 'saloon' ? v : 'saloon'
}

// ---- Correction reason -------------------------------------------------------------------------
export const REASON_MIN = 3
export const REASON_MAX = 200

export type ReasonCheck = { ok: true; reason: string } | { ok: false; message: string }

/** Accepts a reason whose trimmed length is 3 to 200 characters. */
export function validateCorrectionReason(input: unknown): ReasonCheck {
  const reason = typeof input === 'string' ? input.trim() : ''
  if (reason.length < REASON_MIN) return { ok: false, message: `Please give a reason of at least ${REASON_MIN} characters.` }
  if (reason.length > REASON_MAX) return { ok: false, message: `Please keep the reason to ${REASON_MAX} characters or fewer.` }
  return { ok: true, reason }
}

// ---- The whole page in one object --------------------------------------------------------------
export type HistoryEntry = {
  reference: string
  title: string
  dateText: string
  mileageText: string
  correctedOnText: string | null
}

export type PassportView = {
  workshopName: string
  vehicle: { make: string; model: string; year: string; fuel: string; plate: string }
  drawing: BodyTypeDrawing
  hero:
    | { kind: 'no_records'; text: string }
    | { kind: 'no_next_service'; text: string }
    | {
        kind: 'next_service'
        dateText: string | null
        mileageText: string | null
        progress: IntervalProgress | null
        state: DueState | null
        stateWord: string | null
      }
  history: HistoryEntry[]
  lastUpdatedText: string
  hasWhatsapp: boolean
}

const orNotRecorded = (v: string | number | null | undefined) =>
  v === null || v === undefined || String(v).trim() === '' ? NOT_RECORDED : String(v).trim()

/** Hero values come from the Latest_Record only, never from an older one. */
export function buildPassportView(data: PassportData, now: Date): PassportView {
  const history = sortHistory(data.records)
  const latest = history[0] ?? null
  let hero: PassportView['hero']
  if (!latest) {
    hero = { kind: 'no_records', text: NO_COMPLETED_SERVICE_TEXT }
  } else {
    const dateText = formatHeroDate(latest.next_due_date) || null
    const mileageText = typeof latest.next_due_mileage === 'number' ? formatKm(latest.next_due_mileage) : null
    if (!dateText && !mileageText) {
      hero = { kind: 'no_next_service', text: NO_NEXT_SERVICE_TEXT }
    } else {
      const progress = dateText ? intervalProgress(latest.service_date, latest.service_interval_days, now) : null
      const state = progress ? dueState(progress) : null
      hero = { kind: 'next_service', dateText, mileageText, progress, state, stateWord: state ? DUE_STATE_WORDS[state] : null }
    }
  }
  return {
    workshopName: (data.workshop_name ?? '').trim(),
    vehicle: {
      make: orNotRecorded(data.make), model: orNotRecorded(data.model), year: orNotRecorded(data.year),
      fuel: capitaliseFirst(orNotRecorded(data.fuel_type)), plate: orNotRecorded(data.masked_plate),
    },
    drawing: bodyTypeDrawing(data.body_type),
    hero,
    history: history.map((r) => ({
      reference: r.record_reference ?? '',
      title: plainServiceTitle(r.service_type),
      dateText: formatPassportDate(r.service_date),
      mileageText: formatServiceMileage(r.service_mileage),
      correctedOnText: r.corrected_on ? formatPassportDate(r.corrected_on) || null : null,
    })),
    lastUpdatedText: formatPassportDate(data.last_updated),
    hasWhatsapp: /\d/.test(data.workshop_whatsapp ?? ''),
  }
}

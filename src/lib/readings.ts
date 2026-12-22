// Odometer reading rules. The database trigger on odometer_readings is the real implementation;
// checkReading is the pure reference the tests compare it with, and the screens use it to give a
// friendly message before anything is saved. The codes match the trigger's exception names.

export const MAX_READING_KM = 1_500_000
export const MAX_KM_PER_DAY = 1000
export const VOID_REASON_MIN = 3
export const VOID_REASON_MAX = 200

const DAY_MS = 86_400_000

export interface ReadingLike {
  reading_km: number
  read_at: string | Date
  voided_at?: string | Date | null
}

export type ReadingRefusalCode =
  | 'reading_out_of_range'
  | 'reading_lower_than_previous'
  | 'reading_rate_implausible'

export interface ReadingRefusal {
  ok: false
  code: ReadingRefusalCode
  /** The latest active reading, when the refusal compares against it. */
  previousKm?: number
}

export type ReadingCheck = { ok: true } | ReadingRefusal

function time(value: string | Date): number {
  return value instanceof Date ? value.getTime() : new Date(value).getTime()
}

/** Readings that have not been voided. */
export function activeReadings<T extends { voided_at?: string | Date | null }>(readings: readonly T[]): T[] {
  return readings.filter((r) => r.voided_at == null)
}

/** The latest active reading: latest read_at, ties broken by the higher reading_km. */
function latestOf(active: readonly ReadingLike[]): ReadingLike | null {
  let best: ReadingLike | null = null
  for (const r of active) {
    if (r.voided_at != null) continue
    if (
      best === null ||
      time(r.read_at) > time(best.read_at) ||
      (time(r.read_at) === time(best.read_at) && r.reading_km > best.reading_km)
    ) {
      best = r
    }
  }
  return best
}

export function checkReading(
  newReading: { reading_km: number; read_at: string | Date },
  active: readonly ReadingLike[],
): ReadingCheck {
  const km = newReading.reading_km
  if (!Number.isInteger(km) || km < 0 || km > MAX_READING_KM) {
    return { ok: false, code: 'reading_out_of_range' }
  }
  const prev = latestOf(active)
  if (prev === null) return { ok: true }
  if (km < prev.reading_km) {
    return { ok: false, code: 'reading_lower_than_previous', previousKm: prev.reading_km }
  }
  const days = Math.max((time(newReading.read_at) - time(prev.read_at)) / DAY_MS, 1)
  if ((km - prev.reading_km) / days > MAX_KM_PER_DAY) {
    return { ok: false, code: 'reading_rate_implausible', previousKm: prev.reading_km }
  }
  return { ok: true }
}

function formatKm(km: number): string {
  return `${km.toLocaleString('en-US')} km`
}

/** Friendly wording for a refused reading. Never a raw error. */
export function readingMessage(refusal: ReadingRefusal): string {
  switch (refusal.code) {
    case 'reading_out_of_range':
      return 'Mileage must be a whole number from 0 to 1,500,000 km.'
    case 'reading_lower_than_previous':
      return refusal.previousKm === undefined
        ? 'This mileage is lower than the last reading. Check the figure, or ask an owner or manager to correct the earlier reading.'
        : `This mileage is lower than the last reading of ${formatKm(refusal.previousKm)}. Check the figure, or ask an owner or manager to correct the earlier reading.`
    case 'reading_rate_implausible':
      return refusal.previousKm === undefined
        ? 'This mileage is more than 1,000 km a day above the last reading. Check the figure.'
        : `This mileage is more than 1,000 km a day above the last reading of ${formatKm(refusal.previousKm)}. Check the figure.`
  }
}

export type VoidReasonCheck = { ok: true; reason: string } | { ok: false; message: string }

/** A void reason is accepted when its trimmed length is 3 to 200 characters. */
export function validateVoidReason(text: string): VoidReasonCheck {
  const reason = text.trim()
  if (reason.length < VOID_REASON_MIN || reason.length > VOID_REASON_MAX) {
    return { ok: false, message: 'Write a short reason, between 3 and 200 characters.' }
  }
  return { ok: true, reason }
}

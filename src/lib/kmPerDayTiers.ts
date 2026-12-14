// Spec 3, Requirement 5 (D23): the three-tier km/day fallback.
//   1. own_history      the vehicle's own confirmed odometer readings
//   2. workshop_average the mean own-history rate of same-use vehicles in the workshop (5+ needed)
//   3. default          the per-vehicle-use constant in kmPerDay.ts (unchanged)
import { defaultKmPerDay } from './kmPerDay'

const MS_PER_DAY = 86_400_000
export const MIN_HISTORY_DAYS = 14
export const MIN_WORKSHOP_VEHICLES = 5
export const MAX_PLAUSIBLE_KM_PER_DAY = 1000

/** A confirmed odometer reading: only the two fields these functions need. */
export interface ReadingPoint {
  reading_km: number
  /** ISO timestamp. */
  read_at: string
}

export type KmPerDaySource = 'own_history' | 'workshop_average' | 'default'

function earliestAndLatest(readings: readonly ReadingPoint[]): [ReadingPoint, ReadingPoint] | null {
  if (readings.length < 2) return null
  let first = readings[0]
  let last = readings[0]
  for (const r of readings) {
    if (Date.parse(r.read_at) < Date.parse(first.read_at)) first = r
    if (Date.parse(r.read_at) > Date.parse(last.read_at)) last = r
  }
  return [first, last]
}

/** Requirement 5.1: at least 2 readings, earliest and latest at least 14 days apart. */
export function hasEnoughOwnHistory(readings: readonly ReadingPoint[]): boolean {
  const pair = earliestAndLatest(readings)
  if (!pair) return false
  return Date.parse(pair[1].read_at) - Date.parse(pair[0].read_at) >= MIN_HISTORY_DAYS * MS_PER_DAY
}

/** Raw own-history rate (km per day, earliest to latest reading), or null if history is not enough. */
export function tier1Rate(readings: readonly ReadingPoint[]): number | null {
  if (!hasEnoughOwnHistory(readings)) return null
  const [first, last] = earliestAndLatest(readings) as [ReadingPoint, ReadingPoint]
  const days = (Date.parse(last.read_at) - Date.parse(first.read_at)) / MS_PER_DAY
  return (last.reading_km - first.reading_km) / days
}

/** Requirement 5.2: null (fall through) for a rate below 0 or above 1000, otherwise unchanged. */
export function clampTier1Rate(rate: number): number | null {
  if (!Number.isFinite(rate) || rate < 0 || rate > MAX_PLAUSIBLE_KM_PER_DAY) return null
  return rate
}

/** A usable tier-1 rate: enough history and a plausible value. */
function usableTier1Rate(readings: readonly ReadingPoint[]): number | null {
  const raw = tier1Rate(readings)
  return raw === null ? null : clampTier1Rate(raw)
}

/**
 * Tier 2: the mean of the usable own-history rates of same-use vehicles, or null unless at least 5
 * vehicles have one. Pass each vehicle's already-clamped rate (null when it has none).
 */
export function workshopAverageRate(vehiclesOfSameUse: readonly { tier1Rate: number | null }[]): number | null {
  const rates = vehiclesOfSameUse.map((v) => v.tier1Rate).filter((r): r is number => r !== null)
  if (rates.length < MIN_WORKSHOP_VEHICLES) return null
  return rates.reduce((a, b) => a + b, 0) / rates.length
}

export interface ResolveInput {
  /** This vehicle's own confirmed readings. */
  ownReadings: readonly ReadingPoint[]
  /** The confirmed readings of each OTHER vehicle in the same workshop with the same vehicle_use. */
  peerReadings: readonly (readonly ReadingPoint[])[]
  vehicleUse: string | null | undefined
}

export interface ResolvedKmPerDay {
  value: number
  source: KmPerDaySource
  /** Set when the vehicle_use was not recognised and 'private' was used instead; the job should log it. */
  warning?: string
}

/**
 * Composes the three tiers in order. Never throws: an unrecognised vehicle_use (which the database
 * check constraint should make impossible) falls back to the 'private' default with a warning, so
 * one bad vehicle cannot stop the nightly run.
 */
export function resolveKmPerDayTier(input: ResolveInput): ResolvedKmPerDay {
  const own = usableTier1Rate(input.ownReadings)
  if (own !== null) return { value: own, source: 'own_history' }
  const average = workshopAverageRate(input.peerReadings.map((r) => ({ tier1Rate: usableTier1Rate(r) })))
  if (average !== null) return { value: average, source: 'workshop_average' }
  const fallback = defaultKmPerDay(input.vehicleUse)
  if (fallback !== null) return { value: fallback, source: 'default' }
  return {
    value: defaultKmPerDay('private') as number,
    source: 'default',
    warning: `Unrecognised vehicle use "${String(input.vehicleUse)}"; used the private default instead.`,
  }
}

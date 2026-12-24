// Spec 3, Requirement 6.1: how far off a mileage estimate was once a real reading arrived.
const MS_PER_DAY = 86_400_000

export interface ErrorReading {
  readingKm: number
  /** ISO timestamp. */
  readAt: string
}

/** Days (fractional) from `from` to `to`. */
export function daysBetween(from: string, to: string): number {
  return (Date.parse(to) - Date.parse(from)) / MS_PER_DAY
}

/**
 * (R2.km − (R1.km + km_per_day_before_run × days(R1→R2))) ÷ R2.km × 100.
 * Returns null where the formula is undefined: R2 is not later than R1, or R2.km is 0.
 */
export function estimateErrorPct(r1: ErrorReading, r2: ErrorReading, kmPerDayBeforeRun: number): number | null {
  const days = daysBetween(r1.readAt, r2.readAt)
  if (!(days > 0) || r2.readingKm === 0) return null
  const estimate = r1.readingKm + kmPerDayBeforeRun * days
  return ((r2.readingKm - estimate) / r2.readingKm) * 100
}

/**
 * How far off an estimate was, measured against the distance actually driven since the previous
 * reading (the total odometer would hide large errors). `predictedKm` is the estimated odometer.
 * Returns null when no distance was driven.
 */
export function errorVsDistance(r1Km: number, r2Km: number, predictedKm: number): { pct: number; km: number } | null {
  const driven = r2Km - r1Km
  if (!(driven > 0)) return null
  const km = Math.abs(r2Km - predictedKm)
  return { pct: (km / driven) * 100, km }
}
/**
 * The same figures from the stored error_pct, which is (R2 − predicted) ÷ R2 × 100, so
 * predicted = R2 × (1 − pct/100). No schema change: stored values keep their meaning.
 * Accuracy is limited by error_pct being stored to 4 decimal places.
 */
export function errorFromStored(r1Km: number, r2Km: number, storedPct: number): { pct: number; km: number } | null {
  if (!Number.isFinite(storedPct)) return null
  return errorVsDistance(r1Km, r2Km, r2Km * (1 - storedPct / 100))
}

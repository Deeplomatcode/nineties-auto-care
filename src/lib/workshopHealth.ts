// The two Workshop Health numbers (Spec 4a, Requirement 12). Pure, all-time, no trend arrows.
// Return rate claims only that a car came back for a service, never that a reminder caused it.

import { activeReadings } from './readings'

export const MIN_RESOLVED_CYCLES = 3
export const MIN_ACCURACY_READINGS = 3
const DAY_MS = 86_400_000

export type ReturnRate =
  | { kind: 'rate'; percent: number; returned: number; resolved: number }
  | { kind: 'not_enough' }

export type MileageAccuracy = { kind: 'within'; percent: number; count: number } | { kind: 'not_enough' }

/** returned ÷ (returned + lost), over resolved cycles only; fewer than 3 resolved → not_enough. */
export function returnRate(cycles: readonly { returned: boolean; lost: boolean }[]): ReturnRate {
  const returned = cycles.filter((c) => c.returned).length
  const resolved = cycles.filter((c) => c.returned || c.lost).length
  if (resolved < MIN_RESOLVED_CYCLES) return { kind: 'not_enough' }
  return { kind: 'rate', percent: Math.round((100 * returned) / resolved), returned, resolved }
}

/** Median of |error_pct| over readings read in the last 30 days; fewer than 3 → not_enough. */
export function mileageAccuracy(
  readings: readonly { read_at: string; error_pct: number | string | null; voided_at?: string | null }[],
  now: Date,
): MileageAccuracy {
  const since = now.getTime() - 30 * DAY_MS
  // The error of a voided reading is ignored (Requirement 12.14).
  const errors = activeReadings(readings)
    .filter((r) => r.error_pct !== null && r.error_pct !== '' && Date.parse(r.read_at) >= since && Date.parse(r.read_at) <= now.getTime())
    .map((r) => Math.abs(Number(r.error_pct)))
    .filter((n) => Number.isFinite(n))
    .sort((a, b) => a - b)
  if (errors.length < MIN_ACCURACY_READINGS) return { kind: 'not_enough' }
  const mid = Math.floor(errors.length / 2)
  const median = errors.length % 2 ? errors[mid] : (errors[mid - 1] + errors[mid]) / 2
  return { kind: 'within', percent: Math.round(median), count: errors.length }
}

export function returnRateText(r: ReturnRate): string {
  return r.kind === 'not_enough' ? 'Not enough history yet' : `${r.percent}% \u2014 ${r.returned} of ${r.resolved} came back for a service`
}

export function mileageAccuracyText(m: MileageAccuracy): string {
  return m.kind === 'not_enough' ? 'Not enough readings yet' : `within ${m.percent}%`
}

export const RETURN_RATE_DEFINITION = 'Of the cars whose reminders have finished, how many came back for a service.'
export const MILEAGE_ACCURACY_DEFINITION = 'How close our mileage estimates were to real readings in the last 30 days.'

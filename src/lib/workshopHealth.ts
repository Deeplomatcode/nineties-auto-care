// The two Workshop Health numbers (Spec 4a, Requirement 12). Pure, all-time, no trend arrows.
// Return rate claims only that a car came back for a service, never that a reminder caused it.

import { activeReadings } from './readings'
import { errorFromStored } from './estimateError'

export const MIN_RESOLVED_CYCLES = 3
export const MIN_ACCURACY_READINGS = 3
const DAY_MS = 86_400_000

export type ReturnRate =
  | { kind: 'rate'; percent: number; returned: number; resolved: number }
  | { kind: 'not_enough' }

export type MileageAccuracy = { kind: 'within'; percent: number; km: number; count: number } | { kind: 'not_enough' }
/** returned ÷ (returned + lost), over resolved cycles only; fewer than 3 resolved → not_enough. */
export function returnRate(cycles: readonly { returned: boolean; lost: boolean }[]): ReturnRate {
  const returned = cycles.filter((c) => c.returned).length
  const resolved = cycles.filter((c) => c.returned || c.lost).length
  if (resolved < MIN_RESOLVED_CYCLES) return { kind: 'not_enough' }
  return { kind: 'rate', percent: Math.round((100 * returned) / resolved), returned, resolved }
}

const median = (sorted: number[]) => {
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}
/**
 * Typical mileage-estimate error over readings read in the last 30 days, measured against the distance
 * driven since the previous active reading of the same vehicle (median %), plus the median error in km.
 * Worked out from the stored error_pct, so no stored value changes. Fewer than 3 → not_enough.
 * Known limit: if a reading's previous reading was voided after the nightly job stored its error_pct, the
 * pairing here differs from the one the job used, so that one figure is slightly off. Accepted; rare.
 */
export function mileageAccuracy(
  readings: readonly {
    vehicle_id: string
    reading_km: number
    read_at: string
    error_pct: number | string | null
    voided_at?: string | null
  }[],
  now: Date,
): MileageAccuracy {
  const since = now.getTime() - 30 * DAY_MS
  // The error of a voided reading is ignored (Requirement 12.14), and a voided reading is never the "previous" one.
  const byVehicle = new Map<string, { reading_km: number; at: number; pct: number | string | null; i: number }[]>()
  activeReadings(readings).forEach((r, i) => {
    const list = byVehicle.get(r.vehicle_id) ?? []
    list.push({ reading_km: Number(r.reading_km), at: Date.parse(r.read_at), pct: r.error_pct, i })
    byVehicle.set(r.vehicle_id, list)
  })
  const pcts: number[] = []
  const kms: number[] = []
  for (const list of byVehicle.values()) {
    list.sort((a, b) => a.at - b.at || a.i - b.i)
    for (let k = 1; k < list.length; k++) {
      const r2 = list[k]
      if (r2.pct === null || r2.pct === '' || r2.at < since || r2.at > now.getTime()) continue
      const e = errorFromStored(list[k - 1].reading_km, r2.reading_km, Number(r2.pct))
      if (e === null) continue
      pcts.push(e.pct)
      kms.push(e.km)
    }
  }
  if (pcts.length < MIN_ACCURACY_READINGS) return { kind: 'not_enough' }
  pcts.sort((a, b) => a - b)
  kms.sort((a, b) => a - b)
  return { kind: 'within', percent: Math.round(median(pcts)), km: Math.round(median(kms)), count: pcts.length }
}

export function returnRateText(r: ReturnRate): string {
  return r.kind === 'not_enough' ? 'Not enough history yet' : `${r.percent}% \u2014 ${r.returned} of ${r.resolved} came back for a service`
}

export function mileageAccuracyText(m: MileageAccuracy): string {
  return m.kind === 'not_enough' ? 'Not enough readings yet' : `off by ${m.percent}% of distance driven, typically ${m.km} km`
}

export const RETURN_RATE_DEFINITION = 'Of the cars whose reminders have finished, how many came back for a service.'
export const MILEAGE_ACCURACY_DEFINITION = 'How far our mileage estimates were from real readings in the last 30 days, compared with the distance driven since the previous reading.'

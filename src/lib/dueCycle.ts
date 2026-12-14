// Spec 3, Requirement 2: a vehicle's Due_Cycle is its most recent non-cancelled service record.
// Pure and framework-free so the Lambda and the test suite import the same file unchanged.

/** The columns of a service_records row that Due_Cycle selection reads. Extra fields pass through. */
export interface ServiceRecordRow {
  id: string
  status: string
  /** 'YYYY-MM-DD' or null (a null date sorts as earliest). */
  last_service_date: string | null
  /** ISO timestamp. */
  created_at: string
}

function time(value: string | null): number {
  if (value === null) return Number.NEGATIVE_INFINITY
  const t = Date.parse(value)
  return Number.isNaN(t) ? Number.NEGATIVE_INFINITY : t
}

/**
 * The non-cancelled row latest by last_service_date (nulls last), then by created_at.
 * Returns null when no non-cancelled row exists. If two rows tie on both, the one that appears
 * first in the input wins.
 */
export function selectDueCycle<T extends ServiceRecordRow>(records: readonly T[]): T | null {
  let best: T | null = null
  for (const r of records) {
    if (r.status === 'cancelled') continue
    if (best === null) {
      best = r
      continue
    }
    const dr = time(r.last_service_date)
    const db = time(best.last_service_date)
    if (dr > db || (dr === db && time(r.created_at) > time(best.created_at))) best = r
  }
  return best
}

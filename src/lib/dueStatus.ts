// The due status a vehicle shows on the customer page and Mechanic_View: Overdue / Due soon / OK,
// from whichever of date or mileage comes first (Checkpoint F fix). Pure, so it is testable
// without a database: every input is a plain value already read from service_records/vehicles.
//
// Design-system §3 status tokens are reused as-is (Overdue -> --status-overdue/flag, Due soon ->
// --status-due/clock); there is no "OK" row in that table (§3 is about the reminder workflow's
// own states, not a vehicle's raw due status), so OK reuses --status-booked (the only token that
// reads positively) with a plain checkmark, rather than inventing a new token.

/** "Due soon" window: within this many days, or this close by mileage, whichever is sooner. */
export const DUE_SOON_DAYS = 14
export const DUE_SOON_KM = 500

export type DueStatusKind = 'overdue' | 'due-soon' | 'ok'

export interface DueStatusInput {
  nextDueDate?: string | null
  nextDueMileage?: number | null
  currentMileage?: number | null
}

export interface DueStatusResult {
  kind: DueStatusKind
  /** Plain-English reason, when one applies ("Overdue by 12 days", "Due now by mileage",
   * "Due in 5 days", "Due in 400 km"). Null for OK, which has nothing noteworthy to say. */
  reason: string | null
}

/** Whole days from `fromIso` to `toIso` (both YYYY-MM-DD, UTC): positive when `toIso` is later. */
function daysBetween(fromIso: string, toIso: string): number {
  const from = new Date(fromIso + 'T00:00:00Z').getTime()
  const to = new Date(toIso + 'T00:00:00Z').getTime()
  return Math.round((to - from) / (24 * 60 * 60 * 1000))
}

function plural(n: number, unit: string): string {
  return `${n} ${unit}${Math.abs(n) === 1 ? '' : 's'}`
}

/**
 * Computes the due status from whichever of date or mileage comes first.
 * - Overdue: the due date has passed (daysToDue < 0), OR current_mileage >= next_due_mileage
 *   ("Due now by mileage"). If both apply, the date's own "Overdue by N days" reason is shown,
 *   since a specific day count is more informative than the fixed "Due now by mileage" phrase.
 * - Due soon: not overdue, but the due date is within DUE_SOON_DAYS days, OR the remaining
 *   distance to next_due_mileage is DUE_SOON_KM or less. Whichever is the smaller number of
 *   those two windows (as a fraction of its own window) is the one reported as the reason, so
 *   the message names whichever actually comes first.
 * - OK: neither of the above, including when there is no date and no mileage to judge by at all.
 * `today` is injectable (defaults to now) so this is deterministic in tests.
 */
export function computeDueStatus(input: DueStatusInput, today: Date = new Date()): DueStatusResult {
  const todayIso = today.toISOString().slice(0, 10)
  // Normalise: a caller that passes undefined (e.g. a field missing from an older fixture, or a
  // database row shape that has not caught up with a new column) is treated the same as null,
  // never as "any number", which NaN-based comparisons would otherwise silently fall through on.
  const nextDueDate = input.nextDueDate ?? null
  const nextDueMileage = input.nextDueMileage ?? null
  const currentMileage = input.currentMileage ?? null

  // Positive = days remaining until due; negative = days overdue; null = no date to judge by.
  const daysToDue = nextDueDate ? daysBetween(todayIso, nextDueDate) : null
  // Positive = km remaining until due; zero or negative = due now by mileage; null = no mileage
  // figure to judge by (either the vehicle's current_mileage or next_due_mileage is unknown).
  const kmToDue = nextDueMileage !== null && currentMileage !== null ? nextDueMileage - currentMileage : null

  const dateOverdue = daysToDue !== null && daysToDue < 0
  const mileageOverdue = kmToDue !== null && kmToDue <= 0
  if (dateOverdue || mileageOverdue) {
    if (dateOverdue) return { kind: 'overdue', reason: `Overdue by ${plural(Math.abs(daysToDue as number), 'day')}` }
    return { kind: 'overdue', reason: 'Due now by mileage' }
  }

  const dateDueSoon = daysToDue !== null && daysToDue <= DUE_SOON_DAYS
  const mileageDueSoon = kmToDue !== null && kmToDue <= DUE_SOON_KM
  if (dateDueSoon || mileageDueSoon) {
    // Compare each as a fraction of its own window, so "3 of 14 days left" and "100 of 500 km
    // left" are judged on the same scale: the smaller fraction is the one closer, and that one's
    // reason is shown.
    const dateFraction = dateDueSoon ? (daysToDue as number) / DUE_SOON_DAYS : Infinity
    const mileageFraction = mileageDueSoon ? (kmToDue as number) / DUE_SOON_KM : Infinity
    if (dateFraction <= mileageFraction) {
      return { kind: 'due-soon', reason: `Due in ${plural(daysToDue as number, 'day')}` }
    }
    return { kind: 'due-soon', reason: `Due in ${kmToDue} km` }
  }

  return { kind: 'ok', reason: null }
}

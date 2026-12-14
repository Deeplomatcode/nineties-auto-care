// Spec 3, Requirement 3: effective days to due = the smaller of the date-based and
// mileage-based figures, using only whichever figure's data is present.

const MS_PER_DAY = 86_400_000

/** Whole days from `from` to `to`, both 'YYYY-MM-DD'. Negative when `to` is earlier. */
export function wholeDaysBetween(from: string, to: string): number {
  const parse = (s: string) => {
    const [y, m, d] = s.slice(0, 10).split('-').map(Number)
    return Date.UTC(y, m - 1, d)
  }
  return Math.round((parse(to) - parse(from)) / MS_PER_DAY)
}

/** Requirement 3.1: last confirmed reading + km_per_day × days since that reading. */
export function estimatedCurrentMileage(lastReadingKm: number, kmPerDay: number, daysSince: number): number {
  return lastReadingKm + kmPerDay * daysSince
}

export interface EffectiveDaysInput {
  /** 'YYYY-MM-DD', or null when the service record has no due date. */
  nextDueDate: string | null
  nextDueMileage: number | null
  /** null when the vehicle has no confirmed odometer reading (Requirement 3.5: no mileage figure). */
  estimatedCurrentMileage: number | null
  kmPerDay: number
  /** 'YYYY-MM-DD' */
  today: string
}

export interface EffectiveDays {
  days: number
  trigger: 'date' | 'mileage'
}

/**
 * Days until the due mileage is reached, rounded down so a reminder fires early rather than late
 * (7.3 days left counts as 7). Null when it cannot be worked out.
 */
function mileageDays(input: EffectiveDaysInput): number | null {
  const { nextDueMileage, estimatedCurrentMileage: est, kmPerDay } = input
  if (nextDueMileage === null || est === null) return null
  const remaining = nextDueMileage - est
  if (kmPerDay > 0) {
    const days = Math.floor(remaining / kmPerDay)
    return days === 0 ? 0 : days // avoid -0
  }
  // A vehicle that is not moving never reaches a mileage still ahead of it; one already at or
  // past it is due now.
  return remaining <= 0 ? 0 : null
}

/**
 * Smaller of the date and mileage figures; 'date' wins a tie; a single available figure is used
 * alone; null when neither is available.
 */
export function effectiveDaysToDue(input: EffectiveDaysInput): EffectiveDays | null {
  const dateDays = input.nextDueDate === null ? null : wholeDaysBetween(input.today, input.nextDueDate)
  const kmDays = mileageDays(input)
  if (dateDays === null && kmDays === null) return null
  if (dateDays === null) return { days: kmDays as number, trigger: 'mileage' }
  if (kmDays === null) return { days: dateDays, trigger: 'date' }
  return kmDays < dateDays ? { days: kmDays, trigger: 'mileage' } : { days: dateDays, trigger: 'date' }
}

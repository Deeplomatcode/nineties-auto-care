// Booking day and time (Spec 4a, Requirement 8). Africa/Lagos is UTC+1 all year with no daylight
// saving, so a Lagos wall-clock time is written with a fixed +01:00 offset.

const DATE = /^\d{4}-\d{2}-\d{2}$/
const TIME = /^\d{2}:\d{2}$/

export const BOOKING_NO_DAY = 'Choose a day for the booking.'
export const BOOKING_NO_TIME = 'Choose a time for the booking.'
export const BOOKING_IN_PAST = 'Choose a time from now onwards.'

/** "2026-12-18" + "10:00" -> "2026-12-18T10:00:00+01:00". Throws on malformed input. */
export function toLagosTimestamp(date: string, time: string): string {
  if (!DATE.test(date) || !TIME.test(time)) throw new Error('Expected YYYY-MM-DD and HH:MM.')
  return `${date}T${time}:00+01:00`
}

/** Null when the booking can be saved, otherwise the plain message to show. */
export function validateBooking(date: string, time: string, now: Date): string | null {
  if (!date || !DATE.test(date)) return BOOKING_NO_DAY
  if (!time || !TIME.test(time)) return BOOKING_NO_TIME
  const when = Date.parse(toLagosTimestamp(date, time))
  if (Number.isNaN(when)) return BOOKING_NO_DAY
  if (when < now.getTime()) return BOOKING_IN_PAST
  return null
}

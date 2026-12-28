// Display-only formatters: never change what is stored (E.164 phone numbers, ISO dates), only
// how they are shown. Used by every screen that renders a phone number, a date, or a cost field,
// so the same values always read the same way across the app (customer page, vehicle page,
// service form, mechanic view).
import { COUNTRY_RULES } from './normalisePhone'

/**
 * Converts a stored E.164 number back to the workshop's own country's local dialling format
 * (the trunk-prefix form, e.g. "+2348031234567" -> "0803 123 4567" for NG). Falls back to the
 * E.164 string unchanged if the number's calling code does not match the given country (a
 * customer's number from another country is shown as-is, not reinterpreted) or the country is
 * not in COUNTRY_RULES.
 */
export function toLocalPhoneFormat(e164: string | null | undefined, countryCode: string): string {
  if (!e164) return ''
  const rule = COUNTRY_RULES[countryCode.trim().toUpperCase()]
  if (!rule) return e164
  if (!e164.startsWith('+' + rule.callingCode)) return e164
  const national = e164.slice(1 + rule.callingCode.length)
  const local = rule.trunkPrefix + national
  // Group in 3s after the trunk prefix for readability (0803 123 4567), a common NG/GB style;
  // falls back to the ungrouped trunk-prefixed form for a length this simple grouping doesn't fit.
  const rest = local.slice(rule.trunkPrefix.length)
  if (rest.length === 10) {
    return `${rule.trunkPrefix}${rest.slice(0, 3)} ${rest.slice(3, 6)} ${rest.slice(6)}`
  }
  if (rest.length === 9) {
    return `${rule.trunkPrefix}${rest.slice(0, 4)} ${rest.slice(4)}`
  }
  return local
}

/** One currency per supported country, for display only — never stored, never computed with. */
export const CURRENCY_BY_COUNTRY: Readonly<Record<string, { symbol: string; code: string }>> = {
  NG: { symbol: '\u20a6', code: 'NGN' },
  GB: { symbol: '\u00a3', code: 'GBP' },
  US: { symbol: '$', code: 'USD' },
}

export function currencySymbolFor(countryCode: string): string {
  return CURRENCY_BY_COUNTRY[countryCode.trim().toUpperCase()]?.symbol ?? ''
}

// ---- Shared date formatter (Spec 4a, Requirement 20) ----------------------------------------
// One format for every screen, the WhatsApp message and the header. Built from fixed English names
// rather than Intl, so the output never depends on the runtime's ICU data (current ICU writes
// "Sept" for September in en-GB, which sat beside "Dec" on the vehicle page). Africa/Lagos is
// UTC+1 all year with no daylight saving, so a Lagos time is the instant + 1 hour read in UTC.

export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const
export const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const
const LAGOS_OFFSET_MS = 60 * 60 * 1000

/** A Date for an ISO calendar date (YYYY-MM-DD, read as UTC midnight) or timestamp; null if invalid. */
function parseIso(iso: string): Date | null {
  const d = new Date(iso + (/^\d{4}-\d{2}-\d{2}$/.test(iso) ? 'T00:00:00Z' : ''))
  return Number.isNaN(d.getTime()) ? null : d
}

/** The same instant, shifted so its UTC fields read as Africa/Lagos wall-clock time. */
function toLagos(d: Date): Date {
  return new Date(d.getTime() + LAGOS_OFFSET_MS)
}

const pad2 = (n: number) => String(n).padStart(2, '0')

/** "13 Dec 2026", "1 Sep 2026" everywhere a calendar date is shown (a stored value stays ISO).
 * A calendar date is never shifted; a timestamp is read as its UTC date (unchanged from Spec 2).
 * Returns "no date" for null, empty or invalid input. */
export function formatDisplayDate(iso: string | null | undefined): string {
  if (!iso) return 'no date'
  const d = parseIso(iso)
  if (!d) return 'no date'
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`
}

/** "Thu 18 Dec, 10:00": a moment (for example reminders.booked_for) in Africa/Lagos, 24-hour.
 * Returns "no date" for null, empty or invalid input. */
export function formatLagosDateTime(iso: string | null | undefined): string {
  if (!iso) return 'no date'
  const d = parseIso(iso)
  if (!d) return 'no date'
  const l = toLagos(d)
  return `${WEEKDAYS[l.getUTCDay()]} ${l.getUTCDate()} ${MONTHS[l.getUTCMonth()]}, ${pad2(l.getUTCHours())}:${pad2(l.getUTCMinutes())}`
}

/** "Mon 15 Dec 2026": the header date, in Africa/Lagos. Returns "no date" for an invalid Date. */
export function formatLagosHeaderDate(now: Date): string {
  if (Number.isNaN(now.getTime())) return 'no date'
  const l = toLagos(now)
  return `${WEEKDAYS[l.getUTCDay()]} ${l.getUTCDate()} ${MONTHS[l.getUTCMonth()]} ${l.getUTCFullYear()}`
}

/** Today's calendar date in Africa/Lagos as YYYY-MM-DD (the date the Reminder_Job uses). */
export function lagosIsoDate(instant: Date): string {
  return toLagos(instant).toISOString().slice(0, 10)
}

/** 61200 -> "61,200". Whole numbers only, rounded; no Intl, so output never varies by runtime. */
export function formatWholeNumber(n: number): string {
  const sign = n < 0 ? '-' : ''
  return sign + String(Math.round(Math.abs(n))).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
}
/** "petrol" -> "Petrol". Display only: first letter upper case, the rest unchanged; the stored value is not touched. */
export function capitaliseFirst(text: string): string {
  return text.length === 0 ? text : text.charAt(0).toUpperCase() + text.slice(1)
}

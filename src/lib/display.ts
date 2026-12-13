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

/** "13 Dec 2026" everywhere a date is shown (never used for a stored value, which stays ISO
 * YYYY-MM-DD). Accepts an ISO date or null/empty; returns a plain-English placeholder for either. */
export function formatDisplayDate(iso: string | null | undefined): string {
  if (!iso) return 'no date'
  const d = new Date(iso + (iso.length === 10 ? 'T00:00:00Z' : ''))
  if (Number.isNaN(d.getTime())) return 'no date'
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(d)
}

import { err, ok, type Result } from './result'

// Per-country rules. Every country goes through the same code path (Requirement 12.3).
// callingCode: ITU country calling code. trunkPrefix: digit(s) dialled before the national
// number at home, dropped in E.164. nationalLength: allowed national-number lengths (no trunk prefix).
export interface CountryRule {
  callingCode: string
  trunkPrefix: string
  nationalLength: readonly [min: number, max: number]
}

export const COUNTRY_RULES: Readonly<Record<string, CountryRule>> = {
  NG: { callingCode: '234', trunkPrefix: '0', nationalLength: [10, 10] },
  GB: { callingCode: '44', trunkPrefix: '0', nationalLength: [9, 10] },
  US: { callingCode: '1', trunkPrefix: '1', nationalLength: [10, 10] },
}

export type PhoneError = 'EMPTY' | 'UNSUPPORTED_COUNTRY' | 'INVALID_CHARACTERS' | 'INVALID_NUMBER'

export const E164_PATTERN = /^\+[1-9]\d{7,14}$/

export function normalisePhone(raw: string, countryCode: string): Result<string, PhoneError> {
  const rule = COUNTRY_RULES[countryCode.trim().toUpperCase()]
  if (!rule) return err('UNSUPPORTED_COUNTRY')

  let s = raw.trim()
  if (s === '') return err('EMPTY')

  // Allowed: digits, spaces, dots, dashes, parentheses, and one leading + (or 00).
  const international = s.startsWith('+') || s.startsWith('00')
  s = s.replace(/^(\+|00)/, '')
  if (/[^\d\s().-]/.test(s)) return err('INVALID_CHARACTERS')
  const digits = s.replace(/\D/g, '')

  const [min, max] = rule.nationalLength
  // A national number (whatever is left after the trunk prefix, or after +/00 and the calling
  // code, is removed) must start with a non-zero digit and fit the country's length: no supported
  // country's national numbers start with 0, so a candidate starting with 0 is never valid under
  // any reading, however it is split (e.g. "000000000" is rejected for every country, not read as
  // a 9-digit domestic GB number with a leading 0).
  const isNational = (n: string) => n.length >= min && n.length <= max && /^[1-9]/.test(n)
  let e164: string

  if (international) {
    // A number already in international form is kept; our own country's redundant trunk digit is dropped.
    let d = digits
    const own = rule.callingCode
    if (d.startsWith(own) && d.slice(own.length).startsWith(rule.trunkPrefix) && isNational(d.slice(own.length + rule.trunkPrefix.length))) {
      d = own + d.slice(own.length + rule.trunkPrefix.length)
    }
    e164 = '+' + d
  } else if (digits.startsWith(rule.trunkPrefix) && isNational(digits.slice(rule.trunkPrefix.length))) {
    e164 = '+' + rule.callingCode + digits.slice(rule.trunkPrefix.length)
  } else if (digits.startsWith(rule.callingCode) && isNational(digits.slice(rule.callingCode.length))) {
    e164 = '+' + digits
  } else if (isNational(digits)) {
    e164 = '+' + rule.callingCode + digits
  } else {
    return err('INVALID_NUMBER')
  }

  return E164_PATTERN.test(e164) ? ok(e164) : err('INVALID_NUMBER')
}

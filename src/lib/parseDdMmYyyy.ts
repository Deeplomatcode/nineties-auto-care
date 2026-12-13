// Strict DD/MM/YYYY parsing for CSV import (Requirement 9.7): any other format, or a date that
// does not exist (31/02/2024), is rejected rather than guessed at.
import { err, ok, type Result } from './result'

const PATTERN = /^(\d{2})\/(\d{2})\/(\d{4})$/

/** Parses `raw` as a strict DD/MM/YYYY date, returning the ISO (YYYY-MM-DD) form on success. */
export function parseDdMmYyyy(raw: string): Result<string, 'INVALID_FORMAT'> {
  const m = PATTERN.exec(raw.trim())
  if (!m) return err('INVALID_FORMAT')
  const day = Number(m[1])
  const month = Number(m[2])
  const year = Number(m[3])
  // Reject a day/month that is out of range outright, before asking the Date object to tell us
  // whether e.g. 31/02 overflowed into March — a round trip through UTC catches that rollover.
  if (month < 1 || month > 12 || day < 1 || day > 31) return err('INVALID_FORMAT')
  const d = new Date(Date.UTC(year, month - 1, day))
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) {
    return err('INVALID_FORMAT')
  }
  return ok(`${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`)
}

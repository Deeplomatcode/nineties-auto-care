// Spec 4a task 3.1: Property 13 (date formats) and fixed examples for the shared date formatter.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fc from 'fast-check'
import {
  formatDisplayDate, formatLagosDateTime, formatLagosHeaderDate, formatWholeNumber, lagosIsoDate, MONTHS, WEEKDAYS,
} from '../src/lib/display.ts'

const NUM_RUNS = Number(process.env.PBT_NUM_RUNS ?? 100)
const MON = MONTHS.join('|')
const WD = WEEKDAYS.join('|')
const instant = fc.date({ min: new Date('1990-01-01T00:00:00Z'), max: new Date('2100-12-31T23:59:59Z'), noInvalidDate: true })

test('Property 13: formatDisplayDate is "D Mon YYYY" with a three-letter month and round-trips the calendar date', () => {
  fc.assert(
    fc.property(instant, (d) => {
      const iso = d.toISOString().slice(0, 10)
      const out = formatDisplayDate(iso)
      const m = out.match(new RegExp(`^(\\d{1,2}) (${MON}) (\\d{4})$`))
      if (!m) return false
      const back = new Date(Date.UTC(Number(m[3]), MONTHS.indexOf(m[2] as (typeof MONTHS)[number]), Number(m[1])))
      return back.toISOString().slice(0, 10) === iso
    }),
    { numRuns: NUM_RUNS },
  )
})

test('Property 13: formatLagosDateTime is "Wkd D Mon, HH:MM" and equals the instant + 1 hour read in UTC', () => {
  fc.assert(
    fc.property(instant, (d) => {
      const out = formatLagosDateTime(d.toISOString())
      const l = new Date(d.getTime() + 3_600_000)
      const expected = `${WEEKDAYS[l.getUTCDay()]} ${l.getUTCDate()} ${MONTHS[l.getUTCMonth()]}, ${String(l.getUTCHours()).padStart(2, '0')}:${String(l.getUTCMinutes()).padStart(2, '0')}`
      return new RegExp(`^(${WD}) \\d{1,2} (${MON}), \\d{2}:\\d{2}$`).test(out) && out === expected
    }),
    { numRuns: NUM_RUNS },
  )
})

test('Property 13: the header date and Lagos calendar date agree with the +1 hour rule', () => {
  fc.assert(
    fc.property(instant, (d) => {
      const l = new Date(d.getTime() + 3_600_000)
      return formatLagosHeaderDate(d) === `${WEEKDAYS[l.getUTCDay()]} ${l.getUTCDate()} ${MONTHS[l.getUTCMonth()]} ${l.getUTCFullYear()}`
        && lagosIsoDate(d) === l.toISOString().slice(0, 10)
    }),
    { numRuns: NUM_RUNS },
  )
})

test('examples: the formats in Requirement 20', () => {
  assert.equal(formatDisplayDate('2026-12-18'), '18 Dec 2026')
  assert.equal(formatDisplayDate('2026-09-01'), '1 Sep 2026')
  assert.equal(formatLagosDateTime('2026-12-18T09:00:00Z'), 'Fri 18 Dec, 10:00')
  assert.equal(formatLagosDateTime('2026-12-18T10:00:00+01:00'), 'Fri 18 Dec, 10:00')
  assert.equal(formatLagosHeaderDate(new Date('2026-12-15T08:00:00Z')), 'Tue 15 Dec 2026')
})

test('a timestamp at 23:30 UTC is already the next day in Lagos', () => {
  const late = new Date('2026-12-14T23:30:00Z')
  assert.equal(lagosIsoDate(late), '2026-12-15')
  assert.equal(formatLagosHeaderDate(late), 'Tue 15 Dec 2026')
  assert.equal(formatLagosDateTime(late.toISOString()), 'Tue 15 Dec, 00:30')
})

test('Property 13: null, empty and invalid input give "no date" and never throw', () => {
  for (const bad of [null, undefined, '', 'not-a-date', '2026-13-45']) {
    assert.equal(formatDisplayDate(bad), 'no date')
    assert.equal(formatLagosDateTime(bad), 'no date')
  }
  assert.equal(formatLagosHeaderDate(new Date('garbage')), 'no date')
  fc.assert(fc.property(fc.string(), (s) => typeof formatDisplayDate(s) === 'string' && typeof formatLagosDateTime(s) === 'string'), { numRuns: NUM_RUNS })
})

test('formatWholeNumber groups thousands with commas and rounds', () => {
  assert.equal(formatWholeNumber(61200), '61,200')
  assert.equal(formatWholeNumber(999), '999')
  assert.equal(formatWholeNumber(1000), '1,000')
  assert.equal(formatWholeNumber(1234567.6), '1,234,568')
  assert.equal(formatWholeNumber(-4500), '-4,500')
  fc.assert(fc.property(fc.integer({ min: 0, max: 10_000_000 }), (n) => formatWholeNumber(n).replace(/,/g, '') === String(n)), { numRuns: NUM_RUNS })
})

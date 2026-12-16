// Spec 4a task 6.1: Properties 9 and 10, with the exact boundaries, for src/lib/workshopHealth.ts.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fc from 'fast-check'
import {
  mileageAccuracy, mileageAccuracyText, MILEAGE_ACCURACY_DEFINITION, returnRate, returnRateText, RETURN_RATE_DEFINITION,
} from '../src/lib/workshopHealth.ts'

const NUM_RUNS = Number(process.env.PBT_NUM_RUNS ?? 100)
const NOW = new Date('2026-12-15T09:00:00Z')
const DAY = 86_400_000
const ago = (d: number) => new Date(NOW.getTime() - d * DAY).toISOString()

test('Property 9: percent = round(100 × returned ÷ resolved) when resolved ≥ 3, otherwise not_enough', () => {
  fc.assert(
    fc.property(fc.array(fc.record({ returned: fc.boolean(), lost: fc.boolean() }), { maxLength: 40 }), (cycles) => {
      const r = returnRate(cycles)
      const returned = cycles.filter((c) => c.returned).length
      const resolved = cycles.filter((c) => c.returned || c.lost).length
      if (resolved < 3) return r.kind === 'not_enough'
      return r.kind === 'rate' && r.percent === Math.round((100 * returned) / resolved) && r.returned === returned && r.resolved === resolved
    }),
    { numRuns: NUM_RUNS },
  )
})

test('Return rate boundary: 2 resolved is not enough, 3 is; open cycles never count', () => {
  const open = { returned: false, lost: false }
  assert.deepEqual(returnRate([{ returned: true, lost: false }, { returned: false, lost: true }, open, open]), { kind: 'not_enough' })
  assert.deepEqual(returnRate([{ returned: true, lost: false }, { returned: true, lost: false }, { returned: false, lost: true }, open]),
    { kind: 'rate', percent: 67, returned: 2, resolved: 3 })
  const nine = Array.from({ length: 9 }, () => ({ returned: true, lost: false }))
  const r = returnRate([...nine, { returned: false, lost: true }, { returned: false, lost: true }])
  assert.equal(returnRateText(r), '82% \u2014 9 of 11 came back for a service')
  assert.equal(returnRateText({ kind: 'not_enough' }), 'Not enough history yet')
})

test('Property 10: the rounded median of |error_pct| over the last 30 days, or not_enough under 3 readings', () => {
  fc.assert(
    fc.property(
      fc.array(fc.record({ daysAgo: fc.double({ min: 0, max: 60, noNaN: true }), err: fc.option(fc.double({ min: -50, max: 50, noNaN: true }), { nil: null }) }), { maxLength: 30 }),
      (rows) => {
        const readings = rows.map((r) => ({ read_at: ago(r.daysAgo), error_pct: r.err }))
        const errs = rows.filter((r) => r.err !== null && r.daysAgo <= 30).map((r) => Math.abs(r.err!)).sort((a, b) => a - b)
        const got = mileageAccuracy(readings, NOW)
        if (errs.length < 3) return got.kind === 'not_enough'
        const mid = Math.floor(errs.length / 2)
        const median = errs.length % 2 ? errs[mid] : (errs[mid - 1] + errs[mid]) / 2
        return got.kind === 'within' && got.percent === Math.round(median) && got.count === errs.length
      },
    ),
    { numRuns: NUM_RUNS },
  )
})

test('Mileage accuracy boundaries: exactly 30 days counts, just over does not; 3 readings are enough; strings parse', () => {
  const r = (d: number, e: number | string | null) => ({ read_at: ago(d), error_pct: e })
  assert.deepEqual(mileageAccuracy([r(30, 4), r(1, -6), r(2, '8')], NOW), { kind: 'within', percent: 6, count: 3 })
  assert.deepEqual(mileageAccuracy([r(30.01, 4), r(1, -6), r(2, 8)], NOW), { kind: 'not_enough' })
  assert.deepEqual(mileageAccuracy([r(1, null), r(1, -6), r(2, 8)], NOW), { kind: 'not_enough' })
  assert.equal(mileageAccuracyText({ kind: 'within', percent: 6, count: 3 }), 'within 6%')
  assert.equal(mileageAccuracyText({ kind: 'not_enough' }), 'Not enough readings yet')
})

test('the definitions never claim the reminder caused the visit', () => {
  for (const t of [RETURN_RATE_DEFINITION, MILEAGE_ACCURACY_DEFINITION, returnRateText({ kind: 'rate', percent: 50, returned: 2, resolved: 4 })]) {
    assert.doesNotMatch(t, /thanks to|won back|because of|reminders? (worked|brought)/i)
  }
  assert.equal(RETURN_RATE_DEFINITION, 'Of the cars whose reminders have finished, how many came back for a service.')
})

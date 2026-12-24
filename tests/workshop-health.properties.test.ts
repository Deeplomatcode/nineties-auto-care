// Spec 4a task 6.1: Properties 9 and 10, with the exact boundaries, for src/lib/workshopHealth.ts.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fc from 'fast-check'
import {
  mileageAccuracy, mileageAccuracyText, MILEAGE_ACCURACY_DEFINITION, returnRate, returnRateText, RETURN_RATE_DEFINITION,
} from '../src/lib/workshopHealth.ts'
import { errorFromStored, errorVsDistance } from '../src/lib/estimateError.ts'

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

// A vehicle with a base reading 40 days ago (outside the window), then one reading per row, oldest first.
// Each row says how far was driven since the previous reading and how many km the estimate missed by.
type Row = { daysAgo: number; drivenKm: number; missKm: number; hasError: boolean }
function build(rows: Row[]) {
  const sorted = [...rows].sort((a, b) => b.daysAgo - a.daysAgo)
  let km = 100_000
  const readings: { vehicle_id: string; reading_km: number; read_at: string; error_pct: number | null }[] =
    [{ vehicle_id: 'v1', reading_km: km, read_at: ago(40), error_pct: null }]
  const pcts: number[] = []
  const kms: number[] = []
  for (const r of sorted) {
    km += r.drivenKm
    const predicted = km - r.missKm
    readings.push({ vehicle_id: 'v1', reading_km: km, read_at: ago(r.daysAgo), error_pct: r.hasError ? ((km - predicted) / km) * 100 : null })
    if (r.hasError) {
      pcts.push((Math.abs(r.missKm) / r.drivenKm) * 100)
      kms.push(Math.abs(r.missKm))
    }
  }
  return { readings, pcts, kms }
}
test('Property 10: median error vs distance driven (%), and in km, or not_enough under 3 readings', () => {
  fc.assert(
    fc.property(
      fc.array(
        fc.record({
          daysAgo: fc.double({ min: 0, max: 29, noNaN: true }),
          drivenKm: fc.integer({ min: 200, max: 3000 }),
          missKm: fc.integer({ min: -150, max: 150 }),
          hasError: fc.boolean(),
        }),
        { maxLength: 15 },
      ).map((rs) => rs.map((r, i) => ({ ...r, daysAgo: r.daysAgo + i * 1e-3 }))),
      (rows) => {
        const { readings, pcts, kms } = build(rows)
        const got = mileageAccuracy(readings, NOW)
        if (pcts.length < 3) return got.kind === 'not_enough'
        return got.kind === 'within' && got.count === pcts.length &&
          Math.abs(got.percent - median(pcts)) <= 0.51 && Math.abs(got.km - median(kms)) <= 0.51
      },
    ),
    { numRuns: NUM_RUNS },
  )
})
function median(a: number[]) {
  const s = [...a].sort((x, y) => x - y)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}
test('Mileage accuracy: 100,000 km, 1,440 km driven, 720 predicted is 50%, not the 0.7% the total odometer shows', () => {
  const stored = ((101_440 - 100_720) / 101_440) * 100
  assert.ok(stored < 0.71)
  const r = (km: number, d: number, e: number | null, v = 'v1') => ({ vehicle_id: v, reading_km: km, read_at: ago(d), error_pct: e })
  const base = r(100_000, 40, null)
  const got = mileageAccuracy([base, r(101_440, 5, Number(stored.toFixed(4))), r(101_440, 4, null, 'v2'), r(50_000, 41, null, 'v2'),
    r(103_000, 3, ((103_000 - 102_900) / 103_000) * 100), r(104_000, 2, ((104_000 - 103_800) / 104_000) * 100)], NOW)
  // errors: 720/1440 = 50%, 100/1560 = 6.4%, 200/1000 = 20% -> median 20%; km 720, 100, 200 -> median 200
  assert.deepEqual(got, { kind: 'within', percent: 20, km: 200, count: 3 })
  assert.deepEqual(errorFromStored(100_000, 101_440, Number(stored.toFixed(4)))!.pct.toFixed(1), '50.0')
  assert.deepEqual(errorVsDistance(100_000, 101_440, 100_720), { pct: 50, km: 720 })
  assert.equal(errorVsDistance(100_000, 100_000, 100_000), null)
})
test('Mileage accuracy boundaries: exactly 30 days counts, just over does not; 3 readings are enough; strings parse; voided are ignored', () => {
  const rd = (d: number, km: number, e: number | string | null, voided = false) =>
    ({ vehicle_id: 'v1', reading_km: km, read_at: ago(d), error_pct: e, voided_at: voided ? ago(1) : null })
  // 1,000 km driven each time; misses of 40, 60, 80 km at stored pct = miss / R2 * 100.
  const base = rd(60, 10_000, null)
  const a = rd(30, 11_000, (40 / 11_000) * 100)
  const b = rd(2, 12_000, String((-60 / 12_000) * 100))
  const c = rd(1, 13_000, (80 / 13_000) * 100)
  assert.deepEqual(mileageAccuracy([base, a, b, c], NOW), { kind: 'within', percent: 6, km: 60, count: 3 })
  assert.deepEqual(mileageAccuracy([base, { ...a, read_at: ago(30.01) }, b, c], NOW), { kind: 'not_enough' })
  assert.deepEqual(mileageAccuracy([base, { ...a, error_pct: null }, b, c], NOW), { kind: 'not_enough' })
  assert.deepEqual(mileageAccuracy([base, a, b, c, rd(0.5, 14_000, 9, true)], NOW), { kind: 'within', percent: 6, km: 60, count: 3 })
  assert.equal(mileageAccuracyText({ kind: 'within', percent: 6, km: 60, count: 3 }), 'off by 6% of distance driven, typically 60 km')
  assert.equal(mileageAccuracyText({ kind: 'not_enough' }), 'Not enough readings yet')
})
test('the definitions never claim the reminder caused the visit', () => {
  for (const t of [RETURN_RATE_DEFINITION, MILEAGE_ACCURACY_DEFINITION, returnRateText({ kind: 'rate', percent: 50, returned: 2, resolved: 4 })]) {
    assert.doesNotMatch(t, /thanks to|won back|because of|reminders? (worked|brought)/i)
  }
  assert.equal(RETURN_RATE_DEFINITION, 'Of the cars whose reminders have finished, how many came back for a service.')
})

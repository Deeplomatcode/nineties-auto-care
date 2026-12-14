// Spec 3 task 7.1: Property 7 (estimate error formula).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fc from 'fast-check'
import { estimateErrorPct } from '../src/lib/estimateError.ts'
const NUM_RUNS = Number(process.env.PBT_NUM_RUNS ?? 100)
const DAY = 86_400_000
const T0 = Date.UTC(2026, 0, 1)
test('Property 7: estimateErrorPct matches (R2 − (R1 + rate × days)) ÷ R2 × 100', () => {
  fc.assert(
    fc.property(
      fc.integer({ min: 0, max: 300_000 }),
      fc.integer({ min: 1, max: 300_000 }),
      fc.integer({ min: 1, max: 400 }),
      fc.integer({ min: 0, max: 1000 }),
      (km1, km2, gapDays, rate) => {
        const r1 = { readingKm: km1, readAt: new Date(T0).toISOString() }
        const r2 = { readingKm: km2, readAt: new Date(T0 + gapDays * DAY).toISOString() }
        const expected = ((km2 - (km1 + rate * gapDays)) / km2) * 100
        const got = estimateErrorPct(r1, r2, rate)
        return got !== null && Math.abs(got - expected) < 1e-9
      },
    ),
    { numRuns: NUM_RUNS },
  )
})
test('worked example: estimate 10,300 against a real 10,450 is about 1.44% under', () => {
  const r1 = { readingKm: 10_000, readAt: '2026-01-01T08:00:00Z' }
  const r2 = { readingKm: 10_450, readAt: '2026-01-31T08:00:00Z' }
  const got = estimateErrorPct(r1, r2, 10)
  assert.ok(got !== null && Math.abs(got - (150 / 10_450) * 100) < 1e-9)
})
test('a perfect estimate gives 0, and an overestimate is negative', () => {
  const r1 = { readingKm: 1000, readAt: '2026-01-01T00:00:00Z' }
  const r2 = { readingKm: 1300, readAt: '2026-01-11T00:00:00Z' }
  assert.equal(estimateErrorPct(r1, r2, 30), 0)
  assert.ok((estimateErrorPct(r1, r2, 40) as number) < 0)
})
test('undefined cases give null: R2 not later than R1, or R2 reading of 0', () => {
  const r1 = { readingKm: 1000, readAt: '2026-01-10T00:00:00Z' }
  assert.equal(estimateErrorPct(r1, { readingKm: 1200, readAt: '2026-01-10T00:00:00Z' }, 10), null)
  assert.equal(estimateErrorPct(r1, { readingKm: 1200, readAt: '2026-01-05T00:00:00Z' }, 10), null)
  assert.equal(estimateErrorPct(r1, { readingKm: 0, readAt: '2026-02-01T00:00:00Z' }, 10), null)
})

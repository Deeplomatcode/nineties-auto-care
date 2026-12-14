// Spec 3 tasks 4.1 and 4.2: Properties 2 and 3.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fc from 'fast-check'
import { effectiveDaysToDue, estimatedCurrentMileage, wholeDaysBetween } from '../src/lib/effectiveDaysToDue.ts'
const NUM_RUNS = Number(process.env.PBT_NUM_RUNS ?? 100)
const BASE = Date.UTC(2026, 5, 15)
const dateStr = (n: number) => new Date(BASE + n * 86_400_000).toISOString().slice(0, 10)
const TODAY = dateStr(0)
test('Property 2: estimatedCurrentMileage = r + km_per_day × d', () => {
  fc.assert(
    fc.property(fc.integer({ min: 0, max: 1_000_000 }), fc.integer({ min: 0, max: 1000 }), fc.integer({ min: 0, max: 5000 }), (r, k, d) =>
      estimatedCurrentMileage(r, k, d) === r + k * d),
    { numRuns: NUM_RUNS },
  )
})
test('wholeDaysBetween counts calendar days, negative when the target is earlier', () => {
  assert.equal(wholeDaysBetween('2026-06-15', '2026-06-22'), 7)
  assert.equal(wholeDaysBetween('2026-06-15', '2026-06-10'), -5)
  assert.equal(wholeDaysBetween('2026-12-31', '2027-01-01'), 1)
})
const figures = fc.record({
  dateOffset: fc.option(fc.integer({ min: -60, max: 120 }), { nil: null }),
  nextDueMileage: fc.option(fc.integer({ min: 0, max: 200_000 }), { nil: null }),
  est: fc.option(fc.integer({ min: 0, max: 200_000 }), { nil: null }),
  kmPerDay: fc.integer({ min: 1, max: 200 }),
})
test('Property 3: whichever figure is smaller wins, date wins ties, one-sided and empty cases', () => {
  fc.assert(
    fc.property(figures, (f) => {
      const got = effectiveDaysToDue({
        nextDueDate: f.dateOffset === null ? null : dateStr(f.dateOffset),
        nextDueMileage: f.nextDueMileage,
        estimatedCurrentMileage: f.est,
        kmPerDay: f.kmPerDay,
        today: TODAY,
      })
      const dateDays = f.dateOffset
      const kmDays = f.nextDueMileage === null || f.est === null ? null : Math.floor((f.nextDueMileage - f.est) / f.kmPerDay)
      if (dateDays === null && kmDays === null) return got === null
      if (got === null) return false
      if (dateDays === null) return got.trigger === 'mileage' && got.days === kmDays
      if (kmDays === null) return got.trigger === 'date' && got.days === dateDays
      const expectedDays = Math.min(dateDays, kmDays)
      const expectedTrigger = kmDays < dateDays ? 'mileage' : 'date'
      return got.days === expectedDays && got.trigger === expectedTrigger
    }),
    { numRuns: NUM_RUNS },
  )
})
test('an exact tie records trigger = date', () => {
  const got = effectiveDaysToDue({ nextDueDate: dateStr(10), nextDueMileage: 10_000, estimatedCurrentMileage: 9_900, kmPerDay: 10, today: TODAY })
  assert.deepEqual(got, { days: 10, trigger: 'date' })
})
test('no confirmed reading means no mileage figure (date alone is used)', () => {
  const got = effectiveDaysToDue({ nextDueDate: dateStr(20), nextDueMileage: 10_000, estimatedCurrentMileage: null, kmPerDay: 30, today: TODAY })
  assert.deepEqual(got, { days: 20, trigger: 'date' })
})
test('neither figure available gives null', () => {
  assert.equal(effectiveDaysToDue({ nextDueDate: null, nextDueMileage: null, estimatedCurrentMileage: 5000, kmPerDay: 30, today: TODAY }), null)
  assert.equal(effectiveDaysToDue({ nextDueDate: null, nextDueMileage: 9000, estimatedCurrentMileage: null, kmPerDay: 30, today: TODAY }), null)
})
test('mileage alone: rounds down (early, not late), goes negative once passed, and a stationary vehicle behaves sensibly', () => {
  const base = { nextDueDate: null, today: TODAY }
  assert.deepEqual(effectiveDaysToDue({ ...base, nextDueMileage: 1000, estimatedCurrentMileage: 900, kmPerDay: 30 }), { days: 3, trigger: 'mileage' }) // 100 km at 30/day = 3.33 days, counted as 3
  assert.deepEqual(effectiveDaysToDue({ ...base, nextDueMileage: 1000, estimatedCurrentMileage: 1100, kmPerDay: 30 }), { days: -4, trigger: 'mileage' }) // -3.33 floors to -4
  assert.deepEqual(effectiveDaysToDue({ ...base, nextDueMileage: 1000, estimatedCurrentMileage: 790, kmPerDay: 30 }), { days: 7, trigger: 'mileage' }) // 7.0 exactly
  assert.equal(effectiveDaysToDue({ ...base, nextDueMileage: 1000, estimatedCurrentMileage: 900, kmPerDay: 0 }), null)
  assert.deepEqual(effectiveDaysToDue({ ...base, nextDueMileage: 1000, estimatedCurrentMileage: 1000, kmPerDay: 0 }), { days: 0, trigger: 'mileage' })
})

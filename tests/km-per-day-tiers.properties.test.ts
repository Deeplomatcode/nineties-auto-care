// Spec 3 tasks 6.1 and 6.2: Properties 5 and 6.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fc from 'fast-check'
import { DEFAULT_KM_PER_DAY_BY_VEHICLE_USE, type VehicleUse } from '../src/lib/kmPerDay.ts'
import {
  clampTier1Rate, hasEnoughOwnHistory, resolveKmPerDayTier, tier1Rate, workshopAverageRate, type ReadingPoint,
} from '../src/lib/kmPerDayTiers.ts'
const NUM_RUNS = Number(process.env.PBT_NUM_RUNS ?? 100)
const DAY = 86_400_000
const T0 = Date.UTC(2026, 0, 1)
const at = (days: number) => new Date(T0 + days * DAY).toISOString()
const reading = (days: number, km: number): ReadingPoint => ({ reading_km: km, read_at: at(days) })
const readingsArb = fc.array(fc.record({ day: fc.integer({ min: 0, max: 60 }), km: fc.integer({ min: 0, max: 200_000 }) }), { maxLength: 6 })
  .map((rs) => rs.map((r) => reading(r.day, r.km)))
test('Property 5: hasEnoughOwnHistory is true iff two readings are at least 14 days apart', () => {
  fc.assert(
    fc.property(readingsArb, (readings) => {
      const days = readings.map((r) => Date.parse(r.read_at) / DAY)
      const spread = days.length < 2 ? 0 : Math.max(...days) - Math.min(...days)
      return hasEnoughOwnHistory(readings) === (readings.length >= 2 && spread >= 14)
    }),
    { numRuns: NUM_RUNS },
  )
})
test('Property 5: clampTier1Rate is null below 0 or above 1000 and unchanged otherwise', () => {
  fc.assert(
    fc.property(fc.double({ min: -5000, max: 5000, noNaN: true }), (rate) =>
      clampTier1Rate(rate) === (rate < 0 || rate > 1000 ? null : rate)),
    { numRuns: NUM_RUNS },
  )
  assert.equal(clampTier1Rate(0), 0)
  assert.equal(clampTier1Rate(1000), 1000)
  assert.equal(clampTier1Rate(-0.001), null)
  assert.equal(clampTier1Rate(1000.001), null)
})
test('14-day boundary: exactly 14 days passes, 13 days does not', () => {
  assert.equal(hasEnoughOwnHistory([reading(0, 1000), reading(14, 1280)]), true)
  assert.equal(hasEnoughOwnHistory([reading(0, 1000), reading(13, 1260)]), false)
  assert.equal(hasEnoughOwnHistory([reading(0, 1000)]), false)
  assert.equal(hasEnoughOwnHistory([]), false)
})
test('tier1Rate uses the earliest and latest readings, whatever order they arrive in', () => {
  assert.equal(tier1Rate([reading(28, 1560), reading(0, 1000), reading(10, 1100)]), 20)
  assert.equal(tier1Rate([reading(0, 1000), reading(10, 1200)]), null)
})
test('workshopAverageRate: 4 eligible vehicles gives null, 5 gives the mean', () => {
  const v = (r: number | null) => ({ tier1Rate: r })
  assert.equal(workshopAverageRate([v(10), v(20), v(30), v(40), v(null)]), null)
  assert.equal(workshopAverageRate([v(10), v(20), v(30), v(40), v(50), v(null)]), 30)
})
const USES: VehicleUse[] = ['private', 'ride_hailing', 'commercial', 'fleet']
const eligible = (rate: number): ReadingPoint[] => [reading(0, 10_000), reading(20, 10_000 + rate * 20)]
const ineligible: ReadingPoint[] = [reading(0, 10_000), reading(5, 10_050)]
test('Property 6: own history, else workshop average (5+ peers), else the default constant', () => {
  fc.assert(
    fc.property(
      fc.constantFrom(...USES),
      fc.boolean(),
      fc.array(fc.option(fc.integer({ min: 1, max: 200 }), { nil: null }), { maxLength: 9 }),
      fc.integer({ min: 1, max: 200 }),
      (use, ownEligible, peerRates, ownRate) => {
        const got = resolveKmPerDayTier({
          ownReadings: ownEligible ? eligible(ownRate) : ineligible,
          peerReadings: peerRates.map((r) => (r === null ? ineligible : eligible(r))),
          vehicleUse: use,
        })
        const usable = peerRates.filter((r): r is number => r !== null)
        if (ownEligible) return got.source === 'own_history' && Math.abs(got.value - ownRate) < 1e-9
        if (usable.length >= 5) {
          const mean = usable.reduce((a, b) => a + b, 0) / usable.length
          return got.source === 'workshop_average' && Math.abs(got.value - mean) < 1e-9
        }
        return got.source === 'default' && got.value === DEFAULT_KM_PER_DAY_BY_VEHICLE_USE[use]
      },
    ),
    { numRuns: NUM_RUNS },
  )
})
test('5-vehicle boundary: 5 eligible peers use the workshop average, 4 fall to the default', () => {
  const five = [10, 20, 30, 40, 50].map(eligible)
  assert.deepEqual(resolveKmPerDayTier({ ownReadings: [], peerReadings: five, vehicleUse: 'private' }), { value: 30, source: 'workshop_average' })
  assert.deepEqual(resolveKmPerDayTier({ ownReadings: [], peerReadings: five.slice(0, 4), vehicleUse: 'private' }), { value: 12, source: 'default' })
})
test('an implausible own rate falls through; an implausible peer rate does not count towards the 5', () => {
  const tooFast = [reading(0, 0), reading(14, 20_000)] // ~1428 km/day
  const backwards = [reading(0, 5000), reading(20, 4000)]
  assert.deepEqual(resolveKmPerDayTier({ ownReadings: tooFast, peerReadings: [], vehicleUse: 'fleet' }), { value: 90, source: 'default' })
  assert.deepEqual(resolveKmPerDayTier({ ownReadings: backwards, peerReadings: [], vehicleUse: 'ride_hailing' }), { value: 30, source: 'default' })
  const four = [10, 20, 30, 40].map(eligible)
  assert.equal(resolveKmPerDayTier({ ownReadings: [], peerReadings: [...four, tooFast], vehicleUse: 'private' }).source, 'default')
})
test('an unrecognised vehicle_use falls back to private with a warning and does not throw', () => {
  const got = resolveKmPerDayTier({ ownReadings: [], peerReadings: [], vehicleUse: 'spaceship' })
  assert.equal(got.value, 12)
  assert.equal(got.source, 'default')
  assert.match(got.warning ?? '', /spaceship/)
  assert.equal(resolveKmPerDayTier({ ownReadings: [], peerReadings: [], vehicleUse: null }).warning !== undefined, true)
  assert.equal(resolveKmPerDayTier({ ownReadings: [], peerReadings: [], vehicleUse: 'fleet' }).warning, undefined)
})
test('one bad vehicle does not stop the run: every other vehicle is still resolved', () => {
  const vehicles = [
    { id: 'a', use: 'private', own: eligible(25) },
    { id: 'bad', use: 'spaceship', own: [] as ReadingPoint[] },
    { id: 'c', use: 'fleet', own: [] as ReadingPoint[] },
  ]
  const warnings: string[] = []
  const results = vehicles.map((v) => {
    const r = resolveKmPerDayTier({ ownReadings: v.own, peerReadings: [], vehicleUse: v.use })
    if (r.warning) warnings.push(`${v.id}: ${r.warning}`)
    return { id: v.id, ...r }
  })
  assert.equal(results.length, 3)
  assert.deepEqual(results.map((r) => r.source), ['own_history', 'default', 'default'])
  assert.equal(results[2].value, 90)
  assert.equal(warnings.length, 1)
  assert.match(warnings[0], /^bad:/)
})

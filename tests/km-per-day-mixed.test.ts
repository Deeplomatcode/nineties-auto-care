// Mixed mileage rule: keep the long-history km/day unless the car's recent habit has really changed.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  HABIT_CHANGE_THRESHOLD,
  mixedTier1Rate,
  resolveKmPerDayTier,
  type ReadingPoint,
} from '../src/lib/kmPerDayTiers.ts'

const DAY_MS = 86_400_000
const TODAY = Date.UTC(2026, 6, 1)
const at = (daysAgo: number) => new Date(TODAY - daysAgo * DAY_MS).toISOString()
const pt = (daysAgo: number, km: number, voided = false): ReadingPoint => ({
  reading_km: km,
  read_at: at(daysAgo),
  voided_at: voided ? at(0) : null,
})
const asOf = new Date(TODAY)

/** A reading every 30 days for `months` months at `rate` km/day, ending today. */
function steady(rate: number, months = 12, endKm = 50_000): ReadingPoint[] {
  const out: ReadingPoint[] = []
  for (let m = months; m >= 0; m--) out.push(pt(m * 30, endKm - m * 30 * rate))
  return out
}

test('the threshold is 20%', () => {
  assert.equal(HABIT_CHANGE_THRESHOLD, 0.2)
})

test('steady car keeps the long-history rate', () => {
  const readings = steady(40)
  assert.ok(Math.abs((mixedTier1Rate(readings, asOf) as number) - 40) < 1e-9)
})

test('small wobble inside the threshold keeps the long-history rate', () => {
  // 360 days at 40 km/day, then the last month at 44 km/day (10% higher).
  const readings = [...steady(40, 11, 50_000 - 30 * 44), pt(0, 50_000)]
  const long = resolveKmPerDayTier({ ownReadings: readings, peerReadings: [], vehicleUse: 'private', habitChangeThreshold: null }).value
  const mixed = resolveKmPerDayTier({ ownReadings: readings, peerReadings: [], vehicleUse: 'private', asOf }).value
  assert.equal(mixed, long)
})

test('habit change switches to the recent rate', () => {
  // 40 km/day for 9 months, then 100 km/day for the last 3 months.
  const old = steady(40, 12, 50_000 - 90 * 100).filter((r) => Date.parse(r.read_at) < TODAY - 90 * DAY_MS)
  const recent = [pt(60, 50_000 - 60 * 100), pt(30, 50_000 - 30 * 100), pt(0, 50_000)]
  const readings = [...old, ...recent]
  const res = resolveKmPerDayTier({ ownReadings: readings, peerReadings: [], vehicleUse: 'private', asOf })
  assert.equal(res.source, 'own_history')
  assert.ok(Math.abs(res.value - 100) < 1e-9, `expected 100, got ${res.value}`)
  // With the rule switched off, the old behaviour is a long-history average well below 100.
  const off = resolveKmPerDayTier({ ownReadings: readings, peerReadings: [], vehicleUse: 'private', habitChangeThreshold: null })
  assert.ok(off.value < 70)
})

test('parked car keeps the long-history rate', () => {
  // About 10 km/day all year. The last three readings show 10.8 km/day, ordinary wobble for a parked car.
  const readings = [...steady(10, 12, 30_000).filter((r) => Date.parse(r.read_at) < TODAY - 60 * DAY_MS), pt(60, 29_350), pt(30, 29_660), pt(0, 30_000)]
  const long = resolveKmPerDayTier({ ownReadings: readings, peerReadings: [], vehicleUse: 'private', habitChangeThreshold: null }).value
  const mixed = mixedTier1Rate(readings, asOf) as number
  assert.equal(mixed, long)
  assert.ok(mixed > 9 && mixed < 12)
})

test('a gap with no recent readings keeps the long-history rate', () => {
  // Last reading is 200 days ago; the last three would show a different rate but are too old.
  const readings = [pt(500, 10_000), pt(400, 14_000), pt(300, 18_000), pt(230, 19_400), pt(215, 19_700), pt(200, 20_000)]
  const long = resolveKmPerDayTier({ ownReadings: readings, peerReadings: [], vehicleUse: 'private', habitChangeThreshold: null }).value
  assert.equal(mixedTier1Rate(readings, asOf), long)
})

test('last three readings less than 14 days apart keep the long-history rate', () => {
  // The last three readings span 5 days and look fast (200 km/day), but 5 days is too short to trust.
  const tight = [pt(300, 10_000), pt(200, 14_000), pt(10, 21_600), pt(8, 22_000), pt(5, 22_600)]
  const long = resolveKmPerDayTier({ ownReadings: tight, peerReadings: [], vehicleUse: 'private', habitChangeThreshold: null }).value
  assert.equal(mixedTier1Rate(tight, asOf), long)
})

test('fewer than three readings keep the old behaviour', () => {
  const two = [pt(60, 10_000), pt(0, 12_400)]
  assert.equal(mixedTier1Rate(two, asOf), 40)
  assert.equal(mixedTier1Rate([pt(0, 10_000)], asOf), null)
})

test('voided readings are ignored', () => {
  // The recent habit looks changed only because of two voided readings; without them it is steady.
  const base = steady(40)
  const withVoided: ReadingPoint[] = [...base, pt(20, 90_000, true), pt(10, 95_000, true)]
  assert.equal(mixedTier1Rate(withVoided, asOf), mixedTier1Rate(base, asOf))
  // A voided reading must not count toward the three recent readings or the history span either.
  const onlyVoidedHistory: ReadingPoint[] = [pt(100, 1, true), pt(0, 99_999, true), pt(5, 5_000)]
  assert.equal(mixedTier1Rate(onlyVoidedHistory, asOf), null)
  // The same through resolveKmPerDayTier, for the vehicle itself and for its peers.
  const res = resolveKmPerDayTier({ ownReadings: withVoided, peerReadings: [], vehicleUse: 'private', asOf })
  assert.ok(Math.abs(res.value - 40) < 1e-9)
})

test('an implausible recent rate keeps the long-history rate', () => {
  // The last three readings imply more than 1,000 km/day (a typing mistake), so they are not used.
  const readings = [...steady(40, 11, 50_000 - 30 * 40), pt(15, 50_000 - 600), pt(0, 80_000)]
  const long = resolveKmPerDayTier({ ownReadings: readings, peerReadings: [], vehicleUse: 'private', habitChangeThreshold: null }).value
  assert.equal(mixedTier1Rate(readings, asOf), long)
})

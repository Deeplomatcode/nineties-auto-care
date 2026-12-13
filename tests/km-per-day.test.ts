// D23 (owner's project decision log, approved 11 Dec): default km/day by vehicle use, replacing
// the single workshop-wide default_km_per_day fallback. Confirmed mapping: private -> 12,
// commercial and ride_hailing -> 30, fleet -> 90. This file only tests the constants table;
// nothing yet consumes it (Spec 3's reminder engine will).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_KM_PER_DAY_BY_VEHICLE_USE, defaultKmPerDay } from '../src/lib/kmPerDay.ts'
import { VEHICLE_USE_OPTIONS } from '../src/vehicles.ts'

test('D23 mapping: private 12, commercial and ride_hailing 30, fleet 90', () => {
  assert.equal(DEFAULT_KM_PER_DAY_BY_VEHICLE_USE.private, 12)
  assert.equal(DEFAULT_KM_PER_DAY_BY_VEHICLE_USE.commercial, 30)
  assert.equal(DEFAULT_KM_PER_DAY_BY_VEHICLE_USE.ride_hailing, 30)
  assert.equal(DEFAULT_KM_PER_DAY_BY_VEHICLE_USE.fleet, 90)
})

test('every vehicle_use database value is covered exactly once', () => {
  const keys = Object.keys(DEFAULT_KM_PER_DAY_BY_VEHICLE_USE).sort()
  assert.deepEqual(keys, [...VEHICLE_USE_OPTIONS].sort())
})

test('defaultKmPerDay reads the table; null for unknown or missing values', () => {
  assert.equal(defaultKmPerDay('private'), 12)
  assert.equal(defaultKmPerDay('ride_hailing'), 30)
  assert.equal(defaultKmPerDay('commercial'), 30)
  assert.equal(defaultKmPerDay('fleet'), 90)
  assert.equal(defaultKmPerDay('not_a_real_use'), null)
  assert.equal(defaultKmPerDay(null), null)
  assert.equal(defaultKmPerDay(undefined), null)
})

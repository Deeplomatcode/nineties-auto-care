// Task 12.1: Property 8 (service interval cap). fast-check: the form accepts an interval pair
// iff 0 < mileageInterval <= 4000 and 0 < serviceIntervalDays <= 180.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fc from 'fast-check'
import { isValidInterval, MAX_MILEAGE_INTERVAL, MAX_SERVICE_INTERVAL_DAYS } from '../src/serviceRecords.ts'

const NUM_RUNS = Number(process.env.PBT_NUM_RUNS ?? 100)

test('Property 8: service interval cap — accepted iff 0 < m <= 4000 and 0 < d <= 180', () => {
  fc.assert(
    fc.property(
      fc.integer({ min: -10000, max: 10000 }),
      fc.integer({ min: -10000, max: 10000 }),
      (mileageInterval, serviceIntervalDays) => {
        const expected =
          mileageInterval > 0 &&
          mileageInterval <= MAX_MILEAGE_INTERVAL &&
          serviceIntervalDays > 0 &&
          serviceIntervalDays <= MAX_SERVICE_INTERVAL_DAYS
        assert.equal(isValidInterval(mileageInterval, serviceIntervalDays), expected)
      },
    ),
    { numRuns: NUM_RUNS },
  )
})

test('boundary values: exactly 4000/180 accepted, 4001/181 rejected, 0/0 rejected', () => {
  assert.equal(isValidInterval(4000, 180), true)
  assert.equal(isValidInterval(4001, 180), false)
  assert.equal(isValidInterval(4000, 181), false)
  assert.equal(isValidInterval(0, 90), false)
  assert.equal(isValidInterval(3000, 0), false)
})

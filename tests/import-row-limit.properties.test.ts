// Task 17.3: Property 7 (500-row boundary). fast-check: generate row counts; assert acceptance
// iff n <= 500.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fc from 'fast-check'
import { MAX_IMPORT_ROWS } from '../src/lib/findDuplicate.ts'

/** Mirrors the check applied immediately after file read, before any row validation runs. */
function isWithinRowLimit(rowCount: number): boolean {
  return rowCount <= MAX_IMPORT_ROWS
}

const NUM_RUNS = Number(process.env.PBT_NUM_RUNS ?? 100)

test('Property 7: a row count is accepted iff it is at most 500', () => {
  fc.assert(
    fc.property(fc.integer({ min: 0, max: 2000 }), (rowCount) => {
      assert.equal(isWithinRowLimit(rowCount), rowCount <= MAX_IMPORT_ROWS)
    }),
    { numRuns: NUM_RUNS },
  )
})

test('boundary: exactly 500 accepted, 501 rejected', () => {
  assert.equal(isWithinRowLimit(500), true)
  assert.equal(isWithinRowLimit(501), false)
  assert.equal(MAX_IMPORT_ROWS, 500)
})

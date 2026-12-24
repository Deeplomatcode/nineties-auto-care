// Feature: reply-capture-ai, Property 11: Voided readings change nothing downstream
// Validates: Requirements 12.13, 12.14
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fc from 'fast-check'
import { activeReadings } from '../src/lib/readings.ts'
import { tier1Rate } from '../src/lib/kmPerDayTiers.ts'
import { mileageAccuracy } from '../src/lib/workshopHealth.ts'

const NUM_RUNS = Math.max(100, Number(process.env.PBT_NUM_RUNS ?? 100))
const DAY_MS = 86_400_000
const NOW = new Date(Date.UTC(2026, 6, 1))

interface Row {
  vehicle_id: string
  reading_km: number
  read_at: string
  error_pct: number | null
  voided_at: string | null
}

const activeArb: fc.Arbitrary<Row> = fc.record({
  vehicle_id: fc.constantFrom('v1', 'v2'),
  reading_km: fc.integer({ min: 0, max: 1_500_000 }),
  // Spread over about 60 days before NOW so some fall inside the 30-day accuracy window.
  read_at: fc.integer({ min: 0, max: 60 * 24 * 60 }).map((m) => new Date(NOW.getTime() - m * 60_000).toISOString()),
  error_pct: fc.option(fc.integer({ min: -100, max: 100 }), { nil: null }),
  voided_at: fc.constant(null),
})

const voidedArb: fc.Arbitrary<Row> = activeArb.map((r) => ({
  ...r,
  voided_at: new Date(NOW.getTime() - DAY_MS).toISOString(),
}))

function results(rows: Row[]) {
  const kept = activeReadings(rows)
  return { rate: tier1Rate(kept), accuracy: mileageAccuracy(kept, NOW) }
}

test('Property 11: adding voided readings changes neither tier1Rate nor mileageAccuracy', () => {
  fc.assert(
    fc.property(
      fc.array(activeArb, { maxLength: 10 }),
      fc.array(voidedArb, { maxLength: 10 }),
      fc.integer({ min: 0, max: 1_000_000 }),
      (active, voided, seed) => {
        // Interleave the voided rows at positions derived from the seed.
        const mixed = [...active]
        voided.forEach((v, i) => {
          mixed.splice((seed + i * 7) % (mixed.length + 1), 0, v)
        })
        assert.deepEqual(activeReadings(mixed), active)
        assert.deepEqual(results(mixed), results(active))
      },
    ),
    { numRuns: NUM_RUNS },
  )
})

test('Property 11: a voided reading is ignored even when it is the earliest or latest', () => {
  const rows: Row[] = [
    { reading_km: 10_000, read_at: '2026-05-01T00:00:00.000Z', error_pct: 5, voided_at: null },
    { reading_km: 10_600, read_at: '2026-05-31T00:00:00.000Z', error_pct: 5, voided_at: null },
  ]
  const extra: Row[] = [
    { reading_km: 0, read_at: '2026-01-01T00:00:00.000Z', error_pct: 90, voided_at: '2026-06-01T00:00:00.000Z' },
    { reading_km: 900_000, read_at: '2026-06-20T00:00:00.000Z', error_pct: 90, voided_at: '2026-06-21T00:00:00.000Z' },
  ]
  assert.deepEqual(results([...extra, ...rows]), results(rows))
  assert.equal(tier1Rate(activeReadings([...extra, ...rows])), 20)
})

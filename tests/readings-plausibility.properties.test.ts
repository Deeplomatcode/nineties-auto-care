// Feature: reply-capture-ai, Property 10: Reading plausibility
// Validates: Requirements 11.5, 11.6, 11.7, 11.10, 13.15
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fc from 'fast-check'
import { activeReadings, checkReading, readingMessage, MAX_READING_KM } from '../src/lib/readings.ts'

const NUM_RUNS = Number(process.env.PBT_NUM_RUNS ?? 100)
const DAY_MS = 86_400_000
const BASE = Date.UTC(2026, 0, 1)

interface Row {
  reading_km: number
  read_at: Date
  voided_at: Date | null
}

const rowArb: fc.Arbitrary<Row> = fc.record({
  reading_km: fc.integer({ min: 0, max: MAX_READING_KM }),
  read_at: fc.integer({ min: 0, max: 400 * 24 * 60 }).map((m) => new Date(BASE + m * 60_000)),
  voided_at: fc.option(fc.constant(new Date(BASE + 500 * DAY_MS)), { nil: null }),
})
const historyArb = fc.array(rowArb, { maxLength: 8 })

const newArb = fc.record({
  reading_km: fc.oneof(
    fc.integer({ min: 0, max: MAX_READING_KM }),
    fc.integer({ min: -50, max: MAX_READING_KM + 50 }),
    fc.double({ min: 0, max: 2_000_000, noNaN: true }),
  ),
  read_at: fc.integer({ min: 0, max: 450 * 24 * 60 }).map((m) => new Date(BASE + m * 60_000)),
})

// Independent reference: latest active reading by read_at, ties broken by the higher km.
function reference(n: { reading_km: number; read_at: Date }, history: Row[]): boolean {
  if (!Number.isInteger(n.reading_km) || n.reading_km < 0 || n.reading_km > MAX_READING_KM) return false
  const active = history.filter((r) => r.voided_at === null)
  if (active.length === 0) return true
  const latest = active.reduce((a, b) =>
    b.read_at.getTime() > a.read_at.getTime() ||
    (b.read_at.getTime() === a.read_at.getTime() && b.reading_km > a.reading_km)
      ? b
      : a,
  )
  if (n.reading_km < latest.reading_km) return false
  const days = Math.max((n.read_at.getTime() - latest.read_at.getTime()) / DAY_MS, 1)
  return (n.reading_km - latest.reading_km) / days <= 1000
}

test('Property 10: accepted exactly when the reference rules accept', () => {
  fc.assert(
    fc.property(newArb, historyArb, (n, history) => {
      assert.equal(checkReading(n, history).ok, reference(n, history))
    }),
    { numRuns: NUM_RUNS },
  )
})

test('Property 10: non-whole or out-of-range readings are refused as out of range', () => {
  fc.assert(
    fc.property(
      fc.oneof(
        fc.integer({ min: -1_000_000, max: -1 }),
        fc.integer({ min: MAX_READING_KM + 1, max: 5_000_000 }),
        fc.double({ min: 0, max: MAX_READING_KM, noNaN: true }).filter((x) => !Number.isInteger(x)),
      ),
      historyArb,
      (km, history) => {
        const r = checkReading({ reading_km: km, read_at: new Date(BASE + 600 * DAY_MS) }, history)
        assert.equal(r.ok, false)
        if (!r.ok) {
          assert.equal(r.code, 'reading_out_of_range')
          assert.ok(readingMessage(r).length > 0)
        }
      },
    ),
    { numRuns: NUM_RUNS },
  )
})

test('Property 10: lower than the latest active reading is refused', () => {
  fc.assert(
    fc.property(
      fc.integer({ min: 1, max: MAX_READING_KM }),
      fc.integer({ min: 1, max: MAX_READING_KM }),
      fc.integer({ min: 0, max: 300 }),
      (prevKm, drop, days) => {
        const lower = Math.max(0, prevKm - drop)
        fc.pre(lower < prevKm)
        const prev = { reading_km: prevKm, read_at: new Date(BASE) }
        const r = checkReading({ reading_km: lower, read_at: new Date(BASE + days * DAY_MS) }, [prev])
        assert.deepEqual(r, { ok: false, code: 'reading_lower_than_previous', previousKm: prevKm })
      },
    ),
    { numRuns: NUM_RUNS },
  )
})

test('Property 10: more than 1,000 km a day is refused, up to 1,000 km a day is accepted', () => {
  fc.assert(
    fc.property(
      fc.integer({ min: 0, max: 100_000 }),
      fc.integer({ min: 1, max: 200 }),
      (prevKm, days) => {
        const prev = { reading_km: prevKm, read_at: new Date(BASE) }
        const at = new Date(BASE + days * DAY_MS)
        const atLimit = checkReading({ reading_km: prevKm + 1000 * days, read_at: at }, [prev])
        assert.equal(atLimit.ok, true)
        const over = checkReading({ reading_km: prevKm + 1000 * days + 1, read_at: at }, [prev])
        assert.deepEqual(over, { ok: false, code: 'reading_rate_implausible', previousKm: prevKm })
      },
    ),
    { numRuns: NUM_RUNS },
  )
})

test('Property 10: a gap under one day counts as one day', () => {
  fc.assert(
    fc.property(
      fc.integer({ min: 0, max: 100_000 }),
      fc.integer({ min: 0, max: DAY_MS - 1 }),
      (prevKm, gapMs) => {
        const prev = { reading_km: prevKm, read_at: new Date(BASE) }
        const at = new Date(BASE + gapMs)
        assert.equal(checkReading({ reading_km: prevKm + 1000, read_at: at }, [prev]).ok, true)
        assert.equal(checkReading({ reading_km: prevKm + 1001, read_at: at }, [prev]).ok, false)
      },
    ),
    { numRuns: NUM_RUNS },
  )
})

test('Property 10: voided readings never influence the answer', () => {
  fc.assert(
    fc.property(newArb, historyArb, historyArb, (n, history, extra) => {
      const voided = extra.map((r) => ({ ...r, voided_at: new Date(BASE + 500 * DAY_MS) }))
      const activeOnly = history.filter((r) => r.voided_at === null)
      assert.deepEqual(checkReading(n, [...history, ...voided]), checkReading(n, activeOnly))
      assert.deepEqual(activeReadings([...history, ...voided]), activeOnly)
    }),
    { numRuns: NUM_RUNS },
  )
})

test('Property 10: only voided readings behaves like no history', () => {
  fc.assert(
    fc.property(newArb, historyArb, (n, history) => {
      const voided = history.map((r) => ({ ...r, voided_at: new Date(BASE + 500 * DAY_MS) }))
      assert.deepEqual(checkReading(n, voided), checkReading(n, []))
    }),
    { numRuns: NUM_RUNS },
  )
})

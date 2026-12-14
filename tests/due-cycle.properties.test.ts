// Spec 3 task 3.1: Property 1 (Due_Cycle selection) plus the superseded-record example.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fc from 'fast-check'
import { selectDueCycle, type ServiceRecordRow } from '../src/lib/dueCycle.ts'
const NUM_RUNS = Number(process.env.PBT_NUM_RUNS ?? 100)
const DAY = 86_400_000
const BASE = Date.UTC(2026, 0, 1)
const dateStr = (n: number) => new Date(BASE + n * DAY).toISOString().slice(0, 10)
const rowArb = fc.record({
  status: fc.constantFrom('completed', 'scheduled', 'cancelled'),
  dateOffset: fc.option(fc.integer({ min: 0, max: 40 }), { nil: null }),
  createdOffset: fc.integer({ min: 0, max: 1_000_000 }),
})
const rowsArb = fc.array(rowArb, { maxLength: 12 }).map((rows) =>
  // unique created_at per row so no full ties exist (a full tie is documented as input order)
  rows.map((r, i): ServiceRecordRow => ({
    id: `r${i}`,
    status: r.status,
    last_service_date: r.dateOffset === null ? null : dateStr(r.dateOffset),
    created_at: new Date(BASE + (r.createdOffset * 20 + i) * 1000).toISOString(),
  })),
)
test('Property 1: selectDueCycle returns the latest non-cancelled row by date then created_at', () => {
  fc.assert(
    fc.property(rowsArb, (rows) => {
      const live = rows.filter((r) => r.status !== 'cancelled')
      const got = selectDueCycle(rows)
      if (live.length === 0) return got === null
      const key = (r: ServiceRecordRow) => [
        r.last_service_date === null ? -Infinity : Date.parse(r.last_service_date),
        Date.parse(r.created_at),
      ]
      const sorted = [...live].sort((a, b) => {
        const [ad, ac] = key(a)
        const [bd, bc] = key(b)
        return ad === bd ? bc - ac : bd > ad ? 1 : -1
      })
      return got !== null && got.id === sorted[0].id && got.status !== 'cancelled'
    }),
    { numRuns: NUM_RUNS },
  )
})
test('a cancelled row is never selected, and an empty or all-cancelled set gives null', () => {
  assert.equal(selectDueCycle([]), null)
  const cancelled: ServiceRecordRow = { id: 'a', status: 'cancelled', last_service_date: '2026-05-01', created_at: '2026-05-01T08:00:00Z' }
  assert.equal(selectDueCycle([cancelled]), null)
})
test('a null last_service_date loses to any dated row, and created_at breaks a date tie', () => {
  const undated: ServiceRecordRow = { id: 'undated', status: 'completed', last_service_date: null, created_at: '2026-09-01T00:00:00Z' }
  const old: ServiceRecordRow = { id: 'old', status: 'completed', last_service_date: '2026-01-01', created_at: '2026-01-01T09:00:00Z' }
  const sameDayLater: ServiceRecordRow = { id: 'later', status: 'completed', last_service_date: '2026-01-01', created_at: '2026-01-01T15:00:00Z' }
  assert.equal(selectDueCycle([undated, old])?.id, 'old')
  assert.equal(selectDueCycle([old, sameDayLater, undated])?.id, 'later')
})
test('an older record never stays the Due_Cycle once a newer one exists (no reminder from the stale row)', () => {
  const older: ServiceRecordRow & { next_due_date: string } = {
    id: 'older', status: 'completed', last_service_date: '2026-01-10', created_at: '2026-01-10T09:00:00Z', next_due_date: '2026-07-10',
  }
  const newer: ServiceRecordRow & { next_due_date: string } = {
    id: 'newer', status: 'completed', last_service_date: '2026-06-01', created_at: '2026-06-01T09:00:00Z', next_due_date: '2026-12-01',
  }
  assert.equal(selectDueCycle([older, newer])?.id, 'newer')
  assert.equal(selectDueCycle([newer, older])?.id, 'newer')
})

// Pure-function tests for the due status rule (Overdue / Due soon / OK, date OR mileage,
// whichever comes first). DUE_SOON_DAYS/DUE_SOON_KM are the constants the task asked for.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fc from 'fast-check'
import { computeDueStatus, DUE_SOON_DAYS, DUE_SOON_KM } from '../src/lib/dueStatus.ts'

const TODAY = new Date('2026-12-13T00:00:00Z')

// ---- Date-only ----

test('date-only: overdue when the due date has passed, with the exact day count', () => {
  assert.deepEqual(
    computeDueStatus({ nextDueDate: '2026-12-01', nextDueMileage: null, currentMileage: null }, TODAY),
    { kind: 'overdue', reason: 'Overdue by 12 days' },
  )
  assert.deepEqual(
    computeDueStatus({ nextDueDate: '2026-12-12', nextDueMileage: null, currentMileage: null }, TODAY),
    { kind: 'overdue', reason: 'Overdue by 1 day' },
  )
})

test('date-only: due soon within DUE_SOON_DAYS, OK beyond it', () => {
  assert.deepEqual(
    computeDueStatus({ nextDueDate: '2026-12-13', nextDueMileage: null, currentMileage: null }, TODAY),
    { kind: 'due-soon', reason: 'Due in 0 days' },
  )
  assert.deepEqual(
    computeDueStatus({ nextDueDate: '2026-12-20', nextDueMileage: null, currentMileage: null }, TODAY),
    { kind: 'due-soon', reason: 'Due in 7 days' },
  )
  assert.equal(
    computeDueStatus({ nextDueDate: '2026-12-27', nextDueMileage: null, currentMileage: null }, TODAY).kind,
    'due-soon',
  ) // exactly DUE_SOON_DAYS away
  assert.deepEqual(
    computeDueStatus({ nextDueDate: '2026-12-28', nextDueMileage: null, currentMileage: null }, TODAY),
    { kind: 'ok', reason: null },
  ) // one day beyond the window
})

// ---- Mileage-only ----

test('mileage-only: "Due now by mileage" when current_mileage >= next_due_mileage', () => {
  assert.deepEqual(
    computeDueStatus({ nextDueDate: null, nextDueMileage: 100000, currentMileage: 100000 }, TODAY),
    { kind: 'overdue', reason: 'Due now by mileage' },
  )
  assert.deepEqual(
    computeDueStatus({ nextDueDate: null, nextDueMileage: 100000, currentMileage: 101000 }, TODAY),
    { kind: 'overdue', reason: 'Due now by mileage' },
  )
})

test('mileage-only: due soon within DUE_SOON_KM, OK beyond it', () => {
  assert.deepEqual(
    computeDueStatus({ nextDueDate: null, nextDueMileage: 100300, currentMileage: 100000 }, TODAY),
    { kind: 'due-soon', reason: 'Due in 300 km' },
  )
  assert.equal(
    computeDueStatus({ nextDueDate: null, nextDueMileage: 100500, currentMileage: 100000 }, TODAY).kind,
    'due-soon',
  ) // exactly DUE_SOON_KM away
  assert.deepEqual(
    computeDueStatus({ nextDueDate: null, nextDueMileage: 100501, currentMileage: 100000 }, TODAY),
    { kind: 'ok', reason: null },
  ) // one km beyond the window
})

// ---- Both date and mileage: whichever comes first ----

test('both given: overdue by date wins over a mileage that is merely due-soon, with the day-count reason', () => {
  // Date already overdue; mileage still has 300km left (due soon on its own, not overdue).
  assert.deepEqual(
    computeDueStatus({ nextDueDate: '2026-12-01', nextDueMileage: 100300, currentMileage: 100000 }, TODAY),
    { kind: 'overdue', reason: 'Overdue by 12 days' },
  )
})

test('both given: overdue by mileage wins even when the date is not due for months (the Bola case)', () => {
  // Due date ~60 days away (not due soon, not overdue by date), but current_mileage already
  // equals next_due_mileage: due now by mileage. This is exactly the seeded Bola/DEM103BB shape.
  assert.deepEqual(
    computeDueStatus({ nextDueDate: '2027-02-11', nextDueMileage: 149500, currentMileage: 149500 }, TODAY),
    { kind: 'overdue', reason: 'Due now by mileage' },
  )
})

test('both given, both due-soon: the one closer (as a fraction of its own window) is named in the reason', () => {
  // 1 of 14 days left (7.1% of its window) vs 400 of 500 km left (80% of its window): date is
  // closer, so the date reason is shown.
  const dateCloser = computeDueStatus({ nextDueDate: '2026-12-14', nextDueMileage: 100400, currentMileage: 100000 }, TODAY)
  assert.equal(dateCloser.kind, 'due-soon')
  assert.equal(dateCloser.reason, 'Due in 1 day')

  // 13 of 14 days left (92.9%) vs 50 of 500 km left (10%): mileage is closer.
  const mileageCloser = computeDueStatus({ nextDueDate: '2026-12-26', nextDueMileage: 100050, currentMileage: 100000 }, TODAY)
  assert.equal(mileageCloser.kind, 'due-soon')
  assert.equal(mileageCloser.reason, 'Due in 50 km')
})

test('both given, neither close: OK', () => {
  assert.deepEqual(
    computeDueStatus({ nextDueDate: '2027-06-01', nextDueMileage: 120000, currentMileage: 100000 }, TODAY),
    { kind: 'ok', reason: null },
  )
})

test('neither date nor mileage known: OK, with no reason to give', () => {
  assert.deepEqual(computeDueStatus({ nextDueDate: null, nextDueMileage: null, currentMileage: null }, TODAY), { kind: 'ok', reason: null })
  // Only one of the two known, and it does not trigger anything.
  assert.deepEqual(computeDueStatus({ nextDueDate: '2027-06-01', nextDueMileage: null, currentMileage: 100000 }, TODAY), { kind: 'ok', reason: null })
  assert.deepEqual(computeDueStatus({ nextDueDate: null, nextDueMileage: 120000, currentMileage: null }, TODAY), { kind: 'ok', reason: null })
})

// ---- Property: the three kinds are mutually exclusive and exhaustive ----

const NUM_RUNS = Number(process.env.PBT_NUM_RUNS ?? 100)

test('Property: computeDueStatus always returns exactly one of overdue/due-soon/ok, consistent with the date-only and mileage-only rules taken independently', () => {
  fc.assert(
    fc.property(
      fc.option(fc.integer({ min: -400, max: 400 }), { nil: null }), // days offset from today
      fc.option(fc.integer({ min: 0, max: 300000 }), { nil: null }), // next_due_mileage
      fc.option(fc.integer({ min: 0, max: 300000 }), { nil: null }), // current_mileage
      (daysOffset, nextDueMileage, currentMileage) => {
        const nextDueDate =
          daysOffset === null ? null : new Date(TODAY.getTime() + daysOffset * 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
        const r = computeDueStatus({ nextDueDate, nextDueMileage, currentMileage }, TODAY)
        assert.ok(['overdue', 'due-soon', 'ok'].includes(r.kind))

        const dateOverdue = daysOffset !== null && daysOffset < 0
        const mileageOverdue = nextDueMileage !== null && currentMileage !== null && currentMileage >= nextDueMileage
        if (dateOverdue || mileageOverdue) {
          assert.equal(r.kind, 'overdue')
          return
        }
        const dateDueSoon = daysOffset !== null && daysOffset <= DUE_SOON_DAYS
        const mileageDueSoon = nextDueMileage !== null && currentMileage !== null && nextDueMileage - currentMileage <= DUE_SOON_KM
        if (dateDueSoon || mileageDueSoon) {
          assert.equal(r.kind, 'due-soon')
          return
        }
        assert.equal(r.kind, 'ok')
      },
    ),
    { numRuns: NUM_RUNS },
  )
})

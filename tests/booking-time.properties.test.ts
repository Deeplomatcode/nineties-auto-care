// Spec 4a task 7.1: Property 11 and the booking messages, for src/lib/bookingTime.ts.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fc from 'fast-check'
import { BOOKING_IN_PAST, BOOKING_NO_DAY, BOOKING_NO_TIME, toLagosTimestamp, validateBooking } from '../src/lib/bookingTime.ts'

const NUM_RUNS = Number(process.env.PBT_NUM_RUNS ?? 100)
const pad = (n: number) => String(n).padStart(2, '0')
const wallClock = fc.record({
  d: fc.date({ min: new Date('2024-01-01'), max: new Date('2030-12-31'), noInvalidDate: true }),
  h: fc.integer({ min: 0, max: 23 }),
  m: fc.integer({ min: 0, max: 59 }),
}).map(({ d, h, m }) => ({ date: d.toISOString().slice(0, 10), time: `${pad(h)}:${pad(m)}` }))

test('Property 11: toLagosTimestamp is the same instant as that wall-clock time in Africa/Lagos (UTC+1)', () => {
  fc.assert(
    fc.property(wallClock, ({ date, time }) => {
      const [y, mo, da] = date.split('-').map(Number)
      const [h, mi] = time.split(':').map(Number)
      return Date.parse(toLagosTimestamp(date, time)) === Date.UTC(y, mo - 1, da, h - 1, mi)
    }),
    { numRuns: NUM_RUNS },
  )
})

test('Property 11: validateBooking rejects every moment before now and accepts every moment from now on', () => {
  fc.assert(
    fc.property(wallClock, fc.date({ min: new Date('2024-01-01'), max: new Date('2030-12-31'), noInvalidDate: true }), ({ date, time }, now) => {
      const when = Date.parse(toLagosTimestamp(date, time))
      const msg = validateBooking(date, time, now)
      return when < now.getTime() ? msg === BOOKING_IN_PAST : msg === null
    }),
    { numRuns: NUM_RUNS },
  )
})

test('booking messages', () => {
  const now = new Date('2026-12-15T09:00:00Z') // 10:00 in Lagos
  assert.equal(validateBooking('', '10:00', now), 'Choose a day for the booking.')
  assert.equal(BOOKING_NO_DAY, 'Choose a day for the booking.')
  assert.equal(validateBooking('2026-12-16', '', now), BOOKING_NO_TIME)
  assert.equal(validateBooking('2026-12-15', '09:59', now), 'Choose a time from now onwards.')
  assert.equal(validateBooking('2026-12-15', '10:00', now), null, 'exactly now is allowed')
  assert.equal(validateBooking('2026-12-18', '10:00', now), null)
  assert.equal(toLagosTimestamp('2026-12-18', '10:00'), '2026-12-18T10:00:00+01:00')
  assert.throws(() => toLagosTimestamp('18/12/2026', '10:00'))
})

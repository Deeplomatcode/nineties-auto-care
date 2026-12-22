// Spec reply-capture-ai task 5.1: Property 7 (Daily cap).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fc from 'fast-check'
import { DEMO_WORKSHOP_ID, capFor, lagosDay, createCapModel } from '../src/lib/aiCap.ts'

const NUM_RUNS = Number(process.env.PBT_NUM_RUNS ?? 100)

const DAY_MS = 24 * 60 * 60 * 1000
// 2030-01-01T00:00:00 Lagos = 2029-12-31T23:00:00Z
const ANCHOR = Date.UTC(2029, 11, 31, 23, 0, 0, 0)

const workshops = ['w-a', 'w-b', 'w-c', DEMO_WORKSHOP_ID]
const workshop = fc.constantFrom(...workshops)
const cap = fc.integer({ min: 1, max: 400 })
// An instant within a given Lagos day offset (0..9), anywhere in the day.
const dayOffset = fc.integer({ min: 0, max: 9 })
const msInDay = fc.integer({ min: 0, max: DAY_MS - 1 })
const attemptArb = fc.record({ w: workshop, d: dayOffset, ms: msInDay })
const at = (d: number, ms: number) => new Date(ANCHOR + d * DAY_MS + ms)

test('Feature: reply-capture-ai, Property 7: allowed calls per workshop per Lagos day = min(cap, attempts)', () => {
  // **Validates: Requirements 10.1, 10.2, 10.4, 10.7, 10.12, 10.13, 13.8, 13.9**
  fc.assert(
    fc.property(cap, fc.array(attemptArb, { maxLength: 600 }), (c, attempts) => {
      const model = createCapModel(c)
      const allowed = new Map<string, number>()
      const made = new Map<string, number>()
      for (const a of attempts) {
        const key = `${a.w}|${lagosDay(at(a.d, a.ms))}`
        made.set(key, (made.get(key) ?? 0) + 1)
        if (model.attempt(a.w, at(a.d, a.ms))) allowed.set(key, (allowed.get(key) ?? 0) + 1)
      }
      for (const [key, n] of made) {
        const got = allowed.get(key) ?? 0
        assert.equal(got, Math.min(c, n))
        assert.ok(got <= c)
      }
    }),
    { numRuns: NUM_RUNS },
  )
})

test('Feature: reply-capture-ai, Property 7: one workshop never changes another workshop count', () => {
  // **Validates: Requirements 10.1, 10.2, 10.4, 10.7, 10.12, 10.13, 13.8, 13.9**
  fc.assert(
    fc.property(cap, fc.array(attemptArb, { maxLength: 300 }), workshop, (c, attempts, target) => {
      const together = createCapModel(c)
      const alone = createCapModel(c)
      const resultsTogether: boolean[] = []
      const resultsAlone: boolean[] = []
      for (const a of attempts) {
        const r = together.attempt(a.w, at(a.d, a.ms))
        if (a.w === target) {
          resultsTogether.push(r)
          resultsAlone.push(alone.attempt(a.w, at(a.d, a.ms)))
        }
      }
      assert.deepEqual(resultsTogether, resultsAlone)
    }),
    { numRuns: NUM_RUNS },
  )
})

test('Feature: reply-capture-ai, Property 7: caps are 40 for the demo workshop and 300 for any other', () => {
  // **Validates: Requirements 10.1, 10.2, 13.8, 13.9**
  assert.equal(capFor(DEMO_WORKSHOP_ID), 40)
  fc.assert(
    fc.property(fc.uuid().filter((id) => id !== DEMO_WORKSHOP_ID), (id) => capFor(id) === 300),
    { numRuns: NUM_RUNS },
  )
  // Using the real caps: exactly 40 / 300 allowed, then refused.
  for (const [id, c] of [[DEMO_WORKSHOP_ID, 40], ['some-other-workshop', 300]] as const) {
    const model = createCapModel(capFor(id))
    let allowed = 0
    for (let i = 0; i < c + 20; i++) if (model.attempt(id, at(0, 1000))) allowed++
    assert.equal(allowed, c)
  }
})

test('Feature: reply-capture-ai, Property 7: the count starts again at Lagos midnight', () => {
  // **Validates: Requirements 10.4, 10.7, 10.12, 10.13**
  const lastMsBefore = new Date('2030-01-01T22:59:59.999Z') // 23:59:59.999 Lagos
  const midnight = new Date('2030-01-01T23:00:00.000Z') // 00:00:00 Lagos next day
  assert.equal(lagosDay(lastMsBefore), '2030-01-01')
  assert.equal(lagosDay(midnight), '2030-01-02')
  fc.assert(
    fc.property(cap, workshop, (c, w) => {
      const model = createCapModel(c)
      for (let i = 0; i < c; i++) assert.equal(model.attempt(w, lastMsBefore), true)
      assert.equal(model.attempt(w, lastMsBefore), false)
      assert.equal(model.attempt(w, midnight), true) // first attempt after midnight
      for (let i = 1; i < c; i++) assert.equal(model.attempt(w, midnight), true)
      assert.equal(model.attempt(w, midnight), false)
    }),
    { numRuns: NUM_RUNS },
  )
})

test('Feature: reply-capture-ai, Property 7: lagosDay matches Intl Africa/Lagos formatting', () => {
  // **Validates: Requirements 10.4, 10.12**
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Lagos',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  })
  fc.assert(
    fc.property(
      fc.date({ min: new Date('2020-01-01T00:00:00Z'), max: new Date('2040-01-01T00:00:00Z'), noInvalidDate: true }),
      (d) => lagosDay(d) === fmt.format(d),
    ),
    { numRuns: NUM_RUNS },
  )
})

// Spec 3 tasks 5.1, 5.2 and 5.3: Property 4, configured lead-time validation, and the no-back-fill example.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fc from 'fast-check'
import { LEAD_TIMES, nextLeadTimeToFire, parseLeadDaysSetting, validateConfiguredLeadTimes } from '../src/lib/leadTime.ts'
const NUM_RUNS = Number(process.env.PBT_NUM_RUNS ?? 100)
test('Property 4: smallest unreached lead time, no back-filling', () => {
  fc.assert(
    fc.property(
      fc.integer({ min: -100, max: 100 }),
      fc.subarray([30, 14, 7, 0]),
      (e, existing) => {
        const got = nextLeadTimeToFire(e, existing)
        const expected = [0, 7, 14, 30].find((l) => e <= l && !existing.some((x) => x <= l)) ?? null
        // The reference picks the smallest L with e <= L that no existing row pre-empts; any larger
        // candidate is pre-empted too whenever the smallest one is, so the two rules agree.
        return got === expected && (got === null || (e <= got && !existing.some((x) => x <= got)))
      },
    ),
    { numRuns: NUM_RUNS },
  )
})
test('never returns an L larger than the smallest qualifying one', () => {
  fc.assert(
    fc.property(fc.integer({ min: -100, max: 100 }), fc.subarray([30, 14, 7, 0]), (e, existing) => {
      const got = nextLeadTimeToFire(e, existing)
      if (got === null) return true
      return [0, 7, 14, 30].filter((l) => e <= l).every((l) => l >= got)
    }),
    { numRuns: NUM_RUNS },
  )
})
test('boundaries: exactly on a lead time fires it; one day above fires the next larger', () => {
  assert.equal(nextLeadTimeToFire(30, []), 30)
  assert.equal(nextLeadTimeToFire(31, []), null)
  assert.equal(nextLeadTimeToFire(15, []), 30)
  assert.equal(nextLeadTimeToFire(14, []), 14)
  assert.equal(nextLeadTimeToFire(0, []), 0)
  assert.equal(nextLeadTimeToFire(-5, []), 0)
})
test('an existing reminder at or below the chosen lead time blocks a new one', () => {
  assert.equal(nextLeadTimeToFire(10, [7]), null)
  assert.equal(nextLeadTimeToFire(10, [14]), null) // smallest qualifying L is 14, which already exists
  assert.equal(nextLeadTimeToFire(6, [14]), 7)
  assert.equal(nextLeadTimeToFire(0, [30, 14, 7]), 0)
  assert.equal(nextLeadTimeToFire(0, [0]), null)
})
test('validateConfiguredLeadTimes accepts the full set and any valid subset', () => {
  assert.deepEqual(validateConfiguredLeadTimes([30, 14, 7, 0]), [30, 14, 7, 0])
  assert.deepEqual(validateConfiguredLeadTimes([14, 0]), [14, 0])
  assert.deepEqual(validateConfiguredLeadTimes([]), [])
  assert.deepEqual([...LEAD_TIMES], [30, 14, 7, 0])
})
test('validateConfiguredLeadTimes rejects a bad value and names it', () => {
  assert.throws(() => validateConfiguredLeadTimes([30, 14, 7, 0, 3]), /3/)
  assert.throws(() => validateConfiguredLeadTimes([3]), /Invalid reminder lead time: 3\./)
  assert.throws(() => validateConfiguredLeadTimes([-1, 45, 14]), /-1, 45/)
})
test('no back-fill: a cycle already past 30 and 14 days with no reminders, now at 7 days, only fires the 7-day reminder', () => {
  // 30- and 14-day reminders were never created (the job missed those runs); nothing exists yet.
  assert.equal(nextLeadTimeToFire(7, []), 7)
  // Having created the 7-day reminder, the same cycle creates nothing further that run or the next.
  assert.equal(nextLeadTimeToFire(6, [7]), null)
  assert.equal(nextLeadTimeToFire(7, [7]), null)
})

test('parseLeadDaysSetting: unset or blank uses the default with no error', () => {
  for (const raw of [undefined, null, '', '   ']) assert.deepEqual(parseLeadDaysSetting(raw), { leadTimes: [30, 14, 7, 0] })
})
test('parseLeadDaysSetting: a valid list is used, sorted largest first, duplicates removed, spaces allowed', () => {
  assert.deepEqual(parseLeadDaysSetting('30,14,7,0'), { leadTimes: [30, 14, 7, 0] })
  assert.deepEqual(parseLeadDaysSetting(' 0, 14 ,14'), { leadTimes: [14, 0] })
})
test('parseLeadDaysSetting: any invalid value falls back to the default and says why', () => {
  for (const [raw, why] of [['30,14,7,3', /3/], ['abc', /whole numbers/], ['30,,7', /whole numbers/], ['7.5', /whole numbers/], ['45', /45/]] as const) {
    const got = parseLeadDaysSetting(raw)
    assert.deepEqual(got.leadTimes, [30, 14, 7, 0], raw)
    assert.match(got.error ?? '', why)
    assert.match(got.error ?? '', /Using 30,14,7,0|using 30,14,7,0/)
  }
})
test('nextLeadTimeToFire with a configured subset only ever returns a configured lead time', () => {
  fc.assert(
    fc.property(fc.integer({ min: -100, max: 100 }), fc.subarray([30, 14, 7, 0], { minLength: 1 }), fc.subarray([30, 14, 7, 0]), (e, configured, existing) => {
      const got = nextLeadTimeToFire(e, existing, configured)
      const expected = [...configured].sort((a, b) => a - b).find((l) => e <= l) ?? null
      const blocked = expected !== null && existing.some((x) => x <= expected)
      return got === (blocked ? null : expected)
    }),
    { numRuns: NUM_RUNS },
  )
  assert.equal(nextLeadTimeToFire(10, [], [14, 0]), 14)
  assert.equal(nextLeadTimeToFire(5, [], [14, 0]), 14, 'with no 7 configured, 14 is the smallest that qualifies')
  assert.equal(nextLeadTimeToFire(20, [], [14, 0]), null)
})

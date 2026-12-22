// Feature: reply-capture-ai, Property 4: Masking removes phone-like text and nothing else.
// Validates: Requirements 5.6, 5.7, 5.15, 5.16, 13.13, 13.23, 13.24
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fc from 'fast-check'
import { PLACEHOLDER, maskPhoneLike } from '../src/lib/maskPhoneLike.ts'

const NUM_RUNS = Math.max(100, Number(process.env.PBT_NUM_RUNS ?? 100))

const digits = (min: number, max: number) =>
  fc.array(fc.integer({ min: 0, max: 9 }), { minLength: min, maxLength: max }).map((a) => a.join(''))

// Words with no digits, so they can never join a number.
const word = fc.stringMatching(/^[a-z]{1,8}$/)
// Separators that never join two digit groups (a letter or comma always sits between numbers).
const gap = fc.constantFrom(' km, ', ', ', ' and ', 'k ', ' okay ', ' at ')

// A number that is not phone-like: 1 to 9 digits, no leading 0.
const plainNumber = fc
  .tuple(fc.integer({ min: 1, max: 9 }), digits(0, 8))
  .map(([first, rest]) => `${first}${rest}`)

// Mileage-style numbers written in ways drivers use.
const mileage = fc.oneof(
  plainNumber,
  fc.integer({ min: 1, max: 999 }).map((n) => `${n}k`),
  fc.integer({ min: 1, max: 999 }).map((n) => `${n},000 km`),
  fc.integer({ min: 1, max: 999 }).map((n) => `${n} 000 km`),
)

// A phone-like run: 10+ digits, or a leading 0 / + with 7+ digits.
const phoneLike = fc.oneof(
  digits(10, 14),
  digits(6, 12).map((d) => `0${d}`),
  digits(7, 12).map((d) => `+${d}`),
  digits(10, 11).map((d) => `+234 ${d}`.replace('+234 ', '+234')),
  fc.tuple(digits(3, 4), digits(3, 4), digits(3, 4)).map(([a, b, c]) => `0${a}-${b}-${c}`),
)

test('text with no phone-like runs is returned unchanged', () => {
  fc.assert(
    fc.property(
      fc.array(fc.oneof(word, mileage), { minLength: 1, maxLength: 5 }),
      fc.array(gap, { minLength: 5, maxLength: 5 }),
      (parts, gaps) => {
        const text = parts.map((p, i) => (i < parts.length - 1 ? p + gaps[i] : p)).join('')
        assert.equal(maskPhoneLike(text), text)
      },
    ),
    { numRuns: NUM_RUNS },
  )
})

test('a phone-like run is replaced by the placeholder and the surrounding text is kept', () => {
  fc.assert(
    fc.property(
      fc.oneof(word, mileage),
      gap,
      phoneLike,
      gap,
      fc.oneof(word, mileage),
      (before, g1, phone, g2, after) => {
        const out = maskPhoneLike(`${before}${g1}${phone}${g2}${after}`)
        assert.equal(out, `${before}${g1}${PLACEHOLDER}${g2}${after}`)
      },
    ),
    { numRuns: NUM_RUNS },
  )
})

test('masking twice gives the same result as masking once, and no phone-like run survives', () => {
  fc.assert(
    fc.property(fc.array(fc.oneof(word, mileage, phoneLike), { minLength: 1, maxLength: 5 }), gap, (parts, g) => {
      const once = maskPhoneLike(parts.join(g))
      assert.equal(maskPhoneLike(once), once)
      assert.ok(!/\d{10}/.test(once))
    }),
    { numRuns: NUM_RUNS },
  )
})

test('mileage examples stay unchanged', () => {
  for (const s of ['148000', '148,000 km', '148 000 km', '148k']) {
    assert.equal(maskPhoneLike(s), s)
  }
})

test('only the phone number is masked when mileage and a number appear together', () => {
  assert.equal(maskPhoneLike('148000 08012345678'), `148000 ${PLACEHOLDER}`)
})
test('a run starting with 0 or + is joined by a single space whatever the next group length', () => {
  assert.equal(maskPhoneLike('07037 123456'), PLACEHOLDER)
  assert.equal(maskPhoneLike('call 07037 123456 now'), `call ${PLACEHOLDER} now`)
  assert.equal(maskPhoneLike('+23470 123456'), PLACEHOLDER)
  assert.equal(maskPhoneLike('148000 08012345678'), `148000 ${PLACEHOLDER}`)
})

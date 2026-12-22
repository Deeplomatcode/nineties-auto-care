// Feature: reply-capture-ai, Property 12: Void reason rule
// Validates: Requirements 12.3
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fc from 'fast-check'
import { validateVoidReason } from '../src/lib/readings.ts'

const NUM_RUNS = Number(process.env.PBT_NUM_RUNS ?? 100)

const padArb = fc.array(fc.constantFrom(' ', '\t', '\n', '\u00a0'), { maxLength: 6 }).map((a) => a.join(''))
const coreArb = (min: number, max: number) =>
  fc
    .string({ unit: 'grapheme-ascii', minLength: min, maxLength: max })
    .filter((s) => s.trim().length === s.length)
    .map((s) => s)

const anyTextArb = fc.oneof(
  fc.string({ maxLength: 250 }),
  fc.string({ unit: 'grapheme', maxLength: 250 }),
  padArb,
  fc.tuple(padArb, fc.string({ maxLength: 210 }), padArb).map(([a, b, c]) => a + b + c),
)

test('Feature: reply-capture-ai, Property 12: accepted exactly when trimmed length is 3 to 200', () => {
  fc.assert(
    fc.property(anyTextArb, (text) => {
      const len = text.trim().length
      const result = validateVoidReason(text)
      assert.equal(result.ok, len >= 3 && len <= 200)
      if (result.ok) assert.equal(result.reason, text.trim())
      else assert.ok(result.message.length > 0)
    }),
    { numRuns: NUM_RUNS },
  )
})

test('Feature: reply-capture-ai, Property 12: padded core of 3 to 200 is accepted', () => {
  fc.assert(
    fc.property(padArb, coreArb(3, 200), padArb, (a, core, b) => {
      const result = validateVoidReason(a + core + b)
      assert.equal(result.ok, true)
    }),
    { numRuns: NUM_RUNS },
  )
})

test('Feature: reply-capture-ai, Property 12: too short or too long is refused', () => {
  fc.assert(
    fc.property(padArb, coreArb(0, 2), padArb, (a, core, b) => {
      assert.equal(validateVoidReason(a + core + b).ok, false)
    }),
    { numRuns: NUM_RUNS },
  )
  fc.assert(
    fc.property(padArb, coreArb(201, 260), padArb, (a, core, b) => {
      assert.equal(validateVoidReason(a + core + b).ok, false)
    }),
    { numRuns: NUM_RUNS },
  )
})

test('Feature: reply-capture-ai, Property 12: boundaries', () => {
  assert.equal(validateVoidReason('').ok, false)
  assert.equal(validateVoidReason('   \n\t ').ok, false)
  assert.equal(validateVoidReason(' ab ').ok, false)
  assert.equal(validateVoidReason(' abc ').ok, true)
  assert.equal(validateVoidReason('x'.repeat(200)).ok, true)
  assert.equal(validateVoidReason('x'.repeat(201)).ok, false)
})

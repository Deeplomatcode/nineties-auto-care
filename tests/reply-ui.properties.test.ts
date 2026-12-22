// Spec reply-capture-ai task 5.2: Property 8 (suggestion rule).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fc from 'fast-check'
import { CATEGORIES, CONFIDENCE_THRESHOLD, categoryLabel, suggestedCategory } from '../src/lib/replyUi.ts'
const NUM_RUNS = Math.max(100, Number(process.env.PBT_NUM_RUNS ?? 100))
const category = fc.constantFrom(...CATEGORIES)
const confidence = fc.double({ min: 0, max: 1, noNaN: true })
test('Feature: reply-capture-ai, Property 8: suggests the category exactly when confidence is at least 0.6', () => {
  // **Validates: Requirements 7.3, 7.4, 13.20**
  fc.assert(
    fc.property(category, confidence, (c, conf) => {
      const result = suggestedCategory({ category: c, confidence: conf })
      assert.equal(result, conf >= 0.6 ? c : null)
    }),
    { numRuns: NUM_RUNS },
  )
})
test('Feature: reply-capture-ai, Property 8: boundary confidences for every category', () => {
  // **Validates: Requirements 7.3, 7.4, 13.20**
  assert.equal(CONFIDENCE_THRESHOLD, 0.6)
  for (const c of CATEGORIES) {
    assert.equal(suggestedCategory({ category: c, confidence: 0.6 }), c)
    assert.equal(suggestedCategory({ category: c, confidence: 1 }), c)
    assert.equal(suggestedCategory({ category: c, confidence: 0.5999 }), null)
    assert.equal(suggestedCategory({ category: c, confidence: 0 }), null)
  }
})
test('Feature: reply-capture-ai, Property 8: the five category labels', () => {
  // **Validates: Requirements 7.3, 13.20**
  assert.deepEqual(
    CATEGORIES.map((c) => categoryLabel(c)),
    ['Wants to book', 'Wants another day', 'Not happy, needs a call', 'Wants us to stop messages', 'Something else'],
  )
})

// Feature: reply-capture-ai, Property 1: Reply input validation.
// Validates: Requirements 1.3, 1.4, 1.6, 2.6, 2.7, 6.6
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fc from 'fast-check'
import { REPLY_LENGTH_CAP, charsLeft, validateReplyInput } from '../src/lib/replyInput.ts'
const NUM_RUNS = Math.max(100, Number(process.env.PBT_NUM_RUNS ?? 100))

const spaces = fc.stringMatching(/^[ \t\r\n]{0,50}$/)
const anyText = fc.string({ maxLength: 1500, unit: 'binary' })

test('Feature: reply-capture-ai, Property 1: accepts exactly when non-blank and within the cap, text unchanged', () => {
  fc.assert(
    fc.property(anyText, (text) => {
      const r = validateReplyInput(text)
      const blank = text.trim().length === 0
      const tooLong = text.length > REPLY_LENGTH_CAP
      if (blank) return !r.ok && r.reason === 'empty'
      if (tooLong) return !r.ok && r.reason === 'too_long'
      return r.ok && r.text === text
    }),
    { numRuns: NUM_RUNS },
  )
})

test('Feature: reply-capture-ai, Property 1: whitespace-only text is empty', () => {
  fc.assert(
    fc.property(spaces, (text) => {
      const r = validateReplyInput(text)
      return !r.ok && r.reason === 'empty'
    }),
    { numRuns: NUM_RUNS },
  )
})

test('Feature: reply-capture-ai, Property 1: accepted text keeps its leading and trailing spaces', () => {
  fc.assert(
    fc.property(spaces, fc.string({ minLength: 1, maxLength: 100 }).filter((s) => s.trim().length > 0), spaces, (a, b, c) => {
      const text = a + b + c
      const r = validateReplyInput(text)
      return r.ok && r.text === text
    }),
    { numRuns: NUM_RUNS },
  )
})

test('Feature: reply-capture-ai, Property 1: cap boundary and charsLeft', () => {
  assert.equal(REPLY_LENGTH_CAP, 1000)
  assert.deepEqual(validateReplyInput('a'.repeat(1000)), { ok: true, text: 'a'.repeat(1000) })
  assert.deepEqual(validateReplyInput('a'.repeat(1001)), { ok: false, reason: 'too_long' })
  assert.deepEqual(validateReplyInput(''), { ok: false, reason: 'empty' })
  fc.assert(
    fc.property(anyText, (text) => charsLeft(text) === REPLY_LENGTH_CAP - text.length),
    { numRuns: NUM_RUNS },
  )
})

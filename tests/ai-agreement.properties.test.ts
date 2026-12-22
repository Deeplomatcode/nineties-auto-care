// Spec reply-capture-ai task 5.3: Property 9 (AI agreement figure).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fc from 'fast-check'
import { aiAgreement, aiAgreementText, type AgreementReply } from '../src/lib/aiAgreement.ts'
const NUM_RUNS = Math.max(100, Number(process.env.PBT_NUM_RUNS ?? 100))
const category = fc.constantFrom('book', 'later', 'question', 'stop')
const maybeCategory = fc.option(category, { nil: null })
const reply: fc.Arbitrary<AgreementReply> = fc.record({ ai_category: maybeCategory, final_category: maybeCategory })
const replies = fc.array(reply, { maxLength: 60 })
// Replies that count: both categories present.
const countable = (r: AgreementReply) => r.ai_category !== null && r.final_category !== null
const ARROWS = /[\u2190-\u21FF\u2900-\u297F\u2B00-\u2BFF\u25B2\u25BC\u25B6\u25C0↑↓→←]/

test('Feature: reply-capture-ai, Property 9: counts only replies with both categories, matching a reference calculation', () => {
  // **Validates: Requirements 9.6, 9.7, 9.8, 9.11, 13.14**
  fc.assert(
    fc.property(replies, (list) => {
      const counted = list.filter(countable)
      const agreed = counted.filter((r) => r.ai_category === r.final_category).length
      const result = aiAgreement(list)
      if (counted.length < 3) {
        assert.deepEqual(result, { kind: 'not_enough' })
      } else {
        assert.deepEqual(result, {
          kind: 'rate',
          percent: Math.round((agreed / counted.length) * 100),
          agreed,
          compared: counted.length,
        })
      }
    }),
    { numRuns: NUM_RUNS },
  )
})

test('Feature: reply-capture-ai, Property 9: excluded replies never change the result', () => {
  // **Validates: Requirements 9.7**
  fc.assert(
    fc.property(replies, (list) => {
      const onlyCounted = list.filter(countable)
      assert.deepEqual(aiAgreement(list), aiAgreement(onlyCounted))
    }),
    { numRuns: NUM_RUNS },
  )
})

test('Feature: reply-capture-ai, Property 9: percent is a whole number from 0 to 100 and agreed <= compared', () => {
  // **Validates: Requirements 9.11**
  fc.assert(
    fc.property(replies, (list) => {
      const result = aiAgreement(list)
      if (result.kind === 'rate') {
        assert.ok(Number.isInteger(result.percent))
        assert.ok(result.percent >= 0 && result.percent <= 100)
        assert.ok(result.agreed >= 0 && result.agreed <= result.compared)
        assert.ok(result.compared >= 3)
      }
    }),
    { numRuns: NUM_RUNS },
  )
})

test('Feature: reply-capture-ai, Property 9: threshold of 3 compared replies', () => {
  // **Validates: Requirements 9.8**
  fc.assert(
    fc.property(fc.array(fc.boolean(), { maxLength: 8 }), fc.array(reply, { maxLength: 10 }), (flags, noise) => {
      const comparable: AgreementReply[] = flags.map((same) => ({
        ai_category: 'book',
        final_category: same ? 'book' : 'later',
      }))
      const incomplete = noise.map((r) => (countable(r) ? { ai_category: null, final_category: r.final_category } : r))
      const result = aiAgreement([...comparable, ...incomplete])
      assert.equal(result.kind === 'not_enough', comparable.length < 3)
    }),
    { numRuns: NUM_RUNS },
  )
})

test('Feature: reply-capture-ai, Property 9: text format and no arrow characters', () => {
  // **Validates: Requirements 9.6, 9.8**
  fc.assert(
    fc.property(replies, (list) => {
      const result = aiAgreement(list)
      const text = aiAgreementText(result)
      if (result.kind === 'not_enough') {
        assert.equal(text, 'Not enough replies yet')
      } else {
        assert.equal(text, `${result.percent}% \u2014 ${result.agreed} of ${result.compared} replies`)
        assert.match(text, /^\d{1,3}% \u2014 \d+ of \d+ replies$/)
      }
      assert.ok(!ARROWS.test(text))
    }),
    { numRuns: NUM_RUNS },
  )
})

test('Feature: reply-capture-ai, Property 9: example 9 of 11 gives 82%', () => {
  // **Validates: Requirements 9.6, 9.11**
  const list: AgreementReply[] = Array.from({ length: 11 }, (_, i) => ({
    ai_category: 'book',
    final_category: i < 9 ? 'book' : 'later',
  }))
  assert.equal(aiAgreementText(aiAgreement(list)), '82% \u2014 9 of 11 replies')
})

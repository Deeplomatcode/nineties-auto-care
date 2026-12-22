// Spec reply-capture-ai task 3.1: Property 6 (Model profile check).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fc from 'fast-check'
import { isEuNovaProfile } from '../src/lib/modelProfile.ts'

const NUM_RUNS = Number(process.env.PBT_NUM_RUNS ?? 100)

const word = fc.stringMatching(/^[a-z0-9]{1,8}$/)
const name = fc.array(word, { minLength: 1, maxLength: 3 }).map((p) => p.join('-'))
const num = fc.nat({ max: 99 })
const shape = (prefix: string, n: string, v: number, r: number) => `${prefix}nova-${n}-v${v}:${r}`

test('Feature: reply-capture-ai, Property 6: accepts every eu.amazon.nova-<name>-v<n>:<n> id', () => {
  // **Validates: Requirements 5.2, 5.3, 13.10**
  fc.assert(
    fc.property(name, num, num, (n, v, r) => isEuNovaProfile(shape('eu.amazon.', n, v, r)) === true),
    { numRuns: NUM_RUNS },
  )
})

test('Feature: reply-capture-ai, Property 6: rejects global, other-Region, bare and non-Nova ids', () => {
  // **Validates: Requirements 5.2, 5.3, 13.10**
  const otherPrefix = fc.constantFrom('global.amazon.', 'us.amazon.', 'apac.amazon.', 'amazon.', 'eu.other.', 'eu.examplevendor.', 'EU.amazon.', 'eu.amazon.titan-')
  fc.assert(
    fc.property(otherPrefix, name, num, num, (p, n, v, r) => isEuNovaProfile(shape(p, n, v, r)) === false),
    { numRuns: NUM_RUNS },
  )
})

test('Feature: reply-capture-ai, Property 6: rejects strings that merely contain the prefix and malformed ids', () => {
  // **Validates: Requirements 5.2, 5.3, 13.10**
  const valid = (n: string, v: number, r: number) => shape('eu.amazon.', n, v, r)
  fc.assert(
    fc.property(
      fc.stringMatching(/^[a-z0-9 .:\/-]{1,6}$/),
      name,
      num,
      num,
      (junk, n, v, r) => {
        const id = valid(n, v, r)
        return (
          isEuNovaProfile(junk + id) === false &&
          isEuNovaProfile(id + junk.replace(/^/, '#')) === false &&
          isEuNovaProfile(` ${id}`) === false &&
          isEuNovaProfile(`${id}\n`) === false &&
          isEuNovaProfile(`eu.amazon.nova--v${v}:${r}`) === false &&
          isEuNovaProfile(`eu.amazon.nova-${n}-v:${r}`) === false &&
          isEuNovaProfile(`eu.amazon.nova-${n}-v${v}`) === false &&
          isEuNovaProfile(`eu.amazon.nova-${n}-v${v}:`) === false
        )
      },
    ),
    { numRuns: NUM_RUNS },
  )
})

test('Feature: reply-capture-ai, Property 6: arbitrary strings and non-strings are false unless they match the shape', () => {
  // **Validates: Requirements 5.2, 5.3, 13.10**
  const shaped = /^eu\.amazon\.nova-[a-z0-9]+(-[a-z0-9]+)*-v\d+:\d+$/
  fc.assert(
    fc.property(fc.string(), (s) => isEuNovaProfile(s) === shaped.test(s)),
    { numRuns: NUM_RUNS },
  )
  fc.assert(
    fc.property(fc.anything({ withNullPrototype: false }).filter((x) => typeof x !== 'string'), (x) => isEuNovaProfile(x) === false),
    { numRuns: NUM_RUNS },
  )
})

test('examples: global profile and a real EU profile', () => {
  assert.equal(isEuNovaProfile('global.amazon.nova-2-lite-v1:0'), false)
  assert.equal(isEuNovaProfile('eu.amazon.nova-lite-v1:0'), true)
  assert.equal(isEuNovaProfile('amazon.nova-lite-v1:0'), false)
})

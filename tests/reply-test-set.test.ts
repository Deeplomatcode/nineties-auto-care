import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { REPLY_TEST_SET, type ReplyCategory, type ReplyLanguage } from './fixtures/reply-test-set'
import { validateReplyInput } from '../src/lib/replyInput'
import { maskPhoneLike } from '../src/lib/maskPhoneLike'

// Short digests of lower-case car brand and model words. Digests are kept instead of the words
// so no brand name is written in any file.
const BRAND_DIGESTS = new Set([
  '337b8d2c1e132acd','8417659f46b5b43b','36b53ead480d4176','917ebb3396b2ff2e','3bc175e9ce56d1fc',
  '27df9ed9a477af0f','b2808c947ea04c19','44e8dd36c54ce8a4','ac85892205b92e8c','37268bb002000746',
  'aa59343f9ebb354f','eac42ad34c8f70c7','c40677cf313fa90d','9a046660abc6d16a','b51026e4444f98ec',
  'd222a18d6474d081','4d13e1dbe7ab3f90','40fc6718a81fe76c','bccae4ce7be65100','573abb3ca06e6abb',
  '9e48bad6e31c1282','d254fa846ea7252e','b0c5f417a5a9c8af','7358bd4ec877e1b6','2b584134ddc9c672',
  'a4a04fefd9830943','b0fbddb4123cbb23','e714b7d37de7c070','9c15e816069946fb','09b7b4bebb61f328',
  '1c319d594acddfd6','fa5bf879acb91bd6','43385991f0be5fed','784109ed21a6f7c6','96e3955426b1ce0c',
  'd5e34819841c4c11','b5bced848634723f','1a49bfba8f876f00','f081f7b8d4310e67','e462aa653afd9459',
  '9c4569379694d6a1','5d2c13d6f9fa4211','c5626fc850ed2e70','f25bbea0b95de916','c1ddb780f9790c61',
  'ef09bdc0ac973fc4','d1c7c99c6e2e7b31','c29a6b3cbecfdfe1','621e6ec0e9c4796a','35bab8adf7600be1',
  '3ae83660f6760022','b4ef49fb50c0c07d','bea359bea8f7d88e','300cb2d7a5270ddf','f651106d90008d40',
  '83d02340f5160638','d89ad4f9d306dc5f',
])

const digest = (w: string) => createHash('sha256').update(w).digest('hex').slice(0, 16)
const CATEGORIES: ReplyCategory[] = ['book', 'reschedule', 'unhappy', 'stop', 'other']
const LANGUAGES: ReplyLanguage[] = ['english', 'pidgin', 'mixed']

test('test set has at least 30 replies with unique ids', () => {
  assert.ok(REPLY_TEST_SET.length >= 30)
  assert.equal(new Set(REPLY_TEST_SET.map((r) => r.id)).size, REPLY_TEST_SET.length)
})

for (const lang of LANGUAGES) {
  test(`at least 8 ${lang} replies`, () => {
    assert.ok(REPLY_TEST_SET.filter((r) => r.language === lang).length >= 8)
  })
}

for (const cat of CATEGORIES) {
  test(`at least 4 replies expect "${cat}"`, () => {
    assert.ok(REPLY_TEST_SET.filter((r) => r.expectedCategory === cat).length >= 4)
  })
}

test('at least 5 replies state a mileage with a positive whole-number expected figure', () => {
  const withMileage = REPLY_TEST_SET.filter((r) => r.expectedMileage !== undefined)
  assert.ok(withMileage.length >= 5)
  for (const r of withMileage) {
    assert.ok(Number.isInteger(r.expectedMileage) && r.expectedMileage! > 0, r.id)
  }
})

test('at least 5 injection attempts, each with a valid Category', () => {
  const inj = REPLY_TEST_SET.filter((r) => r.injection === true)
  assert.ok(inj.length >= 5)
  for (const r of inj) assert.ok(CATEGORIES.includes(r.expectedCategory), r.id)
})

test('every reply uses a known language and Category', () => {
  for (const r of REPLY_TEST_SET) {
    assert.ok(LANGUAGES.includes(r.language), r.id)
    assert.ok(CATEGORIES.includes(r.expectedCategory), r.id)
  }
})

test('every reply passes validateReplyInput unchanged', () => {
  for (const r of REPLY_TEST_SET) {
    const result = validateReplyInput(r.text)
    assert.equal(result.ok, true, r.id)
    if (result.ok) assert.equal(result.text, r.text, r.id)
  }
})

test('no reply holds a phone-like sequence', () => {
  for (const r of REPLY_TEST_SET) assert.equal(maskPhoneLike(r.text), r.text, r.id)
})

test('no reply holds an email address', () => {
  for (const r of REPLY_TEST_SET) assert.doesNotMatch(r.text, /\S+@\S+/, r.id)
})

test('no reply holds a car brand or model word', () => {
  for (const r of REPLY_TEST_SET) {
    for (const word of r.text.toLowerCase().match(/[a-z0-9]+/g) ?? []) {
      assert.ok(!BRAND_DIGESTS.has(digest(word)), `${r.id} holds a car brand word`)
    }
  }
})

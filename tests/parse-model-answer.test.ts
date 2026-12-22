// Tolerant extraction in parseModelAnswer: fences and surrounding text are accepted, everything else still fails.
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { parseModelAnswer } from '../src/lib/replyGuard.ts'

const REPLY = 'Please book me for Saturday. Car is at 48,000 km.'
const obj = { category: 'book', confidence: 0.9, key_words: ['book'], mileage_km: null }
const JSON_OK = JSON.stringify(obj)
const ok = (raw: string) => assert.equal(parseModelAnswer(raw, REPLY).ok, true, raw)
const bad = (raw: string, reason?: string) => {
  const out = parseModelAnswer(raw, REPLY)
  assert.equal(out.ok, false, raw)
  if (!out.ok && reason) assert.equal(out.reason, reason)
}

describe('parseModelAnswer extraction', () => {
  it('accepts fenced, bare-fenced, prefixed, suffixed and combined answers', () => {
    ok('```json\n' + JSON_OK + '\n```')
    ok('```JSON ' + JSON_OK + ' ```')
    ok('```\n' + JSON_OK + '\n```')
    ok('Here is the result: ' + JSON_OK)
    ok(JSON_OK + ' Hope this helps')
    ok('Sure!\n```json\n' + JSON_OK + '\n```\nHope this helps')
  })

  it('still rejects junk', () => {
    bad('', 'bad_length')
    bad('no braces here', 'not_json')
    bad('Result: {category: book}', 'not_json')
    bad('[' + JSON_OK + ']')
    bad('```json\n[]\n```')
    bad(JSON_OK + ' and ' + JSON_OK, 'not_json')
  })

  it('still applies every validation rule after extraction', () => {
    bad('Here: ' + JSON.stringify({ ...obj, category: 'nope' }), 'bad_category')
    bad('```json\n' + JSON.stringify({ ...obj, confidence: 1.5 }) + '\n```', 'bad_confidence')
    bad(JSON.stringify({ ...obj, key_words: ['a', 'b', 'c', 'd', 'e', 'f'] }) + ' ok', 'bad_key_words')
  })
})

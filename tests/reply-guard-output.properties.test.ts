// Feature: reply-capture-ai, Property 2: Model answer validation.
// Validates: Requirements 4.1, 4.3, 5.8, 6.7, 6.8, 6.9, 6.10, 6.11, 6.12
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fc from 'fast-check'
import { CATEGORIES, parseModelAnswer } from '../src/lib/replyGuard.ts'
import { MILEAGE_MAX, figuresIn, formatFigure } from '../src/lib/mileageFromReply.ts'
import { maskPhoneLike } from '../src/lib/maskPhoneLike.ts'

const NUM_RUNS = Math.max(100, Number(process.env.PBT_NUM_RUNS ?? 100))

const LEXICON = ['please', 'book', 'service', 'Friday', 'oga', 'abeg', 'come', 'next', 'week', 'stop', 'sorry', 'thanks', 'engine', 'wahala']

const category = fc.constantFrom(...CATEGORIES)
const confidence = fc.double({ min: 0, max: 1, noNaN: true })
const figure = fc.integer({ min: 1, max: MILEAGE_MAX })
const form = fc.constantFrom('plain', 'comma', 'space', 'k' as const)

// A reply of fictional words, optionally holding one written mileage figure.
const replyParts = fc.record({
  words: fc.array(fc.constantFrom(...LEXICON), { minLength: 1, maxLength: 8 }),
  mileage: fc.option(fc.tuple(figure, form), { nil: undefined }),
})

const buildReply = (p: { words: string[]; mileage?: [number, 'plain' | 'comma' | 'space' | 'k'] }) => {
  const parts = [...p.words]
  if (p.mileage) parts.splice(Math.floor(parts.length / 2), 0, formatFigure(p.mileage[0], p.mileage[1]))
  return parts.join(' ')
}

const withCase = (s: string, flags: boolean[]) => [...s].map((c, i) => (flags[i % flags.length] ? c.toUpperCase() : c.toLowerCase())).join('')

// A reply together with a fully valid answer for it.
const validCase = replyParts.chain((p) => {
  const reply = buildReply(p)
  const figures = figuresIn(maskPhoneLike(reply))
  const mileage = fc.constantFrom<number | null>(null, ...figures.filter((n) => n >= 1 && n <= MILEAGE_MAX))
  const word = fc
    .tuple(fc.constantFrom(...p.words), fc.array(fc.boolean(), { minLength: 1, maxLength: 4 }), fc.constantFrom('', ' ', '  '))
    .map(([w, flags, pad]) => ({ sent: `${pad}${withCase(w, flags)}${pad}`, kept: withCase(w, flags) }))
  return fc.record({
    reply: fc.constant(reply),
    category,
    confidence,
    words: fc.array(word, { maxLength: 5 }),
    mileage_km: mileage,
  })
})

const answer = (o: Record<string, unknown>) => JSON.stringify(o)
const good = { category: 'book', confidence: 0.8, key_words: ['book'], mileage_km: null }
const REPLY = 'please book me in next week, car is at 48,000 km'

test('valid answers are accepted and return the same parts', () => {
  fc.assert(
    fc.property(validCase, (c) => {
      const raw = answer({ category: c.category, confidence: c.confidence, key_words: c.words.map((w) => w.sent), mileage_km: c.mileage_km })
      const out = parseModelAnswer(raw, c.reply)
      assert.equal(out.ok, true, raw + ' | ' + c.reply)
      if (out.ok) {
        assert.equal(out.result.category, c.category)
        assert.equal(out.result.confidence, c.confidence)
        assert.deepEqual(out.result.key_words, c.words.map((w) => w.kept))
        assert.equal(out.result.mileage_km, c.mileage_km)
      }
    }),
    { numRuns: NUM_RUNS },
  )
})

test('surrounding whitespace around a valid answer is allowed', () => {
  fc.assert(
    fc.property(validCase, fc.constantFrom('', ' ', '\n', '\t '), (c, pad) => {
      const raw = answer({ category: c.category, confidence: c.confidence, key_words: [], mileage_km: null })
      assert.equal(parseModelAnswer(`${pad}${raw}${pad}`, c.reply).ok, true)
    }),
    { numRuns: NUM_RUNS },
  )
})

test('a wrong, extra or missing key rejects the whole answer', () => {
  fc.assert(
    fc.property(
      fc.constantFrom('category', 'confidence', 'key_words', 'mileage_km'),
      fc.stringMatching(/^[a-z_]{1,12}$/).filter((k) => !(k in good)),
      (dropped, extra) => {
        const missing: Record<string, unknown> = { ...good }
        delete missing[dropped]
        assert.equal(parseModelAnswer(answer(missing), REPLY).ok, false)

        assert.equal(parseModelAnswer(answer({ ...good, [extra]: 1 }), REPLY).ok, false)

        const renamed: Record<string, unknown> = { ...missing, [extra]: 1 }
        assert.equal(parseModelAnswer(answer(renamed), REPLY).ok, false)
      },
    ),
    { numRuns: NUM_RUNS },
  )
})

test('a category outside the five values is rejected', () => {
  const notCategory = fc.oneof(
    fc.string({ maxLength: 20 }).filter((s) => !(CATEGORIES as readonly string[]).includes(s)),
    fc.constantFrom('BOOK', 'Book', ' book', 'book ', 'complaint'),
    fc.constantFrom<unknown>(null, 1, true, ['book'], { a: 1 }),
  )
  fc.assert(
    fc.property(notCategory, (cat) => {
      assert.equal(parseModelAnswer(answer({ ...good, category: cat }), REPLY).ok, false)
    }),
    { numRuns: NUM_RUNS },
  )
})

test('confidence out of range or not a number is rejected', () => {
  const bad = fc.oneof(
    fc.double({ min: 1.0000001, max: 1e6, noNaN: true }),
    fc.double({ min: -1e6, max: -1e-7, noNaN: true }),
    fc.constantFrom<unknown>('0.5', null, true, [0.5], { v: 0.5 }),
  )
  fc.assert(
    fc.property(bad, (conf) => {
      assert.equal(parseModelAnswer(answer({ ...good, confidence: conf }), REPLY).ok, false)
    }),
    { numRuns: NUM_RUNS },
  )
  // JSON cannot carry NaN or Infinity as numbers; written bare they are not JSON.
  for (const lit of ['NaN', 'Infinity', '-Infinity']) {
    const raw = `{"category":"book","confidence":${lit},"key_words":[],"mileage_km":null}`
    assert.equal(parseModelAnswer(raw, REPLY).ok, false, lit)
  }
  // 1e999 parses to Infinity.
  assert.equal(parseModelAnswer('{"category":"book","confidence":1e999,"key_words":[],"mileage_km":null}', REPLY).ok, false)
})

test('more than 5 key words, or any key word empty or over 40 characters, is rejected', () => {
  const longReply = `${'a'.repeat(60)} book`
  fc.assert(
    fc.property(fc.integer({ min: 6, max: 10 }), (n) => {
      const kw = Array.from({ length: n }, () => 'book')
      assert.equal(parseModelAnswer(answer({ ...good, key_words: kw }), REPLY).ok, false)
    }),
    { numRuns: NUM_RUNS },
  )
  fc.assert(
    fc.property(fc.integer({ min: 41, max: 60 }), (len) => {
      const kw = ['a'.repeat(len)]
      assert.equal(parseModelAnswer(answer({ ...good, key_words: kw }), longReply).ok, false)
    }),
    { numRuns: NUM_RUNS },
  )
  fc.assert(
    fc.property(fc.constantFrom('', ' ', '   ', '\t'), (blank) => {
      assert.equal(parseModelAnswer(answer({ ...good, key_words: [blank] }), REPLY).ok, false)
    }),
    { numRuns: NUM_RUNS },
  )
  fc.assert(
    fc.property(fc.constantFrom<unknown>(1, null, {}, ['book'], true), (v) => {
      assert.equal(parseModelAnswer(answer({ ...good, key_words: [v] }), REPLY).ok, false)
      if (!Array.isArray(v)) assert.equal(parseModelAnswer(answer({ ...good, key_words: v }), REPLY).ok, false)
    }),
    { numRuns: NUM_RUNS },
  )
  // Exactly 40 characters is allowed.
  assert.equal(parseModelAnswer(answer({ ...good, key_words: ['a'.repeat(40)] }), longReply).ok, true)
})

test('a key word not found in the reply rejects the whole answer', () => {
  fc.assert(
    fc.property(
      fc.stringMatching(/^[a-z]{3,15}$/).filter((w) => !REPLY.toLowerCase().includes(w)),
      fc.array(fc.constantFrom('book', 'week'), { maxLength: 4 }),
      fc.nat({ max: 4 }),
      (stray, ok, at) => {
        const kw = [...ok]
        kw.splice(Math.min(at, kw.length), 0, stray)
        assert.equal(parseModelAnswer(answer({ ...good, key_words: kw }), REPLY).ok, false)
      },
    ),
    { numRuns: NUM_RUNS },
  )
})

test('a mileage that is not written in the reply is rejected', () => {
  fc.assert(
    fc.property(
      figure.filter((n) => !figuresIn(maskPhoneLike(REPLY)).includes(n)),
      (n) => {
        assert.equal(parseModelAnswer(answer({ ...good, mileage_km: n }), REPLY).ok, false)
      },
    ),
    { numRuns: NUM_RUNS },
  )
  // Written figure is accepted, a different one is not.
  assert.equal(parseModelAnswer(answer({ ...good, mileage_km: 48000 }), REPLY).ok, true)
  assert.equal(parseModelAnswer(answer({ ...good, mileage_km: 48001 }), REPLY).ok, false)
})

test('a mileage out of range, not whole, or not a number is rejected even when written in the reply', () => {
  const cases: [string, unknown][] = [
    ['0 is below the minimum', 0],
    ['-5 is negative', -5],
    ['1500001 is above the maximum', 1_500_001],
    ['2.5 is not whole', 2.5],
    ['text', '48000'],
    ['bool', true],
    ['list', [48000]],
  ]
  for (const [label, v] of cases) {
    const reply = `car at 0 km, -5, 1500001, 2.5, 48000 ${label}`
    assert.equal(parseModelAnswer(answer({ ...good, mileage_km: v }), reply).ok, false, label)
  }
  fc.assert(
    fc.property(fc.integer({ min: MILEAGE_MAX + 1, max: 99_999_999 }), (n) => {
      assert.equal(parseModelAnswer(answer({ ...good, mileage_km: n }), `car at ${n} km`).ok, false)
    }),
    { numRuns: NUM_RUNS },
  )
})

test('fenced or extra text around a valid answer is accepted, and two objects are rejected', () => {
  const raw = answer(good)
  fc.assert(
    fc.property(
      fc.stringMatching(/^[a-zA-Z.:!]{1,20}$/),
      fc.constantFrom('before', 'after', 'both', 'fence', 'fence-json'),
      (text, where) => {
        const wrapped =
          where === 'before' ? `${text} ${raw}`
          : where === 'after' ? `${raw} ${text}`
          : where === 'both' ? `${text} ${raw} ${text}`
          : where === 'fence' ? '```\n' + raw + '\n```'
          : '```json\n' + raw + '\n```'
        assert.equal(parseModelAnswer(wrapped, REPLY).ok, true, wrapped)
      },
    ),
    { numRuns: NUM_RUNS },
  )
  assert.equal(parseModelAnswer(`${raw}${raw}`, REPLY).ok, false)
})

test('an answer over 2,000 characters is rejected even if it is valid JSON', () => {
  fc.assert(
    fc.property(fc.integer({ min: 2001, max: 4000 }), (len) => {
      const padded = answer(good).slice(0, -1) + ' '.repeat(0) + `,"x":"${'a'.repeat(len)}"}`
      assert.equal(parseModelAnswer(padded, REPLY).ok, false)
      // Inner padding that keeps the key set valid but pushes it past the limit.
      const spaced = answer(good).replace('{', '{' + ' '.repeat(len))
      assert.equal(parseModelAnswer(spaced, REPLY).ok, false)
    }),
    { numRuns: NUM_RUNS },
  )
})

test('non-JSON, non-object JSON and non-string input are rejected', () => {
  for (const raw of ['', '   ', 'null', '[]', '[{}]', '42', '"book"', 'true', '{', "{'category':'book'}", 'book']) {
    assert.equal(parseModelAnswer(raw, REPLY).ok, false, raw)
  }
  fc.assert(
    fc.property(fc.anything(), (raw) => {
      if (typeof raw === 'string') return
      assert.equal(parseModelAnswer(raw, REPLY).ok, false)
    }),
    { numRuns: NUM_RUNS },
  )
})

test('any string, for any reply, never throws and accepted results satisfy every rule', () => {
  const rawAnswer = fc.oneof(
    fc.string({ maxLength: 300 }),
    fc.json(),
    fc.record({
      category: fc.oneof(category, fc.string({ maxLength: 8 })),
      confidence: fc.oneof(confidence, fc.double(), fc.string({ maxLength: 4 })),
      key_words: fc.oneof(fc.array(fc.string({ maxLength: 50 }), { maxLength: 7 }), fc.string({ maxLength: 4 })),
      mileage_km: fc.oneof(fc.constant(null), fc.integer({ min: -10, max: 2_000_000 }), fc.double(), fc.string({ maxLength: 4 })),
    }).map((o) => JSON.stringify(o)),
  )
  const reply = fc.oneof(fc.string({ maxLength: 120 }), validCase.map((c) => c.reply), fc.constant(REPLY))
  fc.assert(
    fc.property(rawAnswer, reply, (raw, replyText) => {
      const out = parseModelAnswer(raw, replyText)
      if (!out.ok) {
        assert.equal(typeof out.reason, 'string')
        return
      }
      const r = out.result
      assert.deepEqual(Object.keys(r).sort(), ['category', 'confidence', 'key_words', 'mileage_km'])
      assert.ok((CATEGORIES as readonly string[]).includes(r.category))
      assert.ok(Number.isFinite(r.confidence) && r.confidence >= 0 && r.confidence <= 1)
      assert.ok(r.key_words.length <= 5)
      for (const w of r.key_words) {
        assert.ok(w.length >= 1 && w.length <= 40)
        assert.ok(replyText.toLowerCase().includes(w.toLowerCase()))
      }
      if (r.mileage_km !== null) {
        assert.ok(Number.isInteger(r.mileage_km) && r.mileage_km >= 1 && r.mileage_km <= MILEAGE_MAX)
        assert.ok(figuresIn(maskPhoneLike(replyText)).includes(r.mileage_km))
      }
    }),
    { numRuns: NUM_RUNS },
  )
})

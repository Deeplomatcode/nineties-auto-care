// Task 9.1-9.4: property tests for normalisePhone / normalisePlate (Properties 1-4), fast-check.
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import fc from 'fast-check'
import { COUNTRY_RULES, normalisePhone } from '../src/lib/normalisePhone'
import { normalisePlate } from '../src/lib/normalisePlate'

const NUM_RUNS = Number(process.env.PBT_NUM_RUNS ?? 100)
const E164 = /^\+[1-9]\d{7,14}$/
const countries = Object.keys(COUNTRY_RULES)
const countryArb = fc.constantFrom(...countries)

const e164Arb = fc
  .tuple(fc.integer({ min: 1, max: 9 }), fc.integer({ min: 7, max: 14 }))
  .chain(([first, len]) =>
    fc.array(fc.integer({ min: 0, max: 9 }), { minLength: len, maxLength: len }).map((d) => `+${first}${d.join('')}`),
  )

const rawPhoneArb = fc.oneof(
  fc.string({ maxLength: 20 }),
  fc.stringMatching(/^[0-9+() .-]{0,20}$/),
  fc.stringMatching(/^(\+|00|0)?[0-9]{6,13}$/),
  e164Arb,
)

describe('Property 1: phone normalisation idempotence', () => {
  it('normalising an already-normalised result changes nothing', () => {
    fc.assert(
      fc.property(e164Arb, countryArb, (s, c) => {
        const once = normalisePhone(s, c)
        assert.ok(once.ok)
        assert.deepEqual(normalisePhone(once.value, c), once)
      }),
      { numRuns: NUM_RUNS },
    )
  })
  it('also holds for any raw input that succeeds', () => {
    fc.assert(
      fc.property(rawPhoneArb, countryArb, (s, c) => {
        const once = normalisePhone(s, c)
        fc.pre(once.ok)
        if (once.ok) assert.deepEqual(normalisePhone(once.value, c), once)
      }),
      { numRuns: NUM_RUNS },
    )
  })
})

describe('Property 2: phone normalisation output validity', () => {
  it('a successful result always matches E.164', () => {
    fc.assert(
      fc.property(rawPhoneArb, countryArb, (s, c) => {
        const r = normalisePhone(s, c)
        if (r.ok) assert.match(r.value, E164)
      }),
      { numRuns: NUM_RUNS },
    )
  })
})

describe('Property 3: non-Nigerian country uses the same function', () => {
  it('NG and another country are driven by the same table', () => {
    assert.ok(countries.includes('NG'))
    assert.ok(countries.some((c) => c !== 'NG'))
  })
  it('a valid local number succeeds for every country, using that country\'s own rule', () => {
    for (const c of countries) {
      const rule = COUNTRY_RULES[c]
      fc.assert(
        fc.property(
          fc.integer({ min: rule.nationalLength[0], max: rule.nationalLength[1] }).chain((n) =>
            fc.tuple(fc.integer({ min: 2, max: 9 }), fc.array(fc.integer({ min: 0, max: 9 }), { minLength: n - 1, maxLength: n - 1 })),
          ),
          fc.boolean(),
          ([first, rest], withTrunk) => {
            const national = `${first}${rest.join('')}`
            const raw = withTrunk ? rule.trunkPrefix + national : national
            const r = normalisePhone(raw, c)
            assert.deepEqual(r, { ok: true, value: `+${rule.callingCode}${national}` })
          },
        ),
        { numRuns: NUM_RUNS },
      )
    }
  })
  it('the same raw input succeeds or fails per each country\'s own rule', () => {
    // Domestic-shaped input only, excluding a leading "00": that two-zero prefix is read as
    // international by normalisePhone's own `international` check, a different branch with its
    // own fixed examples above and Property 1/2's broader generators; mixing the two readings
    // into one oracle double-counts that branch. A single leading "0" (not "00") stays in scope:
    // it is the ordinary domestic trunk prefix for NG and GB.
    fc.assert(
      fc.property(fc.stringMatching(/^[0-9]{5,13}$/).filter((s) => !s.startsWith('00')), (s) => {
        for (const c of countries) {
          const rule = COUNTRY_RULES[c]
          const r = normalisePhone(s, c)
          const [min, max] = rule.nationalLength
          // Matches normalisePhone's own rule: after removing the trunk prefix or the calling
          // code, what is left must be long enough AND start with a non-zero digit (no supported
          // country's national numbers start with 0, under any reading).
          const isNational = (n: string) => n.length >= min && n.length <= max && /^[1-9]/.test(n)
          const expectOk =
            (s.startsWith(rule.trunkPrefix) && isNational(s.slice(rule.trunkPrefix.length))) ||
            (s.startsWith(rule.callingCode) && isNational(s.slice(rule.callingCode.length))) ||
            isNational(s)
          assert.equal(r.ok, expectOk, `${c} ${s}`)
        }
      }),
      { numRuns: NUM_RUNS },
    )
  })
})

describe('normalisePhone: fixed examples (00 = international, national number starts 1-9)', () => {
  it('0044 7700 900123 (GB, 00 international prefix + punctuation) -> +447700900123', () => {
    assert.deepEqual(normalisePhone('0044 7700 900123', 'GB'), { ok: true, value: '+447700900123' })
  })
  it('00234 803 123 4567 (NG, 00 international prefix + punctuation) -> +2348031234567', () => {
    assert.deepEqual(normalisePhone('00234 803 123 4567', 'NG'), { ok: true, value: '+2348031234567' })
  })
  it('0803 123 4567 (NG, domestic trunk 0 + punctuation) -> +2348031234567', () => {
    assert.deepEqual(normalisePhone('0803 123 4567', 'NG'), { ok: true, value: '+2348031234567' })
  })
  it('000000000 is rejected for NG and GB: no reading gives a national number starting 1-9', () => {
    assert.equal(normalisePhone('000000000', 'NG').ok, false)
    assert.equal(normalisePhone('000000000', 'GB').ok, false)
  })
})

describe('Property 4: plate normalisation idempotence and validity', () => {
  it('is idempotent and always matches ^[A-Z0-9]*$', () => {
    fc.assert(
      fc.property(fc.oneof(fc.string(), fc.string({ unit: 'binary' }), fc.string({ unit: 'grapheme' })), (s) => {
        const once = normalisePlate(s)
        assert.equal(normalisePlate(once), once)
        assert.match(once, /^[A-Z0-9]*$/)
      }),
      { numRuns: NUM_RUNS },
    )
  })
  it('upper-cases and strips spaces and dashes', () => {
    assert.equal(normalisePlate('abc-123 de'), 'ABC123DE')
  })
})

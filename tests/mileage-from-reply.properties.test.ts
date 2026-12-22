// Feature: reply-capture-ai, Property 3: Mileage written forms round trip
// Validates: Requirements 4.2, 4.3, 13.11
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fc from 'fast-check'
import { MILEAGE_MAX, acceptMileage, figuresIn, formatFigure, type FigureForm } from '../src/lib/mileageFromReply.ts'

const NUM_RUNS = Math.max(100, Number(process.env.PBT_NUM_RUNS ?? 100))

const inRange = fc.integer({ min: 1, max: MILEAGE_MAX })
const thousands = fc.integer({ min: 1, max: MILEAGE_MAX / 1000 }).map((k) => k * 1000)
const plainForms = fc.constantFrom<FigureForm>('plain', 'comma', 'space')
const prefixes = fc.constantFrom('Odometer reads ', 'It is at ', 'Now ', 'We are on ', '')
const suffixes = fc.constantFrom(' km now', ' km.', ' please', ' on the clock', '')

const written = fc.oneof(
  fc.tuple(inRange, plainForms),
  fc.tuple(thousands, fc.constant<FigureForm>('k')),
)

test('Property 3: figuresIn finds n in any written form and acceptMileage accepts it', () => {
  fc.assert(
    fc.property(written, prefixes, suffixes, ([n, form], pre, suf) => {
      const text = `${pre}${formatFigure(n, form)}${suf}`
      assert.ok(figuresIn(text).includes(n), `figuresIn(${JSON.stringify(text)}) should contain ${n}`)
      assert.equal(acceptMileage(n, text), true, `acceptMileage(${n}, ${JSON.stringify(text)})`)
    }),
    { numRuns: NUM_RUNS },
  )
})

test('Property 3: a figure that is not written in the text is rejected', () => {
  fc.assert(
    fc.property(inRange, inRange, plainForms, prefixes, suffixes, (n, other, form, pre, suf) => {
      fc.pre(n !== other)
      const text = `${pre}${formatFigure(other, form)}${suf}`
      assert.equal(acceptMileage(n, text), false, `acceptMileage(${n}, ${JSON.stringify(text)})`)
    }),
    { numRuns: NUM_RUNS },
  )
})

test('Property 3: out-of-range and non-integer values are rejected even when written in the text', () => {
  const outOfRange = fc.oneof(
    fc.constant(0),
    fc.integer({ min: -MILEAGE_MAX, max: -1 }),
    fc.integer({ min: MILEAGE_MAX + 1, max: 10_000_000 }),
  )
  fc.assert(
    fc.property(outOfRange, (n) => {
      assert.equal(acceptMileage(n, `Odometer reads ${Math.abs(n)} km and ${n} km`), false)
    }),
    { numRuns: NUM_RUNS },
  )
  fc.assert(
    fc.property(
      fc.double({ min: 1, max: MILEAGE_MAX, noNaN: true }).filter((x) => !Number.isInteger(x)),
      (x) => {
        assert.equal(acceptMileage(x, `Odometer reads ${x} km`), false)
      },
    ),
    { numRuns: NUM_RUNS },
  )
  for (const bad of [Number.NaN, Infinity, -Infinity, '48000', null, undefined]) {
    assert.equal(acceptMileage(bad, 'Odometer reads 48000 km'), false)
  }
})

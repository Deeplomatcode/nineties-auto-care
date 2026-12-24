// Service Passport task 9: properties 1, 7, 8, 13 (front-end side) and 14.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fc from 'fast-check'
import { passportAddress, contactLink, reportLink, maskPlate } from '../src/lib/passportLinks.ts'
import { latestRecord, intervalProgress, validateCorrectionReason } from '../src/lib/passportModel.ts'
import { lagosIsoDate } from '../src/lib/display.ts'

const NUM_RUNS = Math.max(100, Number(process.env.PBT_NUM_RUNS ?? 100))

const isoDay = fc
  .date({ min: new Date('2000-01-01T00:00:00Z'), max: new Date('2060-12-31T00:00:00Z'), noInvalidDate: true })
  .map((d) => d.toISOString().slice(0, 10))
const token = fc.stringMatching(/^[0-9a-f]{32}$/)

test('Feature: service-passport, Property 1: Address carries only the token', () => {
  fc.assert(
    fc.property(
      token,
      fc.constantFrom('https://example.test/', 'https://example.test/app/', 'http://localhost:5173/'),
      fc.stringMatching(/^[A-Z]{3}[0-9]{3}[A-Z]{2}$/),
      fc.uuid(),
      fc.uuid(),
      fc.uuid(),
      fc.stringMatching(/^[A-HJ-NPR-Z0-9]{17}$/),
      (tok, base, plate, vehicleId, customerId, workshopId, vin) => {
        const addr = passportAddress(base, tok)
        assert.ok(addr.endsWith('#/passport/' + tok))
        assert.equal(addr, base + '#/passport/' + tok)
        const extras = [plate, vin, vehicleId, customerId, workshopId]
        for (const e of extras) if (!tok.includes(e) && !base.includes(e)) assert.ok(!addr.includes(e))
      },
    ),
    { numRuns: NUM_RUNS },
  )
})

test('Feature: service-passport, Property 7: Hero uses the latest record', () => {
  fc.assert(
    fc.property(
      fc.uniqueArray(isoDay, { minLength: 1, maxLength: 8 }),
      fc.nat(1000),
      (dates, seed) => {
        const records = dates.map((d, i) => ({
          service_date: d, next_due_date: `due-${i}-${seed}`, next_due_mileage: i * 1000 + seed,
        }))
        const latestDate = [...dates].sort().at(-1)
        const got = latestRecord(records)
        assert.ok(got)
        assert.equal(got.service_date, latestDate)
        const expected = records.find((r) => r.service_date === latestDate)
        assert.equal(got.next_due_date, expected?.next_due_date)
        assert.equal(got.next_due_mileage, expected?.next_due_mileage)
        for (const r of records) if (r.service_date !== latestDate) assert.notEqual(r.next_due_date, got.next_due_date)
      },
    ),
    { numRuns: NUM_RUNS },
  )
})

test('Feature: service-passport, Property 8: Interval progress', () => {
  const dayMs = 86_400_000
  fc.assert(
    fc.property(
      isoDay,
      fc.integer({ min: 1, max: 730 }),
      fc.date({ min: new Date('2000-01-01T00:00:00Z'), max: new Date('2062-01-01T00:00:00Z'), noInvalidDate: true }),
      (serviceDate, interval, now) => {
        const p = intervalProgress(serviceDate, interval, now)
        assert.ok(p)
        const elapsed = Math.round((Date.parse(lagosIsoDate(now) + 'T00:00:00Z') - Date.parse(serviceDate + 'T00:00:00Z')) / dayMs)
        const pct = Math.max(0, Math.round((elapsed / interval) * 100))
        assert.equal(p.pct, pct)
        assert.equal(p.fill, Math.min(pct, 100))
        if (elapsed > interval) assert.equal(p.label, `Overdue by ${elapsed - interval} ${elapsed - interval === 1 ? 'day' : 'days'}`)
        else assert.equal(p.label, `${pct}% of interval`)
        assert.equal(p.overdue, elapsed > interval)
      },
    ),
    { numRuns: NUM_RUNS },
  )
})

test('Feature: service-passport, Property 14: Click-to-chat messages', () => {
  const word = fc.stringMatching(/^[A-Z][a-z]{3,8}$/)
  fc.assert(
    fc.property(
      fc.stringMatching(/^[0-9]{10,14}$/),
      word, word, fc.integer({ min: 1980, max: 2030 }),
      fc.stringMatching(/^[0-9][0-9][0-9]{3,5}$/),
      fc.stringMatching(/^[A-F0-9]{8}$/),
      (digits, make, model, year, fullPlate, ref) => {
        fc.pre(!make.includes(fullPlate) && !model.includes(fullPlate) && !String(year).includes(fullPlate) && !ref.includes(fullPlate))
        const v = { make, model, year, masked_plate: maskPlate(fullPlate) }
        const whatsapp = `+${digits.slice(0, 3)} (${digits.slice(3, 6)}) ${digits.slice(6)}`
        const contact = contactLink(whatsapp, v)
        const report = reportLink(whatsapp, v, ref)
        assert.ok(contact && report)
        for (const link of [contact, report]) {
          assert.ok(link.startsWith(`https://wa.me/${digits}?text=`))
          assert.equal(link.indexOf('?'), link.lastIndexOf('?'))
          const msg = decodeURIComponent(link.slice(link.indexOf('?text=') + 6))
          assert.ok(msg.includes(v.masked_plate))
          assert.ok(!msg.includes(fullPlate))
          assert.ok(msg.includes(make) && msg.includes(model) && msg.includes(String(year)))
        }
        assert.ok(decodeURIComponent(report.slice(report.indexOf('?text=') + 6)).includes(`Record ${ref}`))
        const noRef = reportLink(whatsapp, v)
        assert.ok(noRef && !decodeURIComponent(noRef).includes('Record '))
      },
    ),
    { numRuns: NUM_RUNS },
  )
})

test('Feature: service-passport, Property 13: Reason validation (front end)', () => {
  const text = fc.oneof(
    fc.string({ maxLength: 260 }),
    fc.stringMatching(/^[ \t]{0,5}[a-z]{0,210}[ \t]{0,5}$/),
  )
  fc.assert(
    fc.property(text, (s) => {
      const len = s.trim().length
      assert.equal(validateCorrectionReason(s).ok, len >= 3 && len <= 200)
    }),
    { numRuns: NUM_RUNS },
  )
})

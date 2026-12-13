// Task 17.1: Property 5 (row validator acceptance and rejection). fast-check: well-formed
// generated rows are always accepted; rows each violating exactly one rule are rejected with an
// error naming that field.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fc from 'fast-check'
import { validateRow } from '../src/lib/validateRow.ts'
import { DEFAULT_MILEAGE_INTERVAL, DEFAULT_SERVICE_INTERVAL_DAYS } from '../src/serviceRecords.ts'

const NUM_RUNS = Number(process.env.PBT_NUM_RUNS ?? 100)
const FIXED_TODAY = new Date('2025-06-15T00:00:00Z')

/** Generates a well-formed row: every field present and individually valid. */
const wellFormedRowArb = fc.record({
  fullName: fc.string({ minLength: 1, maxLength: 20 }).filter((s) => s.trim() !== ''),
  phone: fc.integer({ min: 7000000000, max: 9099999999 }).map((n) => `0${n}`),
  plate: fc.stringMatching(/^[A-Z]{3}[0-9]{3}[A-Z]{2}$/),
  vehicleUse: fc.constantFrom('Private', 'Ride-hailing / taxi', 'Commercial (delivery, business)', 'Company / fleet'),
  year: fc.integer({ min: 1980, max: 2025 }),
})

function wellFormedRecord(v: fc.infer<typeof wellFormedRowArb>): Record<string, string> {
  return {
    'customer name': v.fullName,
    phone: v.phone,
    whatsapp: '',
    email: '',
    plate: v.plate,
    VIN: '',
    make: '',
    model: '',
    year: String(v.year),
    'vehicle use': v.vehicleUse,
    'last service date': '',
    'last service mileage': '',
    'service type': '',
    'interval days': '',
    'interval km': '',
    consent: '',
  }
}

test('Property 5a: a well-formed row is always accepted', () => {
  fc.assert(
    fc.property(wellFormedRowArb, (v) => {
      const result = validateRow(wellFormedRecord(v), FIXED_TODAY)
      assert.equal(result.ok, true, result.ok ? '' : JSON.stringify((result as { errors: unknown }).errors))
    }),
    { numRuns: NUM_RUNS },
  )
})

test('Property 5a: defaults are applied when interval columns are blank', () => {
  fc.assert(
    fc.property(wellFormedRowArb, (v) => {
      const result = validateRow(wellFormedRecord(v), FIXED_TODAY)
      assert.equal(result.ok, true)
      if (result.ok) {
        assert.equal(result.row.mileageInterval, DEFAULT_MILEAGE_INTERVAL)
        assert.equal(result.row.serviceIntervalDays, DEFAULT_SERVICE_INTERVAL_DAYS)
      }
    }),
    { numRuns: NUM_RUNS },
  )
})

test('Property 5b: a row violating exactly one rule is rejected, naming that field', () => {
  const violations: Array<{ field: string; apply: (r: Record<string, string>) => void }> = [
    { field: 'customer name', apply: (r) => (r['customer name'] = '') },
    { field: 'phone', apply: (r) => (r['phone'] = '000000000') },
    { field: 'plate', apply: (r) => (r['plate'] = '***') },
    { field: 'vehicle use', apply: (r) => (r['vehicle use'] = 'Spaceship') },
    { field: 'year', apply: (r) => (r['year'] = '1800') },
  ]
  fc.assert(
    fc.property(wellFormedRowArb, fc.constantFrom(...violations), (v, violation) => {
      const record = wellFormedRecord(v)
      violation.apply(record)
      const result = validateRow(record, FIXED_TODAY)
      assert.equal(result.ok, false)
      if (!result.ok) {
        assert.ok(
          result.errors.some((e) => e.field === violation.field),
          `expected an error naming "${violation.field}", got ${JSON.stringify(result.errors)}`,
        )
      }
    }),
    { numRuns: NUM_RUNS },
  )
})

test('service fields are all-or-none: any one present without the other two is rejected', () => {
  const base = wellFormedRecord({ fullName: 'Jane', phone: '08012345678', plate: 'ABC123XY', vehicleUse: 'Private', year: 2020 })
  const onlyDate = { ...base, 'last service date': '01/02/2024' }
  const onlyMileage = { ...base, 'last service mileage': '45000' }
  const onlyType = { ...base, 'service type': 'Oil change' }
  for (const record of [onlyDate, onlyMileage, onlyType]) {
    const result = validateRow(record, FIXED_TODAY)
    assert.equal(result.ok, false)
  }
  const allThree = { ...base, 'last service date': '01/02/2024', 'last service mileage': '45000', 'service type': 'Oil change' }
  const allResult = validateRow(allThree, FIXED_TODAY)
  assert.equal(allResult.ok, true)
})

test('a future last service date is rejected', () => {
  const record = wellFormedRecord({ fullName: 'Jane', phone: '08012345678', plate: 'ABC123XY', vehicleUse: 'Private', year: 2020 })
  const future = { ...record, 'last service date': '01/01/2030', 'last service mileage': '45000', 'service type': 'Oil change' }
  const result = validateRow(future, FIXED_TODAY)
  assert.equal(result.ok, false)
  if (!result.ok) assert.ok(result.errors.some((e) => e.field === 'last service date'))
})

test('blank vehicle use is assumed private', () => {
  const record = wellFormedRecord({ fullName: 'Jane', phone: '08012345678', plate: 'ABC123XY', vehicleUse: 'Private', year: 2020 })
  const blank = { ...record, 'vehicle use': '' }
  const result = validateRow(blank, FIXED_TODAY)
  assert.equal(result.ok, true)
  if (result.ok) {
    assert.equal(result.row.vehicleUse, 'private')
    assert.equal(result.row.vehicleUseAssumed, true)
  }
})

test('an error row preserves the file\u2019s own raw name, phone and plate (Checkpoint G Chrome-check fix)', () => {
  const record = wellFormedRecord({ fullName: 'Jane Doe', phone: '000000000', plate: 'ABC123XY', vehicleUse: 'Private', year: 2020 })
  const result = validateRow(record, FIXED_TODAY)
  assert.equal(result.ok, false)
  if (!result.ok) {
    assert.equal(result.raw.fullName, 'Jane Doe')
    assert.equal(result.raw.phone, '000000000')
    assert.equal(result.raw.plate, 'ABC123XY')
  }
})

test('a row with two different all-or-none violations (date and mileage both missing) reports the message once, not twice', () => {
  const record = wellFormedRecord({ fullName: 'Jane', phone: '08012345678', plate: 'ABC123XY', vehicleUse: 'Private', year: 2020 })
  const onlyType = { ...record, 'service type': 'Oil change' }
  const result = validateRow(onlyType, FIXED_TODAY)
  assert.equal(result.ok, false)
  if (!result.ok) {
    const allOrNoneMessages = result.errors.filter((e) => e.message === 'Enter the last service date, mileage and type together, or leave all three blank.')
    assert.equal(allOrNoneMessages.length, 1)
  }
})

test('a row with two different cap violations (interval km and interval days both over the cap) reports both, since the messages differ', () => {
  const record = wellFormedRecord({ fullName: 'Jane', phone: '08012345678', plate: 'ABC123XY', vehicleUse: 'Private', year: 2020 })
  const bothOverCap = { ...record, 'interval km': '5000', 'interval days': '200' }
  const result = validateRow(bothOverCap, FIXED_TODAY)
  assert.equal(result.ok, false)
  if (!result.ok) {
    assert.ok(result.errors.some((e) => e.field === 'interval km'))
    assert.ok(result.errors.some((e) => e.field === 'interval days'))
    assert.equal(result.errors.length, 2)
  }
})

test('consent Y maps to consentGiven true; blank or N map to false; anything else errors', () => {
  const record = wellFormedRecord({ fullName: 'Jane', phone: '08012345678', plate: 'ABC123XY', vehicleUse: 'Private', year: 2020 })
  const yes = validateRow({ ...record, consent: 'Y' }, FIXED_TODAY)
  assert.equal(yes.ok, true)
  if (yes.ok) assert.equal(yes.row.consentGiven, true)
  const blank = validateRow({ ...record, consent: '' }, FIXED_TODAY)
  assert.equal(blank.ok, true)
  if (blank.ok) assert.equal(blank.row.consentGiven, false)
  const no = validateRow({ ...record, consent: 'N' }, FIXED_TODAY)
  assert.equal(no.ok, true)
  if (no.ok) assert.equal(no.row.consentGiven, false)
  const bad = validateRow({ ...record, consent: 'maybe' }, FIXED_TODAY)
  assert.equal(bad.ok, false)
})

// Service Passport task 9.6: fixed examples for formats and edge cases.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  buildPassportView, formatHeroDate, formatKm, formatPassportDate, formatServiceMileage, plainServiceTitle,
  bodyTypeDrawing, dueState, intervalProgress, passportFromRows, validateCorrectionReason,
  NOT_RECORDED, MILEAGE_NOT_RECORDED, NO_NEXT_SERVICE_TEXT, NO_COMPLETED_SERVICE_TEXT,
  type PassportData, type PassportRecord, type PassportRow,
} from '../src/lib/passportModel.ts'
import { maskPlate, contactLink } from '../src/lib/passportLinks.ts'

const NOW = new Date('2026-12-10T12:00:00Z')
const rec = (o: Partial<PassportRecord> = {}): PassportRecord => ({
  record_reference: 'A1B2C3D4', service_date: '2026-11-12', service_type: 'Oil and filter change', service_mileage: 58000,
  next_due_date: '2026-12-18', next_due_mileage: 61000, service_interval_days: 36, corrected_on: null, ...o,
})
const data = (records: PassportRecord[], o: Partial<PassportData> = {}): PassportData => ({
  workshop_name: 'Demo Workshop', workshop_whatsapp: '+234 800 000 0001', make: 'Makename', model: 'Test', year: 2015,
  fuel_type: 'Petrol', body_type: 'suv', masked_plate: '***123', last_updated: '2026-11-12', records, ...o,
})

test('formats: hero date, plain date, mileage', () => {
  assert.equal(formatHeroDate('2026-12-18'), 'Fri 18 Dec 2026')
  assert.equal(formatHeroDate('2026-09-03'), 'Thu 3 Sep 2026')
  assert.equal(formatPassportDate('2026-12-18'), '18 Dec 2026')
  assert.equal(formatPassportDate('2026-09-01'), '1 Sep 2026')
  assert.equal(formatKm(61000), '61,000 km')
  assert.equal(formatServiceMileage(58000), '58,000 km')
  assert.equal(formatServiceMileage(null), MILEAGE_NOT_RECORDED)
  assert.equal(formatHeroDate(null), '')
})

test('plain service titles', () => {
  assert.equal(plainServiceTitle(''), 'Service')
  assert.equal(plainServiceTitle('   '), 'Service')
  assert.equal(plainServiceTitle(null), 'Service')
  assert.equal(plainServiceTitle('oil_change'), 'Oil change')
  assert.equal(plainServiceTitle('brake-pad-swap'), 'Brake pad swap')
  assert.equal(plainServiceTitle('  Oil   and   filter  '), 'Oil and filter')
  assert.equal(plainServiceTitle('Full Service'), 'Full Service')
})

test('missing vehicle details read "Not recorded"', () => {
  const v = buildPassportView(data([], { make: null, model: ' ', year: null, fuel_type: null }), NOW)
  assert.deepEqual([v.vehicle.make, v.vehicle.model, v.vehicle.year, v.vehicle.fuel], Array(4).fill(NOT_RECORDED))
  assert.equal(v.vehicle.plate, '***123')
})

test('fuel type shows with a capital first letter and the data is not changed (D48)', () => {
  for (const [stored, shown] of [['petrol', 'Petrol'], ['diesel', 'Diesel'], ['Petrol', 'Petrol'], ['hybrid', 'Hybrid']] as const) {
    const input = data([], { fuel_type: stored })
    assert.equal(buildPassportView(input, NOW).vehicle.fuel, shown)
    assert.equal(input.fuel_type, stored)
  }
  assert.equal(buildPassportView(data([], { fuel_type: null }), NOW).vehicle.fuel, NOT_RECORDED)
})
test('hero: normal case with bar, state and both due values', () => {
  const v = buildPassportView(data([rec()]), NOW)
  assert.equal(v.hero.kind, 'next_service')
  if (v.hero.kind !== 'next_service') return
  assert.equal(v.hero.dateText, 'Fri 18 Dec 2026')
  assert.equal(v.hero.mileageText, '61,000 km')
  assert.equal(v.hero.progress?.label, '78% of interval')
  assert.equal(v.hero.state, 'on_schedule')
  assert.equal(v.history[0].mileageText, '58,000 km')
})

test('hero: no due date gives no bar, only mileage', () => {
  const v = buildPassportView(data([rec({ next_due_date: null })]), NOW)
  assert.equal(v.hero.kind, 'next_service')
  if (v.hero.kind !== 'next_service') return
  assert.equal(v.hero.dateText, null)
  assert.equal(v.hero.progress, null)
  assert.equal(v.hero.state, null)
  assert.equal(v.hero.mileageText, '61,000 km')
})

test('hero: no due date and no due mileage', () => {
  const v = buildPassportView(data([rec({ next_due_date: null, next_due_mileage: null })]), NOW)
  assert.deepEqual(v.hero, { kind: 'no_next_service', text: NO_NEXT_SERVICE_TEXT })
})

test('no records', () => {
  const v = buildPassportView(data([]), NOW)
  assert.deepEqual(v.hero, { kind: 'no_records', text: NO_COMPLETED_SERVICE_TEXT })
  assert.equal(v.history.length, 0)
})

test('interval progress and due state boundaries', () => {
  const at = (days: number) => intervalProgress('2026-01-01', 100, new Date(Date.UTC(2026, 0, 1 + days, 0, 0, 0)))!
  assert.equal(dueState(at(79)), 'on_schedule')
  assert.equal(dueState(at(80)), 'due_soon')
  assert.equal(dueState(at(100)), 'due_soon')
  assert.equal(at(100).label, '100% of interval')
  assert.equal(dueState(at(101)), 'overdue')
  assert.equal(at(101).label, 'Overdue by 1 day')
  assert.equal(at(130).label, 'Overdue by 30 days')
  assert.equal(at(130).fill, 100)
  assert.equal(at(-5).pct, 0)
  assert.equal(intervalProgress('2026-01-01', null, NOW), null)
  assert.equal(intervalProgress('2026-01-01', 0, NOW), null)
})

test('Lagos day: 23:30 UTC is already the next day in Lagos', () => {
  const p = intervalProgress('2026-01-01', 10, new Date('2026-01-01T23:30:00Z'))!
  assert.equal(p.elapsedDays, 1)
})

test('body type mapping', () => {
  for (const t of ['saloon', 'suv', 'pickup', 'hatchback'] as const) assert.equal(bodyTypeDrawing(t), t)
  assert.equal(bodyTypeDrawing('SUV'), 'suv')
  for (const t of [null, undefined, '', 'coupe', 'bus']) assert.equal(bodyTypeDrawing(t), 'saloon')
})

test('history is newest first with corrected-on text', () => {
  const v = buildPassportView(data([
    rec({ service_date: '2026-01-05', record_reference: 'OLD00001' }),
    rec({ service_date: '2026-11-12', service_type: 'oil_change', service_mileage: null, corrected_on: '2026-11-20' }),
  ]), NOW)
  assert.deepEqual(v.history.map((h) => h.reference), ['A1B2C3D4', 'OLD00001'])
  assert.equal(v.history[0].title, 'Oil change')
  assert.equal(v.history[0].mileageText, MILEAGE_NOT_RECORDED)
  assert.equal(v.history[0].correctedOnText, '20 Nov 2026')
  assert.equal(v.history[1].correctedOnText, null)
  assert.equal(v.lastUpdatedText, '12 Nov 2026')
})

test('rows fold into data; the null-record row means no records', () => {
  const base: PassportRow = {
    workshop_name: 'W', workshop_whatsapp: '1', make: 'A', model: 'B', year: 2010, fuel_type: 'Petrol', body_type: null,
    masked_plate: '***123', last_updated: '2026-01-01', record_reference: null, service_date: null, service_type: null,
    service_mileage: null, next_due_date: null, next_due_mileage: null, service_interval_days: null, corrected_on: null,
  }
  assert.equal(passportFromRows([]), null)
  assert.equal(passportFromRows([base])?.records.length, 0)
  assert.equal(passportFromRows([{ ...base, service_date: '2026-01-01', record_reference: 'X' }])?.records.length, 1)
})

test('reason validation edges and links', () => {
  assert.equal(validateCorrectionReason('ab').ok, false)
  assert.equal(validateCorrectionReason('  abc  ').ok, true)
  assert.equal(validateCorrectionReason('a'.repeat(200)).ok, true)
  assert.equal(validateCorrectionReason('a'.repeat(201)).ok, false)
  assert.equal(validateCorrectionReason(undefined).ok, false)
  assert.equal(maskPlate('LND123AB'), '*****3AB')
  assert.equal(maskPlate('AB'), 'AB')
  assert.equal(contactLink('', { make: 'A' }), null)
})

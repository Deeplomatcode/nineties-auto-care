// Task 17.2: Property 6 (duplicate-match field precedence). fast-check: generate row pairs with
// a controlled overlap on phone/plate/VIN; assert the match is reported on the highest-priority
// shared field, and no match when none is shared. Only an earlier row (lower rowNumber) can be
// the match for a later one (Checkpoint G Chrome-check fix): the first occurrence is never
// flagged against a row that comes after it.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fc from 'fast-check'
import { findDuplicate, type ExistingRecordsIndex, type InFileRow } from '../src/lib/findDuplicate.ts'
import type { NormalisedRow } from '../src/lib/validateRow.ts'

const NUM_RUNS = Number(process.env.PBT_NUM_RUNS ?? 100)

function makeRow(overrides: Partial<NormalisedRow> = {}): NormalisedRow {
  return {
    fullName: 'Test Customer',
    phone: '',
    whatsapp: null,
    email: null,
    plate: '',
    vin: null,
    make: null,
    model: null,
    year: null,
    vehicleUse: 'private',
    vehicleUseAssumed: false,
    lastServiceDate: null,
    lastServiceMileage: null,
    serviceType: null,
    mileageInterval: 3000,
    serviceIntervalDays: 90,
    consentGiven: false,
    ...overrides,
  }
}

const emptyExisting: ExistingRecordsIndex = { customers: [], vehicles: [] }

const sharedFieldArb = fc.constantFrom<'phone' | 'plate' | 'vin' | 'none'>('phone', 'plate', 'vin', 'none')

test('Property 6: the match is reported on the highest-priority shared field (phone > plate > vin)', () => {
  fc.assert(
    fc.property(
      fc.array(sharedFieldArb, { minLength: 1, maxLength: 3 }).map((arr) => [...new Set(arr)]),
      (sharedFields) => {
        const sharedPhone = sharedFields.includes('phone')
        const sharedPlate = sharedFields.includes('plate')
        const sharedVin = sharedFields.includes('vin')

        const earlierRow = makeRow({
          phone: '+2348000000001',
          plate: 'ABC123XY',
          vin: 'VIN12345678901234',
        })
        const laterRow = makeRow({
          phone: sharedPhone ? earlierRow.phone : '+2348000000002',
          plate: sharedPlate ? earlierRow.plate : 'ZZZ000ZZ',
          vin: sharedVin ? earlierRow.vin : 'VIN00000000000000',
        })

        const match = findDuplicate(laterRow, emptyExisting, [{ rowNumber: 1, row: earlierRow }], 'NG')

        const real = sharedFields.filter((f): f is 'phone' | 'plate' | 'vin' => f !== 'none')
        if (real.length === 0) {
          assert.equal(match, null)
        } else {
          const priority: Array<'phone' | 'plate' | 'vin'> = ['phone', 'plate', 'vin']
          const expectedField = priority.find((f) => real.includes(f))
          assert.ok(match, 'expected a match')
          assert.equal(match!.field, expectedField)
          assert.equal(match!.fileRowNumber, 1)
        }
      },
    ),
    { numRuns: NUM_RUNS },
  )
})

test('the earlier occurrence is not itself flagged: checking it (with no earlier rows yet) yields no match', () => {
  const earlierRow = makeRow({ phone: '+2348000000001' })
  // At the point the earlier row is checked, no rows have been seen yet — it is always the
  // first sighting, never a duplicate of something still to come.
  assert.equal(findDuplicate(earlierRow, emptyExisting, [], 'NG'), null)
})

test('matches against an existing record report side "existing" with its id and a "Matches <name> · <phone>" label, phone in the workshop\u2019s local format', () => {
  const row = makeRow({ phone: '+2348000000001' })
  const existing: ExistingRecordsIndex = {
    customers: [{ id: 'cust-1', full_name: 'Adeola Fagbenle', phone_e164: '+2348000000001' }],
    vehicles: [],
  }
  const viaExisting = findDuplicate(row, existing, [], 'NG')
  assert.deepEqual(viaExisting, {
    field: 'phone',
    side: 'existing',
    existingId: 'cust-1',
    fileRowNumber: null,
    label: 'Matches Adeola Fagbenle \u00b7 0800 000 0001',
    differentPhoneFromOwner: false,
  })
})

test('a plate/VIN match against an existing vehicle names the vehicle and its owner, with the owner\u2019s phone in local format', () => {
  const row = makeRow({ plate: 'ABC123XY', phone: '+2348000000101' })
  const existing: ExistingRecordsIndex = {
    customers: [],
    vehicles: [{ id: 'veh-1', plate_normalised: 'ABC123XY', vin: null, make: 'Demo', model: 'Saloon', owner_name: 'Chinedu Okonkwo', owner_phone: '+2348000000101' }],
  }
  const match = findDuplicate(row, existing, [], 'NG')
  assert.equal(match?.label, 'Matches Demo Saloon \u00b7 owner Chinedu Okonkwo \u00b7 0800 000 0101')
  assert.equal(match?.differentPhoneFromOwner, false)
})

test('a plate/VIN match whose row phone differs from the existing vehicle\u2019s owner is flagged differentPhoneFromOwner', () => {
  const row = makeRow({ plate: 'ABC123XY', phone: '+2348000000917' })
  const existing: ExistingRecordsIndex = {
    customers: [],
    vehicles: [{ id: 'veh-1', plate_normalised: 'ABC123XY', vin: null, make: 'Demo', model: 'Saloon', owner_name: 'Adeola Fagbenle', owner_phone: '+2348000000101' }],
  }
  const match = findDuplicate(row, existing, [], 'NG')
  assert.equal(match?.differentPhoneFromOwner, true)
})

test('a plate/VIN match with no phone on the row at all is not flagged differentPhoneFromOwner (nothing to compare)', () => {
  const row = makeRow({ plate: 'ABC123XY', phone: '' })
  const existing: ExistingRecordsIndex = {
    customers: [],
    vehicles: [{ id: 'veh-1', plate_normalised: 'ABC123XY', vin: null, make: 'Demo', model: 'Saloon', owner_name: 'Adeola Fagbenle', owner_phone: '+2348000000101' }],
  }
  const match = findDuplicate(row, existing, [], 'NG')
  assert.equal(match?.differentPhoneFromOwner, false)
})

test('a match against an earlier file row reports side "file", no existingId, and a "Same <field> as row N" label', () => {
  const earlierRow = makeRow({ phone: '+2348000000001' })
  const laterRow = makeRow({ phone: '+2348000000001' })
  const match = findDuplicate(laterRow, emptyExisting, [{ rowNumber: 3, row: earlierRow }], 'NG')
  assert.deepEqual(match, { field: 'phone', side: 'file', existingId: null, fileRowNumber: 3, label: 'Same phone as row 3', differentPhoneFromOwner: false })
})

test('no shared field at all yields no match', () => {
  const row = makeRow({ phone: '+2348000000001', plate: 'AAA111AA', vin: 'VIN1' })
  const other: InFileRow = { rowNumber: 1, row: makeRow({ phone: '+2348000000002', plate: 'BBB222BB', vin: 'VIN2' }) }
  assert.equal(findDuplicate(row, emptyExisting, [other], 'NG'), null)
})

// Checkpoint G Chrome-check fix: a plate/VIN match resolved as "Link to existing" must reuse the
// existing vehicle and its current owner — creating no new customer and no new vehicle — and
// write only the row's service history/odometer reading to that vehicle. Also proves the
// invariant that no import ever creates a customer with zero vehicles (the orphan-customer bug).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fetchExistingRecords, importOneRow, summariseOutcomes } from '../src/importRows.ts'
import { findDuplicate } from '../src/lib/findDuplicate.ts'
import { validateRow } from '../src/lib/validateRow.ts'
import { Cleanup, makeCustomer, makeVehicle, makeWorkshop, serviceClient, signUpUser } from './helpers.ts'

const FIXED_TODAY = new Date('2025-12-01T00:00:00Z')

test('a plate match resolved as "Link to existing" writes service history to the existing vehicle, creating no new customer or vehicle', async () => {
  const cleanup = new Cleanup()
  const svc = serviceClient()
  try {
    const adviser = await signUpUser('import-link-vehicle-adviser')
    cleanup.trackUser(adviser.id)
    const workshopId = await makeWorkshop(adviser, cleanup, 'Import Link Vehicle Workshop')

    const customerId = await makeCustomer(adviser, cleanup, workshopId, { full_name: 'Adeola Fagbenle', phone_e164: '+2348000000101' })
    const vehicleId = await makeVehicle(adviser, cleanup, workshopId, customerId, { plate_normalised: 'DEM101AA', make: 'Demo', model: 'Saloon' })

    const { existing, error: fetchError } = await fetchExistingRecords(adviser.client, workshopId)
    assert.equal(fetchError, null)

    // The Chrome-check's own row: a new phone, the existing plate.
    const record = {
      'customer name': 'Existing Plate', phone: '0800 000 0917', whatsapp: '', email: '',
      plate: 'DEM 101 AA', VIN: '', make: '', model: '', year: '',
      'vehicle use': 'private', 'last service date': '15/11/2025', 'last service mileage': '52000',
      'service type': 'Oil change', 'interval days': '', 'interval km': '', consent: '',
    }
    const result = validateRow(record, FIXED_TODAY)
    assert.equal(result.ok, true)
    if (!result.ok) return

    const match = findDuplicate(result.row, existing, [], 'NG')
    assert.equal(match?.field, 'plate')
    assert.equal(match?.side, 'existing')
    assert.equal(match?.existingId, vehicleId)
    assert.equal(match?.differentPhoneFromOwner, true, 'the row\u2019s phone differs from the owner\u2019s, so the preview must warn before linking')

    const outcome = await importOneRow(adviser.client, workshopId, result.row, 'link', null, match!.existingId)
    assert.equal(outcome.kind, 'linked-to-vehicle')
    if (outcome.kind === 'linked-to-vehicle') {
      assert.equal(outcome.vehicleId, vehicleId)
      const { data: records } = await svc.from('service_records').select('id').eq('vehicle_id', vehicleId)
      for (const r of records ?? []) cleanup.trackServiceRecord((r as { id: string }).id)
      assert.equal((records ?? []).length, 1, 'the row\u2019s service history must be written to the existing vehicle')
    }

    // No new customer named "Existing Plate" exists anywhere in this workshop.
    const { data: newCustomers } = await svc.from('customers').select('id').eq('workshop_id', workshopId).eq('full_name', 'Existing Plate')
    assert.equal((newCustomers ?? []).length, 0, 'Link to existing for a plate match must not create a new customer')

    // The existing customer (Adeola) and vehicle are both unchanged: still exactly one of each
    // for this workshop, same ids as before.
    const { data: allCustomers } = await svc.from('customers').select('id').eq('workshop_id', workshopId)
    assert.equal((allCustomers ?? []).length, 1)
    const { data: allVehicles } = await svc.from('vehicles').select('id').eq('workshop_id', workshopId)
    assert.equal((allVehicles ?? []).length, 1)

    const counts = summariseOutcomes([outcome])
    assert.equal(counts.linkedToVehicle, 1)
    assert.equal(counts.imported, 0)
  } finally {
    await cleanup.run()
  }
})

test('invariant: no CSV import ever leaves a customer with zero vehicles', async () => {
  const cleanup = new Cleanup()
  const svc = serviceClient()
  try {
    const adviser = await signUpUser('import-no-orphan-adviser')
    cleanup.trackUser(adviser.id)
    const workshopId = await makeWorkshop(adviser, cleanup, 'Import No Orphan Workshop')

    const customerId = await makeCustomer(adviser, cleanup, workshopId, { full_name: 'Existing Owner', phone_e164: '+2348000000202' })
    const vehicleId = await makeVehicle(adviser, cleanup, workshopId, customerId, { plate_normalised: 'DEM202BB' })

    const { existing } = await fetchExistingRecords(adviser.client, workshopId)

    const records = [
      // A fresh row: imports its own new customer + vehicle.
      { 'customer name': 'Brand New Customer', phone: '0800 000 0303', whatsapp: '', email: '', plate: 'DEM 303 CC', VIN: '', make: '', model: '', year: '', 'vehicle use': 'private', 'last service date': '', 'last service mileage': '', 'service type': '', 'interval days': '', 'interval km': '', consent: '' },
      // A plate match: linked, must create nothing.
      { 'customer name': 'Someone Else', phone: '0800 000 0404', whatsapp: '', email: '', plate: 'DEM 202 BB', VIN: '', make: '', model: '', year: '', 'vehicle use': 'private', 'last service date': '', 'last service mileage': '', 'service type': '', 'interval days': '', 'interval km': '', consent: '' },
    ]
    const results = records.map((r) => validateRow(r, FIXED_TODAY))
    assert.ok(results.every((r) => r.ok))

    const seen: { rowNumber: number; row: (typeof results)[number] extends { ok: true; row: infer R } ? R : never }[] = []
    for (const [i, result] of results.entries()) {
      if (!result.ok) continue
      const match = findDuplicate(result.row, existing, seen, 'NG')
      const isVehicleMatch = match?.field === 'plate' || match?.field === 'vin'
      const linkedVehicleId = match?.side === 'existing' && isVehicleMatch ? match.existingId : null
      const outcome = await importOneRow(adviser.client, workshopId, result.row, linkedVehicleId ? 'link' : 'none', null, linkedVehicleId)
      if (outcome.kind === 'imported' || outcome.kind === 'imported-service-error') {
        cleanup.trackCustomer(outcome.customerId)
        cleanup.trackVehicle(outcome.vehicleId)
      }
      seen.push({ rowNumber: i + 1, row: result.row })
    }

    // Every customer in this workshop has at least one vehicle.
    const { data: allCustomers } = await svc.from('customers').select('id').eq('workshop_id', workshopId)
    for (const c of allCustomers ?? []) {
      const { data: vehiclesForCustomer } = await svc.from('vehicles').select('id').eq('customer_id', (c as { id: string }).id)
      assert.ok((vehiclesForCustomer ?? []).length > 0, `customer ${(c as { id: string }).id} has no vehicles`)
    }

    // Exactly one new customer (Brand New Customer) and the original owner; the plate-matched
    // row created no second customer for "Someone Else".
    assert.equal((allCustomers ?? []).length, 2)
    const vehicleIdsForOriginal = await svc.from('vehicles').select('id').eq('customer_id', customerId)
    assert.equal((vehicleIdsForOriginal.data ?? []).length, 1, 'the original vehicle must still be the only one under its owner')
    void vehicleId
  } finally {
    await cleanup.run()
  }
})

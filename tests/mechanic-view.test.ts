// Task 13.1: exhaustive query-shape test (Requirement 8.3, 12.7). Scans src/mechanicView.ts's own
// source for every .select(...) and .insert(...) call and asserts none names a customer field, a
// consent field, or a cost field. This is exhaustive over the file's actual queries, not a
// generative property, because the design calls for inspecting every query the view's code
// issues, not generating hypothetical ones.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MechanicView } from '../src/components/MechanicView.tsx'
import {
  addMechanicReading, listMechanicServiceRecords, listMechanicVehicles, validateMechanicReading,
} from '../src/mechanicView.ts'
import { Cleanup, makeWorkshop, serviceClient, signUpUser } from './helpers.ts'

const FORBIDDEN_TERMS = [
  'customers.', 'consents.', 'service_costs.', 'labour_cost', 'total_cost', 'invoice_reference',
  "from('customers')", "from('consents')", "from('service_costs')",
  'full_name', 'phone_e164', 'whatsapp_e164', // customer fields, even unqualified
]

test('Property/exhaustive: no query string in mechanicView.ts names a customer field, a consent field, or a cost field', () => {
  const source = readFileSync(new URL('../src/mechanicView.ts', import.meta.url), 'utf8')
  const calls = [...source.matchAll(/\.(select|insert)\(([^)]*)\)/gs)].map((m) => m[0])
  assert.ok(calls.length >= 3, 'expected at least the select/select/insert calls this file is known to make')
  for (const call of calls) {
    for (const term of FORBIDDEN_TERMS) {
      assert.doesNotMatch(call, new RegExp(term.replace(/[.()]/g, '\\$&')), `query "${call}" must not reference "${term}"`)
    }
  }
})

test('listMechanicVehicles selects exactly the design\u2019s query shape (id, make, model, year, plate_normalised, current_mileage, vehicle_use)', () => {
  const source = readFileSync(new URL('../src/mechanicView.ts', import.meta.url), 'utf8')
  assert.match(source, /\.select\('id, make, model, year, plate_normalised, current_mileage, vehicle_use'\)/)
})

test('listMechanicServiceRecords selects exactly the design\u2019s query shape (id, vehicle_id, last_service_date, next_due_date, next_due_mileage, status, service_type)', () => {
  const source = readFileSync(new URL('../src/mechanicView.ts', import.meta.url), 'utf8')
  assert.match(source, /\.select\('id, vehicle_id, last_service_date, next_due_date, next_due_mileage, status, service_type'\)/)
})

// ---- Presentational: no customer name, phone, consent status or cost value ever rendered ----

test('rendering never shows a customer name, phone, consent status or cost value (the data given never includes them)', () => {
  const html = renderToStaticMarkup(
    createElement(MechanicView, {
      vehicles: [{ id: 'v1', make: 'Vehicle', model: 'One', year: 2020, plate_normalised: 'DEM101AA', current_mileage: 50000, vehicle_use: 'private' }],
      selectedVehicleId: 'v1',
      records: [{ id: 'r1', vehicle_id: 'v1', last_service_date: '2026-01-01', next_due_date: '2026-04-01', status: 'completed', service_type: 'Oil change' }],
    }),
  )
  for (const forbidden of ['+234', 'Customer', 'customer', 'given', 'withdrawn', '\u20a6', 'cost', 'invoice']) {
    assert.ok(!html.includes(forbidden), `rendered output must not contain "${forbidden}"`)
  }
  assert.match(html, /DEM101AA/)
  assert.match(html, /Oil change/)
})

test('validateMechanicReading rejects blank/negative input before any network call', () => {
  assert.match(validateMechanicReading('')!, /mileage/)
  assert.match(validateMechanicReading('-5')!, /mileage/)
  assert.equal(validateMechanicReading('50000'), null)
})

// ---- Local_Stack-backed: a seeded mechanic sees the restricted shape, and can add a reading ----

test('a mechanic can list vehicles and service records via these functions, and add an odometer reading tagged source=staff', async () => {
  const cleanup = new Cleanup()
  try {
    const owner = await signUpUser('mech-view-owner')
    cleanup.trackUser(owner.id)
    const workshopId = await makeWorkshop(owner, cleanup, 'Mechanic View Workshop')
    const mechanic = await signUpUser('mech-view-mechanic')
    cleanup.trackUser(mechanic.id)
    const svc = serviceClient()
    const { error: memberErr } = await svc.from('workshop_members').insert({ workshop_id: workshopId, user_id: mechanic.id, role: 'mechanic' })
    assert.equal(memberErr, null)

    const { data: customer } = await svc.from('customers').insert({ workshop_id: workshopId, full_name: 'Test Customer' }).select('id').single()
    const customerId = (customer as { id: string }).id
    cleanup.trackCustomer(customerId)
    const { data: vehicle } = await svc.from('vehicles').insert({ workshop_id: workshopId, customer_id: customerId, make: 'Vehicle', model: 'One' }).select('id').single()
    const vehicleId = (vehicle as { id: string }).id
    cleanup.trackVehicle(vehicleId)

    const vehicles = await listMechanicVehicles(mechanic.client, workshopId)
    assert.equal(vehicles.error, null)
    assert.ok(vehicles.vehicles.some((v) => v.id === vehicleId))

    const records = await listMechanicServiceRecords(mechanic.client, vehicleId)
    assert.equal(records.error, null)

    const add = await addMechanicReading(mechanic.client, workshopId, vehicleId, '12345')
    assert.equal(add.error, null)
    const reading = await svc.from('odometer_readings').select('reading_km, source').eq('vehicle_id', vehicleId).eq('source', 'staff').single()
    assert.equal(reading.data?.reading_km, 12345)
    assert.equal(reading.data?.source, 'staff')
  } finally {
    await cleanup.run()
  }
})

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { VehiclesListView } from '../src/components/Vehicles.tsx'
import { listServiceHistory, submitServiceRecord, defaultServiceRecordInput } from '../src/serviceRecords.ts'
import { Cleanup, makeWorkshop, serviceClient, signUpUser } from './helpers.ts'

test('VehiclesListView shows per-vehicle service history (latest first) with next due date/mileage, when given', () => {
  const vehicles = [{ id: 'v1', customer_id: 'c1', make: 'Vehicle', model: 'One', plate_normalised: 'DEM101AA', vehicle_use: 'private', current_mileage: 51000 }]
  const historyByVehicle = {
    v1: [
      { id: 'r2', service_type: 'Tyre rotation', last_service_date: '2026-06-01', last_service_mileage: 48000, next_due_date: '2026-09-01', next_due_mileage: 51000, status: 'completed' },
      { id: 'r1', service_type: 'Oil change', last_service_date: '2026-01-01', last_service_mileage: 45000, next_due_date: '2026-04-01', next_due_mileage: 48000, status: 'completed' },
    ],
  }
  const html = renderToStaticMarkup(createElement(VehiclesListView, { vehicles, historyByVehicle }))
  // Latest first: Tyre rotation (June) appears before Oil change (January) in the rendered order.
  assert.ok(html.indexOf('Tyre rotation') < html.indexOf('Oil change'))
  // Spec 4a shared date formatter: three-letter months everywhere ("Sep", never "Sept").
  assert.match(html, /Next due: 1 Sep 2026 or 51,000 km/)
})

test('VehiclesListView shows "No service history yet." for a vehicle with an empty history entry', () => {
  const vehicles = [{ id: 'v1', customer_id: 'c1', make: null, model: null, plate_normalised: null, vehicle_use: null, current_mileage: null }]
  const html = renderToStaticMarkup(createElement(VehiclesListView, { vehicles, historyByVehicle: { v1: [] } }))
  assert.match(html, /No service history yet\./)
})

test('listServiceHistory returns rows latest first, with next_due_date/next_due_mileage from the generated columns', async () => {
  const cleanup = new Cleanup()
  try {
    const owner = await signUpUser('veh-history-owner')
    cleanup.trackUser(owner.id)
    const workshopId = await makeWorkshop(owner, cleanup, 'Vehicle History Workshop')
    const svc = serviceClient()
    const { data: customer } = await svc.from('customers').insert({ workshop_id: workshopId, full_name: 'Test Customer' }).select('id').single()
    const customerId = (customer as { id: string }).id
    cleanup.trackCustomer(customerId)
    const { data: vehicle } = await svc.from('vehicles').insert({ workshop_id: workshopId, customer_id: customerId }).select('id').single()
    const vehicleId = (vehicle as { id: string }).id
    cleanup.trackVehicle(vehicleId)

    const first = await submitServiceRecord(owner.client, workshopId, vehicleId, {
      ...defaultServiceRecordInput(), serviceType: 'Oil change', lastServiceDate: '2026-01-01', lastServiceMileage: '45000',
    })
    cleanup.trackServiceRecord(first.result!.serviceRecordId)
    const second = await submitServiceRecord(owner.client, workshopId, vehicleId, {
      ...defaultServiceRecordInput(), serviceType: 'Tyre rotation', lastServiceDate: '2026-06-01', lastServiceMileage: '48000',
    })
    cleanup.trackServiceRecord(second.result!.serviceRecordId)

    const history = await listServiceHistory(owner.client, vehicleId)
    assert.equal(history.error, null)
    assert.equal(history.history.length, 2)
    assert.equal(history.history[0].service_type, 'Tyre rotation')
    assert.equal(history.history[0].next_due_date, '2026-08-30')
    assert.equal(history.history[0].next_due_mileage, 51000)
    assert.equal(history.history[1].service_type, 'Oil change')
  } finally {
    await cleanup.run()
  }
})

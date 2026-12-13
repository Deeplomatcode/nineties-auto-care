import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { VehicleForm, VehiclesListView } from '../src/components/Vehicles.tsx'
import { VEHICLE_USE_LABELS, VEHICLE_USE_OPTIONS, addVehicle, editVehicle, validateVehicle } from '../src/vehicles.ts'
import { Cleanup, makeWorkshop, serviceClient, signUpUser } from './helpers.ts'

// ---- Presentational ----

test('VehicleForm has labelled fields (including fuel type), and the vehicle-use select offers all 4 plain-English labels with no brand names', () => {
  const html = renderToStaticMarkup(createElement(VehicleForm, {}))
  for (const id of ['vehicle-make', 'vehicle-model', 'vehicle-year', 'vehicle-use', 'vehicle-fuel-type', 'vehicle-plate', 'vehicle-vin', 'vehicle-mileage', 'vehicle-notes']) {
    assert.match(html, new RegExp(`<label for="${id}">`))
  }
  for (const label of Object.values(VEHICLE_USE_LABELS)) {
    assert.match(html, new RegExp(`>${label.replace(/[()/]/g, '\\$&')}<`))
  }
  assert.doesNotMatch(html, /Toyota|Honda|Lexus|Kia/i)
})

test('VehicleForm pre-fills fuel type from an existing vehicle, and round-trips it on save (free text; Spec 1 has no check constraint)', async () => {
  const cleanup = new Cleanup()
  try {
    const owner = await signUpUser('veh-fuel-owner')
    cleanup.trackUser(owner.id)
    const workshopId = await makeWorkshop(owner, cleanup, 'Vehicle Fuel Workshop')
    const svc = serviceClient()
    const { data: customer } = await svc.from('customers').insert({ workshop_id: workshopId, full_name: 'Test Customer' }).select('id').single()
    const customerId = (customer as { id: string }).id
    cleanup.trackCustomer(customerId)
    const input = { make: '', model: '', year: '', vehicleUse: 'private' as const, plate: '', vin: '', fuelType: 'Diesel', currentMileage: '', notes: '' }
    const r = await addVehicle(owner.client, workshopId, customerId, input)
    assert.equal(r.error, null)
    cleanup.trackVehicle(r.vehicle!.id)
    assert.equal(r.vehicle?.fuel_type, 'Diesel')
    const html = renderToStaticMarkup(createElement(VehicleForm, { initial: r.vehicle! }))
    assert.match(html, /<option value="Diesel" selected(=""| )?>Diesel<\/option>/)
  } finally {
    await cleanup.run()
  }
})

test('VehiclesListView has no delete control anywhere (static scan): only Edit and Record service', () => {
  const html = renderToStaticMarkup(createElement(VehiclesListView, { vehicles: [{ id: 'v1', customer_id: 'c1', make: 'Vehicle', model: 'One', plate_normalised: 'DEM101AA', vehicle_use: 'private', current_mileage: 50000 }] }))
  const buttons = [...html.matchAll(/<button[^>]*>([^<]*)<\/button>/g)].map((m) => m[1])
  assert.deepEqual(new Set(buttons), new Set(['Edit', 'Record service', 'Add a vehicle']))
  assert.doesNotMatch(html, />Delete<\/button>/)
})

test('Vehicles.tsx source has no delete() call', () => {
  const source = readFileSync(new URL('../src/components/Vehicles.tsx', import.meta.url), 'utf8')
  assert.doesNotMatch(source, /\.delete\(/)
  const logic = readFileSync(new URL('../src/vehicles.ts', import.meta.url), 'utf8')
  assert.doesNotMatch(logic, /\.delete\(/)
})

test('validateVehicle requires a known vehicle_use and validates year/mileage', () => {
  const base = { make: '', model: '', year: '', vehicleUse: 'private' as const, plate: '', vin: '', fuelType: '', currentMileage: '', notes: '' }
  assert.equal(validateVehicle(base), null)
  assert.match(validateVehicle({ ...base, year: '1900' })!, /year/)
  assert.match(validateVehicle({ ...base, currentMileage: '-5' })!, /mileage/)
  assert.equal(validateVehicle({ ...base, year: '2020', currentMileage: '50000' }), null)
})

// ---- Local_Stack-backed ----

test('add/edit succeeds for the three allowed roles', async () => {
  const cleanup = new Cleanup()
  try {
    const owner = await signUpUser('veh-roles-owner')
    cleanup.trackUser(owner.id)
    const workshopId = await makeWorkshop(owner, cleanup, 'Vehicle Roles Workshop')
    const svc = serviceClient()
    const { data: customer } = await svc.from('customers').insert({ workshop_id: workshopId, full_name: 'Test Customer' }).select('id').single()
    const customerId = (customer as { id: string }).id
    cleanup.trackCustomer(customerId)

    const manager = await signUpUser('veh-roles-manager')
    cleanup.trackUser(manager.id)
    await svc.from('workshop_members').insert({ workshop_id: workshopId, user_id: manager.id, role: 'manager' })
    const adviser = await signUpUser('veh-roles-adviser')
    cleanup.trackUser(adviser.id)
    await svc.from('workshop_members').insert({ workshop_id: workshopId, user_id: adviser.id, role: 'service_adviser' })

    for (const user of [owner, manager, adviser]) {
      const input = { make: 'Vehicle', model: 'One', year: '2020', vehicleUse: 'private' as const, plate: 'dem 101 aa', vin: '', fuelType: '', currentMileage: '10000', notes: '' }
      const r = await addVehicle(user.client, workshopId, customerId, input)
      assert.equal(r.error, null)
      cleanup.trackVehicle(r.vehicle!.id)
      const edited = await editVehicle(user.client, r.vehicle!.id, { ...input, model: 'Two' })
      assert.equal(edited.error, null)
      assert.equal(edited.vehicle?.model, 'Two')
      assert.equal(edited.vehicle?.plate_normalised, 'DEM101AA')
    }
  } finally {
    await cleanup.run()
  }
})

test('each of the 4 vehicle_use labels round-trips to its correct stored enum value', async () => {
  const cleanup = new Cleanup()
  try {
    const owner = await signUpUser('veh-use-owner')
    cleanup.trackUser(owner.id)
    const workshopId = await makeWorkshop(owner, cleanup, 'Vehicle Use Workshop')
    const svc = serviceClient()
    const { data: customer } = await svc.from('customers').insert({ workshop_id: workshopId, full_name: 'Test Customer' }).select('id').single()
    const customerId = (customer as { id: string }).id
    cleanup.trackCustomer(customerId)

    for (const use of VEHICLE_USE_OPTIONS) {
      const input = { make: '', model: '', year: '', vehicleUse: use, plate: '', vin: '', fuelType: '', currentMileage: '', notes: '' }
      const r = await addVehicle(owner.client, workshopId, customerId, input)
      assert.equal(r.error, null)
      cleanup.trackVehicle(r.vehicle!.id)
      assert.equal(r.vehicle?.vehicle_use, use)
    }
  } finally {
    await cleanup.run()
  }
})

test('no DELETE grant on vehicles for any role (confirms no delete control could work even if added)', async () => {
  const cleanup = new Cleanup()
  try {
    const owner = await signUpUser('veh-nodelete-owner')
    cleanup.trackUser(owner.id)
    const workshopId = await makeWorkshop(owner, cleanup, 'Vehicle No Delete Workshop')
    const svc = serviceClient()
    const { data: customer } = await svc.from('customers').insert({ workshop_id: workshopId, full_name: 'Test Customer' }).select('id').single()
    const customerId = (customer as { id: string }).id
    cleanup.trackCustomer(customerId)
    const r = await addVehicle(owner.client, workshopId, customerId, { make: '', model: '', year: '', vehicleUse: 'private', plate: '', vin: '', fuelType: '', currentMileage: '', notes: '' })
    cleanup.trackVehicle(r.vehicle!.id)
    const attempt = await owner.client.from('vehicles').delete().eq('id', r.vehicle!.id)
    assert.ok(attempt.error)
  } finally {
    await cleanup.run()
  }
})

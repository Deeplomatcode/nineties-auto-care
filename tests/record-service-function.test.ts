// record_service(...): atomic service save (migration 20261213090235_record_service_function.sql).
// SECURITY INVOKER: every RLS policy on service_records/service_costs/odometer_readings/vehicles
// applies to the caller exactly as it would for three separate client calls.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Cleanup, makeWorkshop, serviceClient, signUpUser } from './helpers.ts'

async function makeCustomerAndVehicle(cleanup: Cleanup, workshopId: string, currentMileage?: number) {
  const svc = serviceClient()
  const { data: customer } = await svc.from('customers').insert({ workshop_id: workshopId, full_name: 'Test Customer' }).select('id').single()
  const customerId = (customer as { id: string }).id
  cleanup.trackCustomer(customerId)
  const { data: vehicle } = await svc
    .from('vehicles')
    .insert({ workshop_id: workshopId, customer_id: customerId, ...(currentMileage !== undefined ? { current_mileage: currentMileage } : {}) })
    .select('id')
    .single()
  const vehicleId = (vehicle as { id: string }).id
  cleanup.trackVehicle(vehicleId)
  return vehicleId
}

test('a forced failure in the cost insert leaves no service_records row (rollback)', async () => {
  const cleanup = new Cleanup()
  try {
    const owner = await signUpUser('record-svc-rollback-cost')
    cleanup.trackUser(owner.id)
    const workshopId = await makeWorkshop(owner, cleanup, 'Record Service Rollback Cost Workshop')
    const vehicleId = await makeCustomerAndVehicle(cleanup, workshopId)

    // labour_cost has a `>= 0` check constraint: a negative value fails the service_costs insert,
    // forcing a failure after the service_records insert has already happened inside the same
    // function call.
    const attempt = await owner.client.rpc('record_service', {
      p_workshop_id: workshopId,
      p_vehicle_id: vehicleId,
      p_service_type: 'Oil change',
      p_labour_cost: -500,
    })
    assert.ok(attempt.error, 'expected the RPC call to fail')

    const svc = serviceClient()
    const records = await svc.from('service_records').select('id').eq('vehicle_id', vehicleId)
    assert.deepEqual(records.data, [], 'no service_records row should exist after the rollback')
  } finally {
    await cleanup.run()
  }
})

test('a forced failure in the odometer insert leaves no service_records or service_costs row (rollback)', async () => {
  const cleanup = new Cleanup()
  try {
    const owner = await signUpUser('record-svc-rollback-odo')
    cleanup.trackUser(owner.id)
    const workshopId = await makeWorkshop(owner, cleanup, 'Record Service Rollback Odo Workshop')
    const vehicleId = await makeCustomerAndVehicle(cleanup, workshopId)

    // reading_km has a `not null check (reading_km >= 0)` constraint: a negative visit mileage
    // fails the odometer_readings insert, forcing a failure after service_records (and, since a
    // labour cost is also given here, service_costs) have already happened.
    const attempt = await owner.client.rpc('record_service', {
      p_workshop_id: workshopId,
      p_vehicle_id: vehicleId,
      p_service_type: 'Oil change',
      p_last_service_mileage: -100,
      p_labour_cost: 5000,
    })
    assert.ok(attempt.error, 'expected the RPC call to fail')

    const svc = serviceClient()
    const records = await svc.from('service_records').select('id').eq('vehicle_id', vehicleId)
    assert.deepEqual(records.data, [], 'no service_records row should exist after the rollback')
    const costs = await svc.from('service_costs').select('id').eq('workshop_id', workshopId)
    assert.deepEqual(costs.data, [], 'no service_costs row should exist after the rollback either')
  } finally {
    await cleanup.run()
  }
})

test('a mechanic calling record_service is rejected (no insert policy for mechanic on service_records)', async () => {
  const cleanup = new Cleanup()
  try {
    const owner = await signUpUser('record-svc-mechanic-owner')
    cleanup.trackUser(owner.id)
    const workshopId = await makeWorkshop(owner, cleanup, 'Record Service Mechanic Workshop')
    const vehicleId = await makeCustomerAndVehicle(cleanup, workshopId)

    const mechanic = await signUpUser('record-svc-mechanic')
    cleanup.trackUser(mechanic.id)
    const svc = serviceClient()
    await svc.from('workshop_members').insert({ workshop_id: workshopId, user_id: mechanic.id, role: 'mechanic' })

    const attempt = await mechanic.client.rpc('record_service', {
      p_workshop_id: workshopId,
      p_vehicle_id: vehicleId,
      p_service_type: 'Oil change',
    })
    assert.ok(attempt.error, 'expected a mechanic to be rejected')

    const records = await svc.from('service_records').select('id').eq('vehicle_id', vehicleId)
    assert.deepEqual(records.data, [])
  } finally {
    await cleanup.run()
  }
})

test('a caller from another workshop is rejected (workshop-membership check in every policy)', async () => {
  const cleanup = new Cleanup()
  try {
    const owner = await signUpUser('record-svc-isolation-owner')
    cleanup.trackUser(owner.id)
    const workshopId = await makeWorkshop(owner, cleanup, 'Record Service Isolation Workshop A')
    const vehicleId = await makeCustomerAndVehicle(cleanup, workshopId)

    const outsider = await signUpUser('record-svc-isolation-outsider')
    cleanup.trackUser(outsider.id)
    await makeWorkshop(outsider, cleanup, 'Record Service Isolation Workshop B')

    const attempt = await outsider.client.rpc('record_service', {
      p_workshop_id: workshopId,
      p_vehicle_id: vehicleId,
      p_service_type: 'Oil change',
    })
    assert.ok(attempt.error, 'expected a caller outside the workshop to be rejected')

    const svc = serviceClient()
    const records = await svc.from('service_records').select('id').eq('vehicle_id', vehicleId)
    assert.deepEqual(records.data, [])
  } finally {
    await cleanup.run()
  }
})

test('vehicles.current_mileage and mileage_updated_at are updated when the visit mileage is higher', async () => {
  const cleanup = new Cleanup()
  try {
    const owner = await signUpUser('record-svc-mileage-owner')
    cleanup.trackUser(owner.id)
    const workshopId = await makeWorkshop(owner, cleanup, 'Record Service Mileage Workshop')
    const vehicleId = await makeCustomerAndVehicle(cleanup, workshopId, 40000)

    const r = await owner.client.rpc('record_service', {
      p_workshop_id: workshopId,
      p_vehicle_id: vehicleId,
      p_service_type: 'Oil change',
      p_last_service_mileage: 45000,
    })
    assert.equal(r.error, null)
    cleanup.trackServiceRecord(r.data as unknown as string)

    const svc = serviceClient()
    const vehicle = await svc.from('vehicles').select('current_mileage, mileage_updated_at').eq('id', vehicleId).single()
    assert.equal(vehicle.data?.current_mileage, 45000)
    assert.ok(vehicle.data?.mileage_updated_at, 'mileage_updated_at should be set')
  } finally {
    await cleanup.run()
  }
})

test('vehicles.current_mileage is NOT moved backward by a lower visit mileage', async () => {
  const cleanup = new Cleanup()
  try {
    const owner = await signUpUser('record-svc-mileage-back-owner')
    cleanup.trackUser(owner.id)
    const workshopId = await makeWorkshop(owner, cleanup, 'Record Service Mileage Backward Workshop')
    const vehicleId = await makeCustomerAndVehicle(cleanup, workshopId, 50000)

    const r = await owner.client.rpc('record_service', {
      p_workshop_id: workshopId,
      p_vehicle_id: vehicleId,
      p_service_type: 'Oil change',
      p_last_service_mileage: 45000, // lower than current_mileage
    })
    assert.equal(r.error, null)
    cleanup.trackServiceRecord(r.data as unknown as string)

    const svc = serviceClient()
    const vehicle = await svc.from('vehicles').select('current_mileage').eq('id', vehicleId).single()
    assert.equal(vehicle.data?.current_mileage, 50000, 'current_mileage should stay at the higher, already-recorded value')

    // The reading itself is still recorded, even though it does not move current_mileage forward.
    const reading = await svc.from('odometer_readings').select('reading_km, source').eq('vehicle_id', vehicleId).eq('source', 'service_visit').single()
    assert.equal(reading.data?.reading_km, 45000)
  } finally {
    await cleanup.run()
  }
})

test('no cost given -> no service_costs row; no mileage given -> no odometer_readings row and vehicles.current_mileage untouched', async () => {
  const cleanup = new Cleanup()
  try {
    const owner = await signUpUser('record-svc-bare-owner')
    cleanup.trackUser(owner.id)
    const workshopId = await makeWorkshop(owner, cleanup, 'Record Service Bare Workshop')
    const vehicleId = await makeCustomerAndVehicle(cleanup, workshopId, 30000)

    const r = await owner.client.rpc('record_service', {
      p_workshop_id: workshopId,
      p_vehicle_id: vehicleId,
      p_service_type: 'Tyre rotation',
    })
    assert.equal(r.error, null)
    cleanup.trackServiceRecord(r.data as unknown as string)

    const svc = serviceClient()
    const costs = await svc.from('service_costs').select('id').eq('service_record_id', r.data as unknown as string)
    assert.deepEqual(costs.data, [])
    const readings = await svc.from('odometer_readings').select('id').eq('vehicle_id', vehicleId).eq('source', 'service_visit')
    assert.deepEqual(readings.data, [])
    const vehicle = await svc.from('vehicles').select('current_mileage').eq('id', vehicleId).single()
    assert.equal(vehicle.data?.current_mileage, 30000)
  } finally {
    await cleanup.run()
  }
})

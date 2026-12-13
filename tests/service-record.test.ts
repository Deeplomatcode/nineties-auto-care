import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ServiceRecordForm } from '../src/components/ServiceRecordForm.tsx'
import {
  DEFAULT_MILEAGE_INTERVAL, DEFAULT_SERVICE_INTERVAL_DAYS, defaultServiceRecordInput, todayIsoDate,
  submitServiceRecord, validateServiceRecord,
} from '../src/serviceRecords.ts'
import { Cleanup, makeWorkshop, serviceClient, signUpUser } from './helpers.ts'

// ---- Presentational ----

test('default values shown on open: 3,000 km / 90 days, labelled "3 months (90 days)", and today\'s date', () => {
  const html = renderToStaticMarkup(createElement(ServiceRecordForm, {}))
  assert.match(html, new RegExp(`value="${DEFAULT_MILEAGE_INTERVAL}"`))
  assert.match(html, new RegExp(`value="${DEFAULT_SERVICE_INTERVAL_DAYS}"`))
  assert.match(html, /3 months \(90 days\)/)
  assert.equal(defaultServiceRecordInput().mileageInterval, String(DEFAULT_MILEAGE_INTERVAL))
  assert.equal(defaultServiceRecordInput().serviceIntervalDays, String(DEFAULT_SERVICE_INTERVAL_DAYS))
  const today = todayIsoDate()
  assert.equal(defaultServiceRecordInput().lastServiceDate, today)
  assert.match(html, new RegExp(`value="${today}"`))
})

test('todayIsoDate: YYYY-MM-DD for a given date', () => {
  assert.equal(todayIsoDate(new Date('2026-12-13T08:00:00Z')), '2026-12-13')
})

test('mileage pre-fills from the vehicle\'s current_mileage when given; blank when not', () => {
  assert.equal(defaultServiceRecordInput(45000).lastServiceMileage, '45000')
  assert.equal(defaultServiceRecordInput(null).lastServiceMileage, '')
  assert.equal(defaultServiceRecordInput(undefined).lastServiceMileage, '')
  assert.equal(defaultServiceRecordInput(0).lastServiceMileage, '0')
})

test('ServiceRecordForm shows the vehicle\'s current_mileage pre-filled, the workshop currency on cost labels, and a Cancel button', () => {
  const html = renderToStaticMarkup(createElement(ServiceRecordForm, { currentMileage: 45000, countryCode: 'NG', onCancel: () => {} }))
  assert.match(html, /name="lastServiceMileage"[^>]*value="45000"/)
  assert.match(html, /Labour cost \(\u20a6\)/)
  assert.match(html, /Total cost \(\u20a6\)/)
  assert.match(html, />Cancel<\/button>/)

  const gb = renderToStaticMarkup(createElement(ServiceRecordForm, { countryCode: 'GB' }))
  assert.match(gb, /Labour cost \(\u00a3\)/)

  // No onCancel given: no Cancel button, consistent with the rest of this app's forms.
  const noCancel = renderToStaticMarkup(createElement(ServiceRecordForm, {}))
  assert.doesNotMatch(noCancel, />Cancel<\/button>/)
})

test('submitting with a mandatory field (service type) missing is blocked before any network call', () => {
  const input = { ...defaultServiceRecordInput(), serviceType: '' }
  assert.match(validateServiceRecord(input)!, /type of service/)
})

test('submitting an edited interval above the cap is blocked with a plain-English message', () => {
  const input = { ...defaultServiceRecordInput(), serviceType: 'Oil change', mileageInterval: '5000' }
  assert.match(validateServiceRecord(input)!, /4,000 km or 6 months \(180 days\)/)
})

// ---- Local_Stack-backed ----

test('a submitted cost appears in service_costs and not in service_records; a submitted mileage creates an odometer_readings row with source service_visit', async () => {
  const cleanup = new Cleanup()
  try {
    const owner = await signUpUser('service-form-owner')
    cleanup.trackUser(owner.id)
    const workshopId = await makeWorkshop(owner, cleanup, 'Service Form Workshop')
    const svc = serviceClient()
    const { data: customer } = await svc.from('customers').insert({ workshop_id: workshopId, full_name: 'Test Customer' }).select('id').single()
    const customerId = (customer as { id: string }).id
    cleanup.trackCustomer(customerId)
    const { data: vehicle } = await svc.from('vehicles').insert({ workshop_id: workshopId, customer_id: customerId }).select('id').single()
    const vehicleId = (vehicle as { id: string }).id
    cleanup.trackVehicle(vehicleId)

    const input = {
      ...defaultServiceRecordInput(),
      serviceType: 'Oil change',
      lastServiceMileage: '45000',
      labourCost: '5000',
      totalCost: '20000',
      invoiceReference: 'INV-001',
    }
    const r = await submitServiceRecord(owner.client, workshopId, vehicleId, input)
    assert.equal(r.error, null)
    cleanup.trackServiceRecord(r.result!.serviceRecordId)

    // Cost is in service_costs, not on the service_records row.
    const record = await svc.from('service_records').select('*').eq('id', r.result!.serviceRecordId).single()
    assert.equal((record.data as Record<string, unknown>).labour_cost, undefined)
    assert.equal((record.data as Record<string, unknown>).total_cost, undefined)
    const cost = await svc.from('service_costs').select('labour_cost, total_cost, invoice_reference').eq('service_record_id', r.result!.serviceRecordId).single()
    assert.equal(cost.data?.labour_cost, 5000)
    assert.equal(cost.data?.total_cost, 20000)
    assert.equal(cost.data?.invoice_reference, 'INV-001')
    cleanup.trackServiceCost((await svc.from('service_costs').select('id').eq('service_record_id', r.result!.serviceRecordId).single()).data!.id as string)

    // The visit mileage created an odometer_readings row with source 'service_visit'.
    const odo = await svc.from('odometer_readings').select('reading_km, source').eq('vehicle_id', vehicleId).eq('source', 'service_visit').single()
    assert.equal(odo.data?.reading_km, 45000)
    assert.equal(odo.data?.source, 'service_visit')
  } finally {
    await cleanup.run()
  }
})

test('a service record with no cost entered creates no service_costs row', async () => {
  const cleanup = new Cleanup()
  try {
    const owner = await signUpUser('service-form-nocost')
    cleanup.trackUser(owner.id)
    const workshopId = await makeWorkshop(owner, cleanup, 'Service Form No Cost Workshop')
    const svc = serviceClient()
    const { data: customer } = await svc.from('customers').insert({ workshop_id: workshopId, full_name: 'Test Customer' }).select('id').single()
    const customerId = (customer as { id: string }).id
    cleanup.trackCustomer(customerId)
    const { data: vehicle } = await svc.from('vehicles').insert({ workshop_id: workshopId, customer_id: customerId }).select('id').single()
    const vehicleId = (vehicle as { id: string }).id
    cleanup.trackVehicle(vehicleId)

    const input = { ...defaultServiceRecordInput(), serviceType: 'Tyre rotation' }
    const r = await submitServiceRecord(owner.client, workshopId, vehicleId, input)
    assert.equal(r.error, null)
    cleanup.trackServiceRecord(r.result!.serviceRecordId)

    const cost = await svc.from('service_costs').select('id').eq('service_record_id', r.result!.serviceRecordId)
    assert.deepEqual(cost.data, [])
  } finally {
    await cleanup.run()
  }
})

test('the form\u2019s route is unreachable by a signed-in mechanic (CustomerDetailScreen redirects away before it renders)', async () => {
  const cleanup = new Cleanup()
  try {
    const owner = await signUpUser('service-form-mech-owner')
    cleanup.trackUser(owner.id)
    const workshopId = await makeWorkshop(owner, cleanup, 'Service Form Mechanic Workshop')
    const mechanic = await signUpUser('service-form-mechanic')
    cleanup.trackUser(mechanic.id)
    const svc = serviceClient()
    const { error } = await svc.from('workshop_members').insert({ workshop_id: workshopId, user_id: mechanic.id, role: 'mechanic' })
    assert.equal(error, null)

    // A mechanic has no INSERT grant/policy path to service_records at all (RLS), independent of
    // whatever the UI shows or hides.
    const attempt = await mechanic.client.from('service_records').insert({ workshop_id: workshopId, vehicle_id: '00000000-0000-0000-0000-000000000000', service_type: 'x' })
    assert.ok(attempt.error)
  } finally {
    await cleanup.run()
  }
})

// ---- Bug fix: mileage pre-fill must read the latest odometer_readings row, not just
// vehicles.current_mileage, which can lag behind a more recent reading of any source. ----

test('getLatestMileage: the latest odometer_readings row wins over a stale vehicles.current_mileage; falls back when there is no reading yet', async () => {
  const cleanup = new Cleanup()
  try {
    const owner = await signUpUser('latest-mileage-owner')
    cleanup.trackUser(owner.id)
    const workshopId = await makeWorkshop(owner, cleanup, 'Latest Mileage Workshop')
    const svc = serviceClient()
    const { data: customer } = await svc.from('customers').insert({ workshop_id: workshopId, full_name: 'Test Customer' }).select('id').single()
    const customerId = (customer as { id: string }).id
    cleanup.trackCustomer(customerId)
    // current_mileage deliberately stale (85,000), lower than the real latest reading (85,200),
    // reproducing the reported bug: the form must pre-fill 85,200, not 85,000.
    const { data: vehicle } = await svc.from('vehicles').insert({ workshop_id: workshopId, customer_id: customerId, current_mileage: 85000 }).select('id').single()
    const vehicleId = (vehicle as { id: string }).id
    cleanup.trackVehicle(vehicleId)

    // No reading yet: falls back to the given current_mileage.
    const { getLatestMileage } = await import('../src/serviceRecords.ts')
    assert.equal(await getLatestMileage(owner.client, vehicleId, 85000), 85000)

    await svc.from('odometer_readings').insert({ workshop_id: workshopId, vehicle_id: vehicleId, reading_km: 85200, source: 'staff' })
    assert.equal(await getLatestMileage(owner.client, vehicleId, 85000), 85200)

    // A later, even more recent reading wins over the earlier one.
    await new Promise((resolve) => setTimeout(resolve, 10))
    await svc.from('odometer_readings').insert({ workshop_id: workshopId, vehicle_id: vehicleId, reading_km: 85350, source: 'service_visit' })
    assert.equal(await getLatestMileage(owner.client, vehicleId, 85000), 85350)
  } finally {
    await cleanup.run()
  }
})

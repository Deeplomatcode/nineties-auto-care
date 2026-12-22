// Spec 4b task 18.1 (Requirements 12.13 and 12.15): the nightly job never uses a voided reading, neither for
// km/day, nor for error_pct, nor as the earlier or later reading of a pair, nor as a vehicle's latest reading.
// Same setup as tests/nightly-job.integration.test.ts: the real steps run through runNightlyJob against the
// local stack, scoped to one workshop per test.
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
// @ts-expect-error plain .mjs module with JSDoc types only
import { runNightlyJob } from '../functions/daily-reminder-job/index.mjs'
import { Cleanup, makeCustomer, makeWorkshop, serviceClient, signUpUser, TEST_ENV } from './helpers.ts'
import { estimateErrorPct } from '../src/lib/estimateError.ts'

const DAY = 86_400_000
const svc = serviceClient()
const opts = { skip: TEST_ENV !== 'local' ? 'local stack only' : false }
const iso = (ms: number) => new Date(ms).toISOString()
const dateIn = (offset: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos' }).format(new Date(Date.now() + offset * DAY))
const noReset = async () => undefined
const VOID_REASON = 'Wrong figure typed in by mistake (job test)' // 3 to 200 characters

async function newWorkshop(cleanup: Cleanup, label: string) {
  const owner = await signUpUser(label)
  cleanup.trackUser(owner.id)
  const workshopId = await makeWorkshop(owner, cleanup, `Void Job Test ${label}`)
  return { owner, workshopId }
}
async function newConsentedCustomer(cleanup: Cleanup, ws: { owner: Awaited<ReturnType<typeof signUpUser>>; workshopId: string }) {
  const id = await makeCustomer(ws.owner, cleanup, ws.workshopId, { full_name: 'Void Job Customer' })
  const r = await svc.from('consents').insert({ workshop_id: ws.workshopId, customer_id: id, channel: 'whatsapp', purpose: 'service_reminders', status: 'given', captured_by: 'system', source: 'job-test' })
  assert.equal(r.error, null, r.error?.message)
  return id
}
async function newVehicle(cleanup: Cleanup, workshopId: string, customerId: string) {
  const r = await svc.from('vehicles').insert({
    workshop_id: workshopId, customer_id: customerId, make: 'Demo', model: 'Saloon', vehicle_use: 'private', km_per_day: 10, km_per_day_source: 'default',
  }).select('id').single()
  assert.equal(r.error, null, r.error?.message)
  const id = (r.data as { id: string }).id
  cleanup.trackVehicle(id)
  return id
}
async function newReading(workshopId: string, vehicleId: string, km: number, readAt: number) {
  const r = await svc.from('odometer_readings').insert({
    workshop_id: workshopId, vehicle_id: vehicleId, reading_km: km, read_at: iso(readAt), source: 'staff', confirmed_by: 'job-test',
  }).select('id').single()
  assert.equal(r.error, null, r.error?.message)
  return (r.data as { id: string }).id
}
/** A void sets voided_by and void_reason; the database sets voided_at. */
async function voidReading(id: string) {
  const r = await svc.from('odometer_readings').update({ voided_by: 'job-test', void_reason: VOID_REASON }).eq('id', id)
  assert.equal(r.error, null, r.error?.message)
  const row = await svc.from('odometer_readings').select('voided_at').eq('id', id).single()
  assert.notEqual((row.data as { voided_at: string | null }).voided_at, null, 'the database must have set voided_at')
}
async function readingRow(id: string) {
  const r = await svc.from('odometer_readings').select('*').eq('id', id).single()
  assert.equal(r.error, null, r.error?.message)
  return r.data as Record<string, unknown>
}
async function vehicleRow(id: string) {
  const r = await svc.from('vehicles').select('*').eq('id', id).single()
  assert.equal(r.error, null, r.error?.message)
  return r.data as Record<string, unknown>
}
async function runJob(workshopId: string) {
  const log = console.log, err = console.error, warn = console.warn
  console.log = () => {}; console.error = () => {}; console.warn = () => {}
  try { return await runNightlyJob(svc, 'preview', { workshopIds: [workshopId], steps: { runDemoReset: noReset } }) } finally { console.log = log; console.error = err; console.warn = warn }
}
async function finish(cleanup: Cleanup, workshopId: string) {
  await svc.from('reminders').delete().eq('workshop_id', workshopId)
  await cleanup.run()
}

describe('nightly job ignores voided readings (local stack)', opts, () => {
  it('a voided reading in the middle is never a pair member, and km/day and error_pct match a vehicle that never had it', async () => {
    const cleanup = new Cleanup()
    const ws = await newWorkshop(cleanup, 'middle')
    try {
      const customer = await newConsentedCustomer(cleanup, ws)
      const t0 = Date.now()
      const withVoid = await newVehicle(cleanup, ws.workshopId, customer)
      const control = await newVehicle(cleanup, ws.workshopId, customer)
      const a1 = await newReading(ws.workshopId, withVoid, 10_000, t0 - 60 * DAY)
      const bad = await newReading(ws.workshopId, withVoid, 19_000, t0 - 30 * DAY) // a wrong, much too high figure
      const a3 = await newReading(ws.workshopId, withVoid, 11_200, t0)
      await voidReading(bad)
      const c1 = await newReading(ws.workshopId, control, 10_000, t0 - 60 * DAY)
      const c3 = await newReading(ws.workshopId, control, 11_200, t0)
      await runJob(ws.workshopId)

      const pair = estimateErrorPct({ readingKm: 10_000, readAt: iso(t0 - 60 * DAY) }, { readingKm: 11_200, readAt: iso(t0) }, 10) as number
      assert.ok(Math.abs(pair) > 1, 'the scenario must give a measurable error')
      const later = await readingRow(a3)
      assert.ok(Math.abs(Number(later.error_pct) - pair) < 1e-3, `the later reading pairs with the earlier active one (expected ${pair}, got ${later.error_pct})`)
      assert.equal((await readingRow(bad)).error_pct, null, 'a voided reading never gets an error_pct')
      assert.equal((await readingRow(a1)).error_pct, null)
      assert.equal(Number((await readingRow(c3)).error_pct), Number(later.error_pct), 'same error_pct as the vehicle without the voided reading')
      assert.equal((await readingRow(c1)).error_pct, null)

      const v = await vehicleRow(withVoid)
      const c = await vehicleRow(control)
      assert.equal(Number(v.km_per_day), 20, 'km/day is 1,200 km over 60 days')
      assert.equal(v.km_per_day_source, 'own_history')
      assert.equal(Number(v.km_per_day), Number(c.km_per_day))
      assert.equal(v.km_per_day_source, c.km_per_day_source)
    } finally {
      await finish(cleanup, ws.workshopId)
    }
  })

  it('a voided earliest reading is not the earlier reading of a pair', async () => {
    const cleanup = new Cleanup()
    const ws = await newWorkshop(cleanup, 'earliest')
    try {
      const customer = await newConsentedCustomer(cleanup, ws)
      const t0 = Date.now()
      const vehicle = await newVehicle(cleanup, ws.workshopId, customer)
      const bad = await newReading(ws.workshopId, vehicle, 2_000, t0 - 60 * DAY)
      const first = await newReading(ws.workshopId, vehicle, 10_000, t0 - 30 * DAY)
      const second = await newReading(ws.workshopId, vehicle, 10_600, t0)
      await voidReading(bad)
      await runJob(ws.workshopId)
      assert.equal((await readingRow(first)).error_pct, null, 'the first active reading has no earlier active reading, so it gets no error_pct')
      assert.equal((await readingRow(bad)).error_pct, null)
      const expected = estimateErrorPct({ readingKm: 10_000, readAt: iso(t0 - 30 * DAY) }, { readingKm: 10_600, readAt: iso(t0) }, 10) as number
      assert.ok(Math.abs(Number((await readingRow(second)).error_pct) - expected) < 1e-3)
      assert.equal(Number((await vehicleRow(vehicle)).km_per_day), 20)
    } finally {
      await finish(cleanup, ws.workshopId)
    }
  })

  it('a voided latest reading is not used to estimate mileage when creating reminders', async () => {
    const cleanup = new Cleanup()
    const ws = await newWorkshop(cleanup, 'reminder')
    try {
      const customer = await newConsentedCustomer(cleanup, ws)
      const t0 = Date.now()
      const vehicle = await newVehicle(cleanup, ws.workshopId, customer)
      await newReading(ws.workshopId, vehicle, 10_000, t0 - 5 * DAY)
      const bad = await newReading(ws.workshopId, vehicle, 19_990, t0) // would put the car almost at its 20,000 km due point
      await voidReading(bad)
      const rec = await svc.from('service_records').insert({
        workshop_id: ws.workshopId, vehicle_id: vehicle, service_type: 'oil change', status: 'completed',
        last_service_date: dateIn(-100), service_interval_days: 300, last_service_mileage: 0, mileage_interval: 20_000, // next_due_mileage is generated: 20,000
      }).select('id').single()
      assert.equal(rec.error, null, rec.error?.message)
      cleanup.trackServiceRecord((rec.data as { id: string }).id)
      await runJob(ws.workshopId)
      const reminders = await svc.from('reminders').select('id').eq('workshop_id', ws.workshopId)
      assert.equal(reminders.error, null, reminders.error?.message)
      assert.equal(reminders.data?.length, 0, 'the voided 19,990 km figure must not make this car look due')
    } finally {
      await finish(cleanup, ws.workshopId)
    }
  })
})

// Spec 3 tasks 14.1 to 14.5 and the failure rule: the real steps 2 to 4 (functions/daily-reminder-job/steps.mjs)
// run through runNightlyJob against the local stack. Each test builds its own workshop and scopes the job
// to it (options.workshopIds), so no other local data gets reminders or km/day changes.
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
// @ts-expect-error plain .mjs module with JSDoc types only
import { runNightlyJob } from '../functions/daily-reminder-job/index.mjs'
import { alwaysLocalQuery, Cleanup, makeCustomer, makeWorkshop, serviceClient, signUpUser, TEST_ENV } from './helpers.ts'
import { estimateErrorPct } from '../src/lib/estimateError.ts'
const DAY = 86_400_000
const svc = serviceClient()
const opts = { skip: TEST_ENV !== 'local' ? 'local stack only' : false }
/** Calendar date (Africa/Lagos) `offset` days from now, the zone the job reads "today" in. */
const dateIn = (offset: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos' }).format(new Date(Date.now() + offset * DAY))
const noReset = async () => undefined

async function newWorkshop(cleanup: Cleanup, label: string) {
  const owner = await signUpUser(label)
  cleanup.trackUser(owner.id)
  const workshopId = await makeWorkshop(owner, cleanup, `Job Test ${label}`)
  return { owner, workshopId }
}
async function newCustomer(cleanup: Cleanup, ctx: { owner: Awaited<ReturnType<typeof signUpUser>>; workshopId: string }, consent: 'given' | 'withdrawn' | 'none' | 'split') {
  const id = await makeCustomer(ctx.owner, cleanup, ctx.workshopId, { full_name: `Job Customer ${consent}` })
  const add = async (status: string) => {
    const r = await svc.from('consents').insert({ workshop_id: ctx.workshopId, customer_id: id, channel: 'whatsapp', purpose: 'service_reminders', status, captured_by: 'system', source: 'job-test' })
    assert.equal(r.error, null, r.error?.message)
  }
  if (consent !== 'none') await add('given')
  if (consent === 'withdrawn' || consent === 'split') await add('withdrawn')
  if (consent === 'split') {
    // withdrawn on WhatsApp, still given on SMS
    const r = await svc.from('consents').insert({ workshop_id: ctx.workshopId, customer_id: id, channel: 'sms', purpose: 'service_reminders', status: 'given', captured_by: 'system', source: 'job-test' })
    assert.equal(r.error, null, r.error?.message)
  }
  return id
}
async function newVehicle(cleanup: Cleanup, workshopId: string, customerId: string, extra: Record<string, unknown> = {}) {
  const r = await svc.from('vehicles').insert({
    workshop_id: workshopId, customer_id: customerId, make: 'Demo', model: 'Saloon', vehicle_use: 'private',
    km_per_day: 10, km_per_day_source: 'default', ...extra,
  }).select('id').single()
  assert.equal(r.error, null, r.error?.message)
  const id = (r.data as { id: string }).id
  cleanup.trackVehicle(id)
  return id
}
/** next_due_date is generated (last_service_date + service_interval_days), so `dueIn` days from today is built from those two. */
async function newRecord(cleanup: Cleanup, workshopId: string, vehicleId: string, { dueIn, ...extra }: { dueIn: number } & Record<string, unknown>) {
  const r = await svc.from('service_records').insert({
    workshop_id: workshopId, vehicle_id: vehicleId, service_type: 'oil change', status: 'completed',
    last_service_date: dateIn(dueIn - 100), service_interval_days: 100, ...extra,
  }).select('id').single()
  assert.equal(r.error, null, r.error?.message)
  const id = (r.data as { id: string }).id
  cleanup.trackServiceRecord(id)
  return id
}
async function newReading(workshopId: string, vehicleId: string, km: number, readAt: number, extra: Record<string, unknown> = {}) {
  const r = await svc.from('odometer_readings').insert({
    workshop_id: workshopId, vehicle_id: vehicleId, reading_km: km, read_at: new Date(readAt).toISOString(), source: 'staff', confirmed_by: 'job-test', ...extra,
  }).select('id').single()
  assert.equal(r.error, null, r.error?.message)
  return (r.data as { id: string }).id
}
async function readRows(table: string, column: string, value: string) {
  const r = await svc.from(table).select('*').eq(column, value).order('id')
  assert.equal(r.error, null, r.error?.message)
  return (r.data ?? []) as Array<Record<string, unknown>>
}
/** Every table the job can touch, for one workshop, as plain JSON (for before/after comparison). */
async function state(workshopId: string) {
  const out: Record<string, Array<Record<string, unknown>>> = {}
  for (const t of ['reminders', 'vehicles', 'odometer_readings', 'service_records']) out[t] = await readRows(t, 'workshop_id', workshopId)
  // service_role has no SELECT on audit_log, so read it as the local admin (a second run must add no audit rows either)
  out.audit_log = alwaysLocalQuery(`select * from public.audit_log where workshop_id = '${workshopId}' order by id`)
  return JSON.parse(JSON.stringify(out))
}
async function runJob(workshopId: string, extra: Record<string, unknown> = {}) {
  return runNightlyJob(svc, 'preview', { workshopIds: [workshopId], steps: { runDemoReset: noReset }, ...extra })
}
/** The job creates reminders the Cleanup helper does not know about; remove them before it runs. */
async function finish(cleanup: Cleanup, workshopId: string) {
  await svc.from('reminders').delete().eq('workshop_id', workshopId)
  await cleanup.run()
}
const quiet = async <T>(fn: () => Promise<T>) => {
  const log = console.log, err = console.error, warn = console.warn
  console.log = () => {}; console.error = () => {}; console.warn = () => {}
  try { return await fn() } finally { console.log = log; console.error = err; console.warn = warn }
}
const settle = (p: Promise<unknown>) => p.then(() => null, (e: Error) => e)

describe('nightly job against the local stack', opts, () => {
  it('14.1 error_pct is measured against the rate from before this run recomputed km/day', async () => {
    const cleanup = new Cleanup()
    const ws = await newWorkshop(cleanup, 'order')
    try {
      const customer = await newCustomer(cleanup, ws, 'given')
      const vehicle = await newVehicle(cleanup, ws.workshopId, customer) // stored rate 10 km/day
      const t0 = Date.now()
      await newReading(ws.workshopId, vehicle, 10_000, t0 - 30 * DAY)
      const r2 = await newReading(ws.workshopId, vehicle, 10_600, t0) // own history: 20 km/day
      await quiet(() => runJob(ws.workshopId))
      const reading = (await readRows('odometer_readings', 'id', r2))[0]
      const veh = (await readRows('vehicles', 'id', vehicle))[0]
      const pre = estimateErrorPct({ readingKm: 10_000, readAt: new Date(t0 - 30 * DAY).toISOString() }, { readingKm: 10_600, readAt: new Date(t0).toISOString() }, 10) as number
      const post = estimateErrorPct({ readingKm: 10_000, readAt: new Date(t0 - 30 * DAY).toISOString() }, { readingKm: 10_600, readAt: new Date(t0).toISOString() }, 20) as number
      assert.ok(Math.abs(post) < 1e-9 && Math.abs(pre) > 1, 'the scenario must separate the two rates')
      assert.ok(Math.abs(Number(reading.error_pct) - pre) < 1e-3, `error_pct ${reading.error_pct} should match the pre-run rate (${pre}), not the post-run rate (${post})`)
      assert.equal(Number(veh.km_per_day), 20)
      assert.equal(veh.km_per_day_source, 'own_history')
    } finally {
      await finish(cleanup, ws.workshopId)
    }
  })

  it('14.2 consent: no reminder when no channel is given; one channel given is enough, even if another is withdrawn', async () => {
    const cleanup = new Cleanup()
    const ws = await newWorkshop(cleanup, 'consent')
    try {
      const made: Record<string, string[]> = { given: [], withdrawn: [], none: [], split: [] }
      for (const kind of ['given', 'withdrawn', 'none', 'split'] as const) {
        const customer = await newCustomer(cleanup, ws, kind)
        for (const lead of [30, 14, 7, 0]) {
          const vehicle = await newVehicle(cleanup, ws.workshopId, customer)
          await newRecord(cleanup, ws.workshopId, vehicle, { dueIn: lead })
          made[kind].push(vehicle)
        }
      }
      await quiet(() => runJob(ws.workshopId))
      const reminders = await readRows('reminders', 'workshop_id', ws.workshopId)
      const leadsFor = (k: string) => reminders.filter((r) => made[k].includes(r.vehicle_id as string)).map((r) => Number(r.lead_days)).sort((a, b) => a - b)
      assert.deepEqual(leadsFor('withdrawn'), [], 'withdrawn on its only channel: no reminders')
      assert.deepEqual(leadsFor('none'), [], 'never consented: no reminders')
      assert.deepEqual(leadsFor('split'), [0, 7, 14, 30], 'withdrawn on WhatsApp but given on SMS: reminders at every lead time')
      assert.deepEqual(leadsFor('given'), [0, 7, 14, 30], 'the control customer proves the test is not vacuous')
    } finally {
      await finish(cleanup, ws.workshopId)
    }
  })

  it('REMINDER_LEAD_DAYS: a configured subset only creates reminders at those lead times', async () => {
    const cleanup = new Cleanup()
    const ws = await newWorkshop(cleanup, 'leaddays')
    try {
      const customer = await newCustomer(cleanup, ws, 'given')
      const byDue: Record<number, string> = {}
      for (const due of [25, 10, 5, 0]) {
        const vehicle = await newVehicle(cleanup, ws.workshopId, customer)
        await newRecord(cleanup, ws.workshopId, vehicle, { dueIn: due })
        byDue[due] = vehicle
      }
      await quiet(() => runJob(ws.workshopId, { reminderLeadDays: '14,0' }))
      const reminders = await readRows('reminders', 'workshop_id', ws.workshopId)
      const leadOf = (due: number) => reminders.filter((r) => r.vehicle_id === byDue[due]).map((r) => Number(r.lead_days))
      assert.deepEqual(leadOf(25), [], '25 days out: nothing, because 30 is not configured')
      assert.deepEqual(leadOf(10), [14])
      assert.deepEqual(leadOf(5), [14], 'no 7 configured, so 14 is the smallest that qualifies')
      assert.deepEqual(leadOf(0), [0])
    } finally {
      await finish(cleanup, ws.workshopId)
    }
  })

  async function idempotencyScenario(cleanup: Cleanup, label: string) {
    const ws = await newWorkshop(cleanup, label)
    const customer = await newCustomer(cleanup, ws, 'given')
    const v1 = await newVehicle(cleanup, ws.workshopId, customer)
    const t0 = Date.now()
    await newReading(ws.workshopId, v1, 20_000, t0 - 30 * DAY)
    await newReading(ws.workshopId, v1, 20_450, t0)
    await newRecord(cleanup, ws.workshopId, v1, { dueIn: 5 })
    const v2 = await newVehicle(cleanup, ws.workshopId, customer, { km_per_day: null })
    await newRecord(cleanup, ws.workshopId, v2, { dueIn: 20 })
    return ws
  }

  it('14.3 running the whole handler twice changes nothing and creates no duplicate reminder', async () => {
    const cleanup = new Cleanup()
    const ws = await idempotencyScenario(cleanup, 'idem')
    try {
      // the real demo reset is part of this run; scope keeps steps 2 to 4 on this workshop
      await quiet(() => runNightlyJob(svc, 'preview', { workshopIds: [ws.workshopId] }))
      const first = await state(ws.workshopId)
      assert.equal(first.reminders.length, 2, 'the first run creates the 7-day and 30-day reminders')
      assert.ok(first.odometer_readings.some((r) => r.error_pct !== null), 'the first run writes an error_pct')
      assert.ok(first.vehicles.every((v) => v.km_per_day !== null))
      await quiet(() => runNightlyJob(svc, 'preview', { workshopIds: [ws.workshopId] }))
      assert.deepEqual(await state(ws.workshopId), first)
    } finally {
      await finish(cleanup, ws.workshopId)
    }
  })

  it('14.3 retry after a failed reset: later steps already ran, and the retry changes nothing', async () => {
    const cleanup = new Cleanup()
    const ws = await idempotencyScenario(cleanup, 'retry')
    try {
      const failedRun = await quiet(() => settle(runJob(ws.workshopId, { steps: { runDemoReset: async () => { throw new Error('Demo reset failed in preview: forced') } } })))
      assert.match(String(failedRun?.message), /Demo reset failed in preview: forced/, 'the invocation ends as failed')
      const afterFailure = await state(ws.workshopId)
      assert.equal(afterFailure.reminders.length, 2, 'steps 2 to 4 still ran')
      const retry = await quiet(() => settle(runNightlyJob(svc, 'preview', { workshopIds: [ws.workshopId] }))) // AWS retries; this time the reset works
      assert.equal(retry, null)
      assert.deepEqual(await state(ws.workshopId), afterFailure)
    } finally {
      await finish(cleanup, ws.workshopId)
    }
  })

  it('14.4 a new Due_Cycle gets its own reminder despite the old cycle\'s lead-0 reminder', async () => {
    const cleanup = new Cleanup()
    const ws = await newWorkshop(cleanup, 'newcycle')
    try {
      const customer = await newCustomer(cleanup, ws, 'given')
      const vehicle = await newVehicle(cleanup, ws.workshopId, customer)
      const oldRecord = await newRecord(cleanup, ws.workshopId, vehicle, { dueIn: -20 })
      const oldReminder = await svc.from('reminders').insert({ workshop_id: ws.workshopId, vehicle_id: vehicle, service_record_id: oldRecord, trigger: 'date', lead_days: 0, due_on: dateIn(-20), status: 'queued' })
      assert.equal(oldReminder.error, null, oldReminder.error?.message)
      const newRecordId = await newRecord(cleanup, ws.workshopId, vehicle, { dueIn: 7 })
      await quiet(() => runJob(ws.workshopId))
      const reminders = await readRows('reminders', 'workshop_id', ws.workshopId)
      assert.deepEqual(reminders.filter((r) => r.service_record_id === oldRecord).map((r) => r.lead_days), [0], 'the old cycle gets nothing new')
      assert.deepEqual(reminders.filter((r) => r.service_record_id === newRecordId).map((r) => [r.lead_days, r.trigger, r.status]), [[7, 'date', 'queued']])
    } finally {
      await finish(cleanup, ws.workshopId)
    }
  })

  it('14.5 service_role cannot change an error_pct that is already set', async () => {
    const cleanup = new Cleanup()
    const ws = await newWorkshop(cleanup, 'immutable')
    try {
      const customer = await newCustomer(cleanup, ws, 'none')
      const vehicle = await newVehicle(cleanup, ws.workshopId, customer)
      const id = await newReading(ws.workshopId, vehicle, 5_000, Date.now(), { error_pct: 1.5 })
      const change = await svc.from('odometer_readings').update({ error_pct: 2.5 }).eq('id', id)
      assert.match(change.error?.message ?? '', /error_pct cannot be changed once set/)
      const clear = await svc.from('odometer_readings').update({ error_pct: null }).eq('id', id)
      assert.match(clear.error?.message ?? '', /error_pct cannot be changed once set/)
      assert.equal(Number((await readRows('odometer_readings', 'id', id))[0].error_pct), 1.5)
    } finally {
      await finish(cleanup, ws.workshopId)
    }
  })

  it('a failed error_pct write leaves that vehicle\'s km/day alone, while other vehicles and reminders carry on', async () => {
    const cleanup = new Cleanup()
    const ws = await newWorkshop(cleanup, 'pending')
    let vehicleV = ''
    try {
      const customer = await newCustomer(cleanup, ws, 'given')
      const t0 = Date.now()
      const readings = async (vehicle: string) => {
        await newReading(ws.workshopId, vehicle, 10_000, t0 - 30 * DAY)
        return newReading(ws.workshopId, vehicle, 10_600, t0)
      }
      vehicleV = await newVehicle(cleanup, ws.workshopId, customer)
      const vehicleU = await newVehicle(cleanup, ws.workshopId, customer)
      const v2 = await readings(vehicleV)
      const u2 = await readings(vehicleU)
      await newRecord(cleanup, ws.workshopId, vehicleU, { dueIn: 3 })
      alwaysLocalQuery(`create or replace function public.test_block_error_pct() returns trigger language plpgsql as $f$
        begin if new.vehicle_id = '${vehicleV}' and new.error_pct is not null then raise exception 'forced error_pct failure'; end if; return new; end; $f$`)
      alwaysLocalQuery('create trigger test_block_error_pct before update on public.odometer_readings for each row execute function public.test_block_error_pct()')
      try {
        const failed = await quiet(() => settle(runJob(ws.workshopId)))
        assert.match(String(failed?.message), /error_pct/, 'the invocation ends as failed')
      } finally {
        alwaysLocalQuery('drop trigger if exists test_block_error_pct on public.odometer_readings')
        alwaysLocalQuery('drop function if exists public.test_block_error_pct()')
      }
      const v = (await readRows('vehicles', 'id', vehicleV))[0]
      const u = (await readRows('vehicles', 'id', vehicleU))[0]
      assert.equal((await readRows('odometer_readings', 'id', v2))[0].error_pct, null)
      assert.equal(Number(v.km_per_day), 10, 'V keeps its stored rate, so its error is still measurable against it')
      assert.equal(v.km_per_day_source, 'default')
      assert.notEqual((await readRows('odometer_readings', 'id', u2))[0].error_pct, null)
      assert.equal(Number(u.km_per_day), 20)
      assert.equal((await readRows('reminders', 'vehicle_id', vehicleU)).length, 1, 'reminders still ran')
      // next run, trigger gone: V's error uses the old rate (10), then V moves to 20
      assert.equal(await quiet(() => settle(runJob(ws.workshopId))), null)
      const pre = estimateErrorPct({ readingKm: 10_000, readAt: new Date(t0 - 30 * DAY).toISOString() }, { readingKm: 10_600, readAt: new Date(t0).toISOString() }, 10) as number
      assert.ok(Math.abs(Number((await readRows('odometer_readings', 'id', v2))[0].error_pct) - pre) < 1e-3)
      assert.equal(Number((await readRows('vehicles', 'id', vehicleV))[0].km_per_day), 20)
    } finally {
      alwaysLocalQuery('drop trigger if exists test_block_error_pct on public.odometer_readings')
      alwaysLocalQuery('drop function if exists public.test_block_error_pct()')
      await finish(cleanup, ws.workshopId)
    }
  })
})

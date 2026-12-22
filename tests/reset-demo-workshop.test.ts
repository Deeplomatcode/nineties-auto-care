// Spec 3 task 8.1: integration tests for public.reset_demo_workshop() against the local stack.
// These tests rewrite the local Demo Workshop (that is the function's job), so they run on the
// local stack only. The temporary trigger in the atomicity test is removed in a finally block.
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { createClient } from '@aws-amplifygen3/backend-client-js'
import {
  alwaysLocalQuery, anonClient, BACKEND_URL, Cleanup, makeCustomer, makeServiceRecord, makeVehicle, makeWorkshop,
  PUBLISHABLE_KEY, serviceClient, signUpUser, TEST_ENV,
} from './helpers.ts'
const DEMO_WORKSHOP = 'd0000000-0000-4000-9000-000000000001'
const AMAKA = 'd1000000-0000-4000-9000-000000000002'
const DEMO_PASSWORD = readFileSync(new URL('../.secrets/demo-password', import.meta.url), 'utf8')
const opts = { skip: TEST_ENV !== 'local' ? 'runs against the local stack only' : false }
// Tables the function writes, with the column that scopes a row to a workshop.
const TABLES: Array<[string, string]> = [
  ['workshops', 'id'], ['workshop_members', 'workshop_id'], ['customers', 'workshop_id'], ['consents', 'workshop_id'],
  ['vehicles', 'workshop_id'], ['service_records', 'workshop_id'], ['odometer_readings', 'workshop_id'],
  ['service_costs', 'workshop_id'], ['reminders', 'workshop_id'], ['customer_replies', 'workshop_id'],
  ['vehicle_passports', 'workshop_id'],
]
async function snapshot(workshopId: string) {
  const svc = serviceClient()
  const out: Record<string, unknown[]> = {}
  for (const [table, col] of TABLES) {
    const { data, error } = await svc.from(table).select('*').eq(col, workshopId)
    assert.equal(error, null, `reading ${table}: ${error?.message}`)
    out[table] = [...((data ?? []) as Array<Record<string, unknown>>)].sort((a, b) =>
      JSON.stringify(a).localeCompare(JSON.stringify(b)))
  }
  return out
}
const PERMISSION_DENIED = '42501'
function assertDenied(error: { code?: string; message?: string } | null, who: string) {
  assert.ok(error, `${who} should be refused`)
  const text = `${error.code ?? ''} ${error.message ?? ''}`.toLowerCase()
  assert.ok(error.code === PERMISSION_DENIED || text.includes('permission denied'), `${who}: expected 42501, got ${error.code} ${error.message}`)
}
describe('reset_demo_workshop(): who can call it', opts, () => {
  it('service_role can; anon, a real owner and the Demo_User themselves are refused with 42501', async () => {
    const cleanup = new Cleanup()
    try {
      const ok = await serviceClient().rpc('reset_demo_workshop')
      assert.equal(ok.error, null, `service_role: ${ok.error?.message}`)
      assertDenied((await anonClient().rpc('reset_demo_workshop')).error, 'anon')
      const owner = await signUpUser('reset-owner')
      cleanup.trackUser(owner.id)
      await makeWorkshop(owner, cleanup, 'Reset Caller Workshop')
      assertDenied((await owner.client.rpc('reset_demo_workshop')).error, 'a real workshop owner')
      const demo = createClient(BACKEND_URL, PUBLISHABLE_KEY)
      const signIn = await demo.auth.signIn.email({ email: 'demo@example.com', password: DEMO_PASSWORD })
      assert.equal(signIn.error, null, 'the Demo_User should exist locally (recreate from .secrets/ after a reset)')
      assertDenied((await demo.rpc('reset_demo_workshop')).error, 'the Demo_User')
    } finally {
      await cleanup.run()
    }
  })
})
describe('reset_demo_workshop(): consents', opts, () => {
  it('deletes stray consent rows and restores the given-then-withdrawn pair for the Amaka customer', async () => {
    const svc = serviceClient()
    const stray = await svc.from('consents').insert({
      workshop_id: DEMO_WORKSHOP, customer_id: AMAKA, channel: 'whatsapp', purpose: 'service_reminders',
      status: 'given', captured_by: 'system', source: 'test-stray-row',
    }).select('id').single()
    assert.equal(stray.error, null, stray.error?.message)
    const reset = await svc.rpc('reset_demo_workshop')
    assert.equal(reset.error, null, reset.error?.message)
    const strayAfter = await svc.from('consents').select('id').eq('source', 'test-stray-row')
    assert.deepEqual(strayAfter.data, [], 'the stray consent row should be gone')
    const rows = await svc.from('consents').select('id, status, source').eq('customer_id', AMAKA)
    const sorted = ((rows.data ?? []) as Array<{ id: string; status: string; source: string }>).sort((a, b) => a.id.localeCompare(b.id))
    assert.deepEqual(sorted.map((r) => [r.id, r.status, r.source]), [
      ['d2000000-0000-4000-9000-000000000001', 'given', 'seed-demo-workshop'],
      ['d2000000-0000-4000-9000-000000000002', 'withdrawn', 'seed-demo-workshop'],
    ])
  })
})
describe('reset_demo_workshop(): atomicity', opts, () => {
  it('a failure partway through rolls everything back, leaving the Demo Workshop unchanged', async () => {
    const svc = serviceClient()
    // Put the Demo Workshop in a known "mid-reset" state with a marker row the reset would remove.
    const marker = await svc.from('customers').insert({ workshop_id: DEMO_WORKSHOP, full_name: 'Atomicity Marker Customer' }).select('id').single()
    assert.equal(marker.error, null, marker.error?.message)
    const before = await snapshot(DEMO_WORKSHOP)
    alwaysLocalQuery(`create or replace function public.test_block_demo_invoice() returns trigger language plpgsql as $f$
      begin if new.invoice_reference = 'DEMO-INV-005' then raise exception 'forced test failure'; end if; return new; end; $f$`)
    alwaysLocalQuery(`create trigger test_block_demo_invoice before insert on public.service_costs
      for each row execute function public.test_block_demo_invoice()`)
    try {
      const attempt = await svc.rpc('reset_demo_workshop')
      assert.ok(attempt.error, 'the reset should fail while the test trigger is installed')
      assert.match(attempt.error.message, /forced test failure/)
      const after = await snapshot(DEMO_WORKSHOP)
      assert.deepEqual(after, before, 'the Demo Workshop must be exactly as it was before the failed call')
      assert.equal((after.customers as Array<{ full_name: string }>).some((c) => c.full_name === 'Atomicity Marker Customer'), true)
    } finally {
      alwaysLocalQuery('drop trigger if exists test_block_demo_invoice on public.service_costs')
      alwaysLocalQuery('drop function if exists public.test_block_demo_invoice()')
      // Leave the Demo Workshop in its documented state for the tests that follow.
      const heal = await svc.rpc('reset_demo_workshop')
      assert.equal(heal.error, null, heal.error?.message)
    }
    const markerGone = await svc.from('customers').select('id').eq('full_name', 'Atomicity Marker Customer')
    assert.deepEqual(markerGone.data, [], 'a later successful reset removes the marker')
  })
})
describe('reset_demo_workshop(): other workshops', opts, () => {
  it('leaves a non-demo workshop identical in every row and column', async () => {
    const cleanup = new Cleanup()
    try {
      const owner = await signUpUser('reset-other')
      cleanup.trackUser(owner.id)
      const workshopId = await makeWorkshop(owner, cleanup, 'Other Workshop Not Demo')
      const customerId = await makeCustomer(owner, cleanup, workshopId, { full_name: 'Other Customer' })
      const svc = serviceClient()
      const consent = await svc.from('consents').insert({
        workshop_id: workshopId, customer_id: customerId, channel: 'whatsapp', purpose: 'service_reminders',
        status: 'given', captured_by: 'system', source: 'test-other-workshop',
      })
      assert.equal(consent.error, null, consent.error?.message)
      const vehicleId = await makeVehicle(owner, cleanup, workshopId, customerId, { make: 'Other', model: 'Saloon' })
      await makeServiceRecord(owner, cleanup, workshopId, vehicleId)
      const before = await snapshot(workshopId)
      assert.ok((before.customers as unknown[]).length === 1 && (before.vehicles as unknown[]).length === 1 && (before.service_records as unknown[]).length === 1 && (before.consents as unknown[]).length === 1)
      const reset = await svc.rpc('reset_demo_workshop')
      assert.equal(reset.error, null, reset.error?.message)
      assert.deepEqual(await snapshot(workshopId), before)
    } finally {
      await cleanup.run()
    }
  })
})
// Added with migration 20261214160914_reset_demo_workshop_fk_order.sql: the two delete-order cases
// the first version of the function got wrong.
describe('reset_demo_workshop(): delete order', opts, () => {
  it('resets a Demo Workshop that already has reminders and customer replies', async () => {
    const svc = serviceClient()
    const record = await svc.from('service_records').select('id, vehicle_id').eq('workshop_id', DEMO_WORKSHOP).limit(1).single()
    assert.equal(record.error, null, record.error?.message)
    const { id: serviceRecordId, vehicle_id: vehicleId } = record.data as { id: string; vehicle_id: string }
    const reminder = await svc.from('reminders').insert({
      workshop_id: DEMO_WORKSHOP, vehicle_id: vehicleId, service_record_id: serviceRecordId,
      trigger: 'date', lead_days: 14, due_on: '2030-01-01', status: 'queued',
    }).select('id').single()
    assert.equal(reminder.error, null, reminder.error?.message)
    const reminderId = (reminder.data as { id: string }).id
    const reply = await svc.from('customer_replies').insert({ workshop_id: DEMO_WORKSHOP, reminder_id: reminderId, reply_text: 'Delete-order test reply' })
    assert.equal(reply.error, null, reply.error?.message)
    const reset = await svc.rpc('reset_demo_workshop')
    assert.equal(reset.error, null, `the reset must succeed with reminders and replies present: ${reset.error?.message}`)
    assert.deepEqual((await svc.from('reminders').select('id').eq('id', reminderId)).data, [])
    // Spec 4b (Requirement 14): the test reply above is gone and only the 7 seeded sample replies
    // (d8...01 to ...07) remain.
    const sampleReplies = ((await svc.from('customer_replies').select('id').eq('workshop_id', DEMO_WORKSHOP)).data ?? []) as Array<{ id: string }>
    assert.deepEqual(
      sampleReplies.map((r) => r.id).sort(),
      Array.from({ length: 7 }, (_, i) => `d8000000-0000-4000-9000-${String(i + 1).padStart(12, '0')}`),
      'the reseed creates exactly the 7 sample replies and the test reply is gone',
    )
    // Spec 4a (M3): the reseed creates exactly the 13 fictional history reminders (d7...01 to ...13),
    // and the test reminder and reply above are gone.
    const seeded = ((await svc.from('reminders').select('id').eq('workshop_id', DEMO_WORKSHOP)).data ?? []) as Array<{ id: string }>
    assert.deepEqual(
      seeded.map((r) => r.id).sort(),
      Array.from({ length: 13 }, (_, i) => `d7000000-0000-4000-9000-${String(i + 1).padStart(12, '0')}`),
      'the reseed creates exactly the 13 seeded history reminders',
    )
    const customers = await svc.from('customers').select('id').eq('workshop_id', DEMO_WORKSHOP)
    assert.equal((customers.data ?? []).length, 12, 'the Demo Workshop is reseeded')
  })

  it('removes a second workshop the Demo_User owns, with all its rows, and leaves the Demo_User in the Demo Workshop', async () => {
    const svc = serviceClient()
    const [demoUser] = alwaysLocalQuery<{ id: string }>(`select id from auth."user" where email = 'demo@example.com'`)
    assert.ok(demoUser, 'the Demo_User should exist locally (recreate from .secrets/ after a reset)')
    const ws = await svc.from('workshops').insert({ name: 'Owned By Demo User Test Workshop', city: 'Lagos' }).select('id').single()
    assert.equal(ws.error, null, ws.error?.message)
    const extraId = (ws.data as { id: string }).id
    try {
      const member = await svc.from('workshop_members').insert({ workshop_id: extraId, user_id: demoUser.id, role: 'owner' })
      assert.equal(member.error, null, member.error?.message)
      const customer = await svc.from('customers').insert({ workshop_id: extraId, full_name: 'Second Workshop Customer' }).select('id').single()
      assert.equal(customer.error, null, customer.error?.message)
      const customerId = (customer.data as { id: string }).id
      const consent = await svc.from('consents').insert({ workshop_id: extraId, customer_id: customerId, channel: 'whatsapp', purpose: 'service_reminders', status: 'given', captured_by: 'system', source: 'test-second-workshop' })
      assert.equal(consent.error, null, consent.error?.message)
      const vehicle = await svc.from('vehicles').insert({ workshop_id: extraId, customer_id: customerId, make: 'Demo', model: 'Saloon' }).select('id').single()
      assert.equal(vehicle.error, null, vehicle.error?.message)
      const vehicleId = (vehicle.data as { id: string }).id
      const rec = await svc.from('service_records').insert({ workshop_id: extraId, vehicle_id: vehicleId, service_type: 'oil change', status: 'completed' }).select('id').single()
      assert.equal(rec.error, null, rec.error?.message)
      const recordId = (rec.data as { id: string }).id
      assert.equal((await svc.from('odometer_readings').insert({ workshop_id: extraId, vehicle_id: vehicleId, reading_km: 1000, source: 'staff', confirmed_by: 'test' })).error, null)
      assert.equal((await svc.from('service_costs').insert({ workshop_id: extraId, service_record_id: recordId, labour_cost: 1000, total_cost: 2000 })).error, null)
      const rem = await svc.from('reminders').insert({ workshop_id: extraId, vehicle_id: vehicleId, service_record_id: recordId, trigger: 'date', lead_days: 7, due_on: '2030-01-01', status: 'queued' }).select('id').single()
      assert.equal(rem.error, null, rem.error?.message)
      assert.equal((await svc.from('customer_replies').insert({ workshop_id: extraId, reminder_id: (rem.data as { id: string }).id, reply_text: 'Second workshop reply' })).error, null)

      const reset = await svc.rpc('reset_demo_workshop')
      assert.equal(reset.error, null, `the reset must succeed: ${reset.error?.message}`)

      const left = alwaysLocalQuery<Record<string, string>>(`select
        (select count(*) from public.workshops where id = '${extraId}')::text as workshops,
        (select count(*) from public.workshop_members where workshop_id = '${extraId}')::text as members,
        (select count(*) from public.customers where workshop_id = '${extraId}')::text as customers,
        (select count(*) from public.consents where workshop_id = '${extraId}')::text as consents,
        (select count(*) from public.vehicles where workshop_id = '${extraId}')::text as vehicles,
        (select count(*) from public.service_records where workshop_id = '${extraId}')::text as records,
        (select count(*) from public.service_costs where workshop_id = '${extraId}')::text as costs,
        (select count(*) from public.odometer_readings where workshop_id = '${extraId}')::text as readings,
        (select count(*) from public.reminders where workshop_id = '${extraId}')::text as reminders,
        (select count(*) from public.customer_replies where workshop_id = '${extraId}')::text as replies`)[0]
      assert.deepEqual(Object.values(left), ['0', '0', '0', '0', '0', '0', '0', '0', '0', '0'], JSON.stringify(left))
      const stillMember = alwaysLocalQuery(`select role from public.workshop_members where workshop_id = '${DEMO_WORKSHOP}' and user_id = '${demoUser.id}'`)
      assert.equal(stillMember.length, 1, 'the Demo_User keeps their Demo Workshop membership')
    } finally {
      // only runs cleanup if the reset failed and left the extra workshop behind
      const exists = await svc.from('workshops').select('id').eq('id', extraId)
      if ((exists.data ?? []).length > 0) {
        for (const t of ['customer_replies', 'reminders', 'service_costs', 'service_records', 'odometer_readings', 'vehicles', 'consents', 'customers']) {
          await svc.from(t).delete().eq('workshop_id', extraId)
        }
        await svc.from('workshops').delete().eq('id', extraId)
      }
    }
  })
})

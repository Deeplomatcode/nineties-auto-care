// Task 12.1 (Spec 4b): integration tests for migration 4 (confirm_reply).
// Requirements: 8.1-8.19, 11.1-11.3, 11.9, 11.12
import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  Cleanup, TEST_ENV, alwaysLocalQuery, anonClient, localQuery, makeCustomer, makeCustomerReply, makeReminder, makeServiceRecord,
  makeVehicle, makeWorkshop, serviceClient, signUpUser, type TestUser,
} from './helpers.ts'
const svc = serviceClient()
const cleanup = new Cleanup()
const LOCAL_ONLY = { skip: TEST_ENV !== 'local' ? 'local stack only (creates a temporary trigger)' : false }
const DAY = 86_400_000
let owner: TestUser
let adviser: TestUser
let mechanic: TestUser
let other: TestUser
let workshop: string
let otherWorkshop: string
type Row = Record<string, unknown>
interface Scenario { customer: string; vehicle: string; reminder: string; reply: string }
/** A customer, a vehicle and a sent reminder with a captured reply. Optional starting mileage and readings. */
async function scenario(opts: {
  mileage?: number
  readings?: { km: number; daysAgo: number }[]
  customer?: string
  captureBy?: TestUser
} = {}): Promise<Scenario> {
  const customer = opts.customer ?? (await makeCustomer(owner, cleanup, workshop))
  const vehicle = await makeVehicle(owner, cleanup, workshop, customer, opts.mileage === undefined ? {} : { current_mileage: opts.mileage })
  for (const r of opts.readings ?? []) {
    const { error } = await svc.from('odometer_readings').insert({
      workshop_id: workshop, vehicle_id: vehicle, reading_km: r.km, read_at: new Date(Date.now() - r.daysAgo * DAY).toISOString(),
      source: 'service_visit', confirmed_by: 'confirm-reply-test',
    })
    assert.equal(error, null, error?.message)
  }
  const rec = await makeServiceRecord(owner, cleanup, workshop, vehicle)
  const reminder = await makeReminder(cleanup, workshop, vehicle, rec, { lead_days: 30, status: 'sent' })
  const reply = await makeCustomerReply(opts.captureBy ?? adviser, cleanup, workshop, reminder)
  return { customer, vehicle, reminder, reply }
}
async function row(table: string, col: string, id: string): Promise<Row> {
  const { data, error } = await svc.from(table).select('*').eq(col, id).single()
  assert.equal(error, null, error?.message)
  return data as Row
}
async function rows(table: string, col: string, id: string): Promise<Row[]> {
  const { data, error } = await svc.from(table).select('*').eq(col, id)
  assert.equal(error, null, error?.message)
  return (data ?? []) as Row[]
}
const confirm = (user: TestUser, reply: string, category: string, mileage?: number) =>
  user.client.rpc('confirm_reply', { p_reply_id: reply, p_final_category: category, ...(mileage === undefined ? {} : { p_mileage_km: mileage }) })
async function confirmOk(user: TestUser, reply: string, category: string, mileage?: number) {
  const r = await confirm(user, reply, category, mileage)
  assert.equal(r.error, null, r.error?.message)
  return r.data as unknown as { mileage: string; previous_reading_km: number | null }
}
async function addConsent(customer: string, channel: string, purpose: string, status = 'given') {
  const { error } = await svc.from('consents').insert({ workshop_id: workshop, customer_id: customer, channel, purpose, status, source: 'test' })
  assert.equal(error, null, error?.message)
}
before(async () => {
  owner = await signUpUser('owner-cr')
  adviser = await signUpUser('adviser-cr')
  mechanic = await signUpUser('mechanic-cr')
  other = await signUpUser('other-cr')
  for (const u of [owner, adviser, mechanic, other]) cleanup.trackUser(u.id)
  workshop = await makeWorkshop(owner, cleanup)
  otherWorkshop = await makeWorkshop(other, cleanup)
  for (const [u, role] of [[adviser, 'service_adviser'], [mechanic, 'mechanic']] as const) {
    const { error } = await svc.from('workshop_members').insert({ workshop_id: workshop, user_id: u.id, role })
    if (error) throw new Error(`membership setup failed: ${error.message}`)
  }
})
after(async () => {
  if (TEST_ENV === 'local') {
    alwaysLocalQuery(`drop trigger if exists a_confirm_reply_test_boom on public.odometer_readings`)
    alwaysLocalQuery(`drop function if exists public.confirm_reply_test_boom()`)
  }
  await cleanup.run()
})
describe('migration 4: catalog', () => {
  it('confirm_reply is SECURITY INVOKER with an empty search_path, executable by authenticated only', () => {
    const [r] = localQuery(
      `select p.prosecdef::text as secdef, p.proconfig::text as cfg, p.prorettype::regtype::text as ret,
              has_function_privilege('authenticated', p.oid, 'EXECUTE')::text as auth_exec,
              has_function_privilege('anon', p.oid, 'EXECUTE')::text as anon_exec
       from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'confirm_reply'`,
    )
    assert.equal(r.secdef, 'false')
    assert.match(r.cfg ?? '', /search_path=\\?"\\?"/)
    assert.equal(r.ret, 'jsonb')
    assert.equal(r.auth_exec, 'true')
    assert.equal(r.anon_exec, 'false')
  })
})
describe('migration 4: the decision', () => {
  for (const category of ['book', 'reschedule', 'other'] as const) {
    it(`${category}: stores the decision and changes nothing else`, async () => {
      const s = await scenario()
      await addConsent(s.customer, 'whatsapp', 'service_reminders')
      const out = await confirmOk(adviser, s.reply, category)
      assert.deepEqual(out, { mileage: 'none', previous_reading_km: null })
      const r = await row('customer_replies', 'id', s.reply)
      assert.equal(r.final_category, category)
      assert.equal(r.reviewed_by, adviser.id)
      assert.ok(r.reviewed_at)
      assert.equal(r.needs_callback, false)
      assert.equal((await rows('consents', 'customer_id', s.customer)).length, 1, 'no consent row appended')
      const rem = await row('reminders', 'id', s.reminder)
      assert.equal(rem.status, 'replied')
      assert.equal(rem.outcome, 'pending')
      assert.equal((await rows('odometer_readings', 'vehicle_id', s.vehicle)).length, 0)
    })
  }
  it('unhappy: raises the call-back flag', async () => {
    const s = await scenario()
    await confirmOk(owner, s.reply, 'unhappy')
    const r = await row('customer_replies', 'id', s.reply)
    assert.equal(r.final_category, 'unhappy')
    assert.equal(r.needs_callback, true)
  })
  it('an unknown category is refused and nothing changes', async () => {
    const s = await scenario()
    const r = await confirm(adviser, s.reply, 'angry')
    assert.match(r.error?.message ?? '', /invalid_category/)
    assert.equal((await row('customer_replies', 'id', s.reply)).final_category, null)
  })
  it('nothing changes before confirmation', async () => {
    const s = await scenario()
    await addConsent(s.customer, 'sms', 'service_reminders')
    const r = await row('customer_replies', 'id', s.reply)
    assert.equal(r.final_category, null)
    assert.equal(r.reviewed_by, null)
    assert.equal(r.reviewed_at, null)
    assert.equal((await row('reminders', 'id', s.reminder)).outcome, 'pending')
    assert.equal((await rows('consents', 'customer_id', s.customer)).length, 1)
    assert.equal((await rows('odometer_readings', 'vehicle_id', s.vehicle)).length, 0)
  })
  it('a second confirmation is refused and changes nothing', async () => {
    const s = await scenario({ mileage: 1000 })
    await confirmOk(adviser, s.reply, 'book', 2000)
    const again = await confirm(owner, s.reply, 'stop', 3000)
    assert.match(again.error?.message ?? '', /reply_already_confirmed/)
    const r = await row('customer_replies', 'id', s.reply)
    assert.equal(r.final_category, 'book')
    assert.equal(r.reviewed_by, adviser.id)
    assert.equal((await rows('odometer_readings', 'vehicle_id', s.vehicle)).length, 1)
    assert.equal((await rows('consents', 'customer_id', s.customer)).length, 0)
  })
  it('another workshop and a mechanic cannot confirm', async () => {
    const s = await scenario()
    for (const [who, user] of [['another workshop', other], ['a mechanic', mechanic]] as const) {
      const r = await confirm(user, s.reply, 'book')
      assert.match(r.error?.message ?? '', /reply_not_found/, who)
    }
    assert.equal((await row('customer_replies', 'id', s.reply)).final_category, null)
    assert.ok(otherWorkshop)
  })
  it('a signed-out caller cannot execute it', async () => {
    const s = await scenario()
    const r = await anonClient().rpc('confirm_reply', { p_reply_id: s.reply, p_final_category: 'book' })
    assert.ok(r.error)
    assert.equal((await row('customer_replies', 'id', s.reply)).final_category, null)
  })
})
describe('migration 4: the category flag is transaction-local', () => {
  it('confirm_reply can set final_category (the flag is on inside it)', async () => {
    const s = await scenario()
    const out = await confirmOk(adviser, s.reply, 'reschedule')
    assert.equal(out.mileage, 'none')
    assert.equal((await row('customer_replies', 'id', s.reply)).final_category, 'reschedule')
  })
  it('a direct update is still refused after confirm_reply has run in an earlier transaction', async () => {
    const a = await scenario()
    const b = await scenario()
    await confirmOk(adviser, a.reply, 'book')
    // Another reply, never confirmed: a direct update of final_category must still be refused.
    const direct = await adviser.client.from('customer_replies').update({ final_category: 'book' }).eq('id', b.reply).select()
    assert.match(direct.error?.message ?? '', /final_category_confirm_only/)
    assert.equal((await row('customer_replies', 'id', b.reply)).final_category, null)
    // The confirmed reply cannot be changed directly either.
    const again = await adviser.client.from('customer_replies').update({ final_category: 'other' }).eq('id', a.reply).select()
    assert.match(again.error?.message ?? '', /reply_already_confirmed/)
    assert.equal((await row('customer_replies', 'id', a.reply)).final_category, 'book')
  })
})
describe('migration 4: stop', () => {
  it('appends a withdrawn row for every channel and purpose, never edits an earlier row, and touches no other customer', async () => {
    const s = await scenario()
    const s2 = await scenario({ customer: s.customer }) // second vehicle and reminder, same customer
    const rec = await makeServiceRecord(owner, cleanup, workshop, s.vehicle)
    const returned = await makeReminder(cleanup, workshop, s.vehicle, rec, { lead_days: 14, status: 'sent', outcome: 'returned' })
    const bystander = await scenario()
    for (const [c, p] of [['whatsapp', 'service_reminders'], ['sms', 'service_reminders'], ['whatsapp', 'marketing']] as const) {
      await addConsent(s.customer, c, p)
      await addConsent(bystander.customer, c, p)
    }
    const before = await rows('consents', 'customer_id', s.customer)
    assert.equal(before.length, 3)
    const out = await confirmOk(adviser, s.reply, 'stop')
    assert.equal(out.mileage, 'none')
    const after = await rows('consents', 'customer_id', s.customer)
    assert.equal(after.length, 6)
    for (const b of before) assert.deepEqual(after.find((a) => a.id === b.id), b, 'earlier consent row is untouched')
    const added = after.filter((a) => !before.some((b) => b.id === a.id))
    assert.deepEqual(
      added.map((a) => `${a.channel}/${a.purpose}/${a.status}/${a.source}`).sort(),
      ['sms/service_reminders/withdrawn/reply_stop', 'whatsapp/marketing/withdrawn/reply_stop', 'whatsapp/service_reminders/withdrawn/reply_stop'],
    )
    for (const a of added) assert.equal(a.captured_by, adviser.id)
    const current = await svc.from('current_consents').select('status').eq('customer_id', s.customer)
    assert.deepEqual([...new Set((current.data ?? []).map((c) => c.status))], ['withdrawn'])
    // Open reminders of this customer, on both vehicles, are opted out. A returned one is not.
    assert.equal((await row('reminders', 'id', s.reminder)).status, 'opted_out')
    assert.equal((await row('reminders', 'id', s2.reminder)).status, 'opted_out')
    assert.equal((await row('reminders', 'id', returned)).status, 'sent')
    // Another customer in the same workshop is untouched.
    assert.equal((await rows('consents', 'customer_id', bystander.customer)).length, 3)
    assert.equal((await row('reminders', 'id', bystander.reminder)).status, 'replied', 'unchanged by the other customer stop')
  })
  it('a customer with no consent rows gets no consent row, and the reminders are still opted out', async () => {
    const s = await scenario()
    await confirmOk(owner, s.reply, 'stop')
    assert.equal((await rows('consents', 'customer_id', s.customer)).length, 0)
    assert.equal((await row('reminders', 'id', s.reminder)).status, 'opted_out')
  })
  it('a failure late in the function rolls everything back', LOCAL_ONLY, async () => {
    const s = await scenario()
    await addConsent(s.customer, 'whatsapp', 'service_reminders')
    // A temporary trigger that fails (with a code the function does not catch) for one marker reading only.
    alwaysLocalQuery(`create or replace function public.confirm_reply_test_boom() returns trigger language plpgsql as $$
      begin if new.reading_km = 777777 then raise exception 'boom' using errcode = '22012'; end if; return new; end; $$`)
    alwaysLocalQuery(`create trigger a_confirm_reply_test_boom before insert on public.odometer_readings
      for each row execute function public.confirm_reply_test_boom()`)
    try {
      const r = await confirm(adviser, s.reply, 'stop', 777777)
      assert.ok(r.error, 'the call must fail as a whole')
    } finally {
      alwaysLocalQuery(`drop trigger if exists a_confirm_reply_test_boom on public.odometer_readings`)
      alwaysLocalQuery(`drop function if exists public.confirm_reply_test_boom()`)
    }
    const reply = await row('customer_replies', 'id', s.reply)
    assert.equal(reply.final_category, null)
    assert.equal(reply.reviewed_by, null)
    assert.equal((await rows('consents', 'customer_id', s.customer)).length, 1, 'no withdrawn row')
    assert.equal((await row('reminders', 'id', s.reminder)).status, 'replied', 'not opted out')
    assert.equal((await rows('odometer_readings', 'vehicle_id', s.vehicle)).length, 0)
  })
})
describe('migration 4: the optional reading', () => {
  it('a saved reading has source customer_reply, confirmed_by the caller and read_at equal to the capture time', async () => {
    const s = await scenario({ mileage: 50_000 })
    const out = await confirmOk(adviser, s.reply, 'book', 52_000)
    assert.deepEqual(out, { mileage: 'saved', previous_reading_km: null })
    const reply = await row('customer_replies', 'id', s.reply)
    const [reading] = await rows('odometer_readings', 'vehicle_id', s.vehicle)
    assert.equal(reading.reading_km, 52_000)
    assert.equal(reading.source, 'customer_reply')
    assert.equal(reading.confirmed_by, adviser.id)
    assert.equal(new Date(reading.read_at as string).getTime(), new Date(reply.created_at as string).getTime())
    const v = await row('vehicles', 'id', s.vehicle)
    assert.equal(v.current_mileage, 52_000)
    assert.equal(new Date(v.mileage_updated_at as string).getTime(), new Date(reply.created_at as string).getTime())
  })
  it('moves the vehicle mileage forward only', async () => {
    const s = await scenario({ mileage: 60_000, readings: [{ km: 40_000, daysAgo: 10 }] })
    const out = await confirmOk(adviser, s.reply, 'book', 45_000)
    assert.equal(out.mileage, 'saved')
    assert.equal((await rows('odometer_readings', 'vehicle_id', s.vehicle)).length, 2, 'the reading is stored')
    assert.equal((await row('vehicles', 'id', s.vehicle)).current_mileage, 60_000, 'the vehicle figure did not move back')
  })
  it('a reading lower than the previous one is refused: decision kept, previous figure returned', async () => {
    const s = await scenario({ mileage: 52_400, readings: [{ km: 52_400, daysAgo: 10 }] })
    const out = await confirmOk(adviser, s.reply, 'book', 50_000)
    assert.deepEqual(out, { mileage: 'refused:reading_lower_than_previous', previous_reading_km: 52_400 })
    assert.equal((await row('customer_replies', 'id', s.reply)).final_category, 'book')
    assert.equal((await rows('odometer_readings', 'vehicle_id', s.vehicle)).length, 1)
    assert.equal((await row('vehicles', 'id', s.vehicle)).current_mileage, 52_400)
  })
  it('an implausible rate is refused with the previous figure', async () => {
    const s = await scenario({ mileage: 52_400, readings: [{ km: 52_400, daysAgo: 2 }] })
    const out = await confirmOk(adviser, s.reply, 'reschedule', 60_000)
    assert.deepEqual(out, { mileage: 'refused:reading_rate_implausible', previous_reading_km: 52_400 })
    assert.equal((await row('customer_replies', 'id', s.reply)).final_category, 'reschedule')
    assert.equal((await rows('odometer_readings', 'vehicle_id', s.vehicle)).length, 1)
  })
  it('a figure above the range is refused with no previous figure', async () => {
    const s = await scenario({ readings: [{ km: 1000, daysAgo: 5 }] })
    const out = await confirmOk(adviser, s.reply, 'other', 1_600_000)
    assert.deepEqual(out, { mileage: 'refused:reading_out_of_range', previous_reading_km: null })
    assert.equal((await row('customer_replies', 'id', s.reply)).final_category, 'other')
  })
  it('a negative figure is refused and keeps the decision', async () => {
    const s = await scenario()
    const out = await confirmOk(adviser, s.reply, 'other', -5)
    assert.equal(out.mileage, 'refused:reading_out_of_range')
    assert.equal(out.previous_reading_km, null)
    assert.equal((await row('customer_replies', 'id', s.reply)).final_category, 'other')
  })
  it('the previous figure ignores a voided reading', async () => {
    const s = await scenario({ readings: [{ km: 30_000, daysAgo: 20 }, { km: 90_000, daysAgo: 10 }] })
    const { error } = await svc.from('odometer_readings').update({ voided_at: new Date().toISOString(), voided_by: owner.id, void_reason: 'Typing mistake' })
      .eq('vehicle_id', s.vehicle).eq('reading_km', 90_000)
    assert.equal(error, null, error?.message)
    const out = await confirmOk(adviser, s.reply, 'book', 20_000)
    assert.deepEqual(out, { mileage: 'refused:reading_lower_than_previous', previous_reading_km: 30_000 })
  })
  it('a refused reading with stop still withdraws consent and opts the reminders out', async () => {
    const s = await scenario({ readings: [{ km: 52_400, daysAgo: 10 }] })
    await addConsent(s.customer, 'whatsapp', 'service_reminders')
    const out = await confirmOk(adviser, s.reply, 'stop', 100)
    assert.equal(out.mileage, 'refused:reading_lower_than_previous')
    assert.equal(out.previous_reading_km, 52_400)
    assert.equal((await rows('consents', 'customer_id', s.customer)).length, 2)
    assert.equal((await row('reminders', 'id', s.reminder)).status, 'opted_out')
    assert.equal((await row('customer_replies', 'id', s.reply)).final_category, 'stop')
  })
})

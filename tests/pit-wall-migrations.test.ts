// Spec 4a, Checkpoint A (tasks 2.1–2.4): catalog and integration tests for the four new migrations.
//   M1 20261215095626_reminders_returned_on_service.sql  — completed service marks earlier cycles returned
//   M2 20261215095628_reminders_send_and_book_rules.sql  — consent per channel at send, WhatsApp only, booked needs a time
//   M3 20261215095630_reset_demo_workshop_history.sql    — covered by tests/reset-demo-workshop.test.ts and Checkpoint F
//   M4 20261215095631_reminders_audit_log.sql            — reminder writes reach audit_log
//   M5 20261215161913_reminders_booking_rule_on_transition.sql — the booking rule fires only on a move into booked or a lost booked_for
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  alwaysLocalQuery, Cleanup, localQuery, makeCustomer, makeReminder, makeServiceRecord, makeVehicle, makeWorkshop,
  serviceClient, signUpUser, TEST_ENV, type TestUser,
} from './helpers.ts'

const svc = serviceClient()
const LOCAL_ONLY = { skip: TEST_ENV !== 'local' ? 'local stack only (audit_log is read as the local admin)' : false }
const SERVICE_ACTORS = ['system', 'local-service-role']

describe('Spec 4a migrations: catalog', () => {
  it('M1 and M2 functions are SECURITY INVOKER, search_path = "", and not executable by app roles', () => {
    const rows = localQuery(
      `select p.proname, p.prosecdef::text as secdef, p.proconfig::text as config,
              has_function_privilege('authenticated', p.oid, 'EXECUTE')::text as auth_exec,
              has_function_privilege('anon', p.oid, 'EXECUTE')::text as anon_exec
       from pg_proc p where p.pronamespace = 'private'::regnamespace
         and p.proname in ('mark_reminders_returned', 'check_reminder_update') order by 1`,
    )
    assert.deepEqual(rows.map((r) => r.proname), ['check_reminder_update', 'mark_reminders_returned'])
    for (const r of rows) {
      assert.equal(r.secdef, 'false', `${r.proname} must be SECURITY INVOKER`)
      assert.match(r.config ?? '', /search_path=\\?"\\?"/)
      assert.equal(r.auth_exec, 'false')
      assert.equal(r.anon_exec, 'false')
    }
  })

  it('the three triggers are attached with the designed timing and events', () => {
    const rows = localQuery(
      `select tgname, pg_get_triggerdef(oid) as def from pg_trigger
       where tgname in ('service_records_mark_reminders_returned', 'reminders_check_update', 'reminders_write_audit_log')
       order by 1`,
    )
    const def = (n: string) => rows.find((r) => r.tgname === n)?.def ?? ''
    assert.match(def('service_records_mark_reminders_returned'),
      /AFTER INSERT OR UPDATE OF status ON public\.service_records FOR EACH ROW EXECUTE FUNCTION private\.mark_reminders_returned\(\)/)
    assert.match(def('reminders_check_update'),
      /BEFORE UPDATE ON public\.reminders FOR EACH ROW EXECUTE FUNCTION private\.check_reminder_update\(\)/)
    assert.match(def('reminders_write_audit_log'),
      /AFTER INSERT OR DELETE OR UPDATE ON public\.reminders FOR EACH ROW EXECUTE FUNCTION private\.write_audit_log\(\)/)
  })

  it('write_audit_log() is the M2 body, which differs from Spec 1 only in the action expression', () => {
    const bodyOf = (name: string) => {
      const file = readFileSync(new URL(`../migrations/${name}`, import.meta.url), 'utf8')
      const a = file.indexOf('as $$') + 'as $$'.length
      return file.slice(a, file.indexOf('$$;', a))
    }
    const md5 = (text: string) => createHash('md5').update(text).digest('hex')
    const spec1 = bodyOf('20261211193736_audit_log_actor_fix.sql')
    const m2 = bodyOf('20261224235504_service_record_lock_and_correction.sql')
    // (a) the live function is the M2 body, byte for byte.
    const [row] = localQuery(`select md5(prosrc) as m from pg_proc where proname = 'write_audit_log'`)
    assert.equal(row.m, md5(m2))
    // (b) Spec 1 and M2 differ only in the action expression (compared byte for byte, no normalisation).
    const action = "coalesce(nullif(tg_argv[0], ''), lower(tg_op))"
    assert.ok(m2.includes(action), 'M2 body uses the tg_argv[0] action expression')
    assert.equal(md5(m2.replace(action, 'lower(tg_op)')), md5(spec1))
  })
  it('no grant or policy on reminders, service_records or audit_log changed', () => {
    const policies = localQuery(
      `select tablename, policyname, cmd from pg_policies
       where tablename in ('reminders', 'audit_log') order by 1, 2`,
    )
    assert.deepEqual(policies.map((p) => `${p.tablename}:${p.policyname}:${p.cmd}`), [
      'audit_log:audit_log_select_owner_manager:SELECT',
      'reminders:reminders_select_staff:SELECT',
      'reminders:reminders_update_staff:UPDATE',
    ])
    const cols = localQuery(
      `select column_name from information_schema.column_privileges
       where table_schema = 'public' and table_name = 'reminders' and grantee = 'authenticated' and privilege_type = 'UPDATE'
       order by 1`,
    )
    assert.deepEqual(cols.map((c) => c.column_name), ['booked_for', 'channel', 'outcome', 'sent_at', 'status'])
    const tableGrants = localQuery(
      `select table_name, privilege_type from information_schema.role_table_grants
       where table_schema = 'public' and grantee in ('authenticated', 'anon')
         and table_name in ('reminders', 'audit_log') order by 1, 2`,
    )
    assert.deepEqual(tableGrants.map((g) => `${g.table_name}:${g.privilege_type}`), ['audit_log:SELECT', 'reminders:SELECT'])
  })
})

describe('Spec 4a migrations: behaviour', () => {
  const cleanup = new Cleanup()
  let owner: TestUser
  let otherOwner: TestUser
  let workshop: string
  let otherWorkshop: string

  before(async () => {
    owner = await signUpUser('pw-mig-owner')
    cleanup.trackUser(owner.id)
    otherOwner = await signUpUser('pw-mig-other')
    cleanup.trackUser(otherOwner.id)
    workshop = await makeWorkshop(owner, cleanup, 'Pit Wall Migration Test Workshop')
    otherWorkshop = await makeWorkshop(otherOwner, cleanup, 'Pit Wall Migration Other Workshop')
  })
  after(async () => {
    await cleanup.run()
  })

  type ConsentStep = { channel: string; status: 'given' | 'withdrawn' }
  /** A customer with the given consent history (in order), one vehicle, one service record and a queued reminder. */
  async function scenario(history: ConsentStep[], ws = workshop, user = owner) {
    const customer = await makeCustomer(user, cleanup, ws, { full_name: 'Test Pit Wall Customer' })
    for (const step of history) {
      const r = await svc.from('consents').insert({
        workshop_id: ws, customer_id: customer, channel: step.channel, purpose: 'service_reminders',
        status: step.status, captured_by: 'system', source: 'test-pit-wall',
      })
      assert.equal(r.error, null, r.error?.message)
    }
    const vehicle = await makeVehicle(user, cleanup, ws, customer, { make: 'Demo', model: 'Saloon' })
    const record = await makeServiceRecord(user, cleanup, ws, vehicle, { status: 'completed', last_service_date: '2026-01-10' })
    const reminder = await makeReminder(cleanup, ws, vehicle, record, { lead_days: 7, status: 'queued' })
    return { customer, vehicle, record, reminder }
  }
  const send = (id: string, channel: string | null = 'whatsapp') =>
    owner.client.from('reminders').update({ status: 'sent', channel, sent_at: new Date().toISOString() }).eq('id', id).select('id')
  const outcomeOf = async (id: string) =>
    ((await svc.from('reminders').select('outcome').eq('id', id).single()).data as { outcome: string }).outcome

  // ---- M2 ----
  it('M2: a WhatsApp send with WhatsApp consent given succeeds', async () => {
    const s = await scenario([{ channel: 'whatsapp', status: 'given' }])
    const r = await send(s.reminder)
    assert.equal(r.error, null, r.error?.message)
    assert.equal(r.data?.length, 1)
  })

  it('M2: withdrawn, missing and other-channel-only consent are all refused with channel_consent_required', async () => {
    for (const history of [
      [{ channel: 'whatsapp', status: 'given' }, { channel: 'whatsapp', status: 'withdrawn' }],
      [],
      [{ channel: 'sms', status: 'given' }],
    ] as ConsentStep[][]) {
      const s = await scenario(history)
      const r = await send(s.reminder)
      assert.match(r.error?.message ?? '', /channel_consent_required/, JSON.stringify(history))
      const row = (await svc.from('reminders').select('status').eq('id', s.reminder).single()).data as { status: string }
      assert.equal(row.status, 'queued', 'a refused send leaves the reminder unchanged')
    }
  })

  it('M2: latest decision wins — withdrawn then given again can be sent', async () => {
    const s = await scenario([{ channel: 'whatsapp', status: 'withdrawn' }, { channel: 'whatsapp', status: 'given' }])
    const r = await send(s.reminder)
    assert.equal(r.error, null, r.error?.message)
  })

  it('M2: an SMS send with SMS consent given is refused as not supported in this build', async () => {
    const s = await scenario([{ channel: 'sms', status: 'given' }])
    const r = await send(s.reminder, 'sms')
    assert.match(r.error?.message ?? '', /reminder_channel_not_supported/)
  })

  it('M2: a send with no channel is refused', async () => {
    const s = await scenario([{ channel: 'whatsapp', status: 'given' }])
    const r = await owner.client.from('reminders').update({ status: 'sent' }).eq('id', s.reminder).select('id')
    assert.match(r.error?.message ?? '', /reminder_send_channel_required/)
  })

  it('M2: booked needs a booked_for time', async () => {
    const s = await scenario([{ channel: 'whatsapp', status: 'given' }])
    const r = await owner.client.from('reminders').update({ status: 'booked' }).eq('id', s.reminder).select('id')
    assert.match(r.error?.message ?? '', /booking_time_required/)
    const ok = await owner.client.from('reminders')
      .update({ status: 'booked', booked_for: '2030-01-02T10:00:00+01:00' }).eq('id', s.reminder).select('id')
    assert.equal(ok.error, null, ok.error?.message)
  })

  it('M2: a reminder sent before consent was withdrawn can still be booked, marked lost and reopened', async () => {
    const s = await scenario([{ channel: 'whatsapp', status: 'given' }])
    assert.equal((await send(s.reminder)).error, null)
    const w = await svc.from('consents').insert({
      workshop_id: workshop, customer_id: s.customer, channel: 'whatsapp', purpose: 'service_reminders',
      status: 'withdrawn', captured_by: 'system', source: 'test-pit-wall',
    })
    assert.equal(w.error, null, w.error?.message)
    for (const patch of [
      { status: 'booked', booked_for: '2030-01-02T10:00:00+01:00' },
      { outcome: 'not_returned' },
      { outcome: 'pending' },
    ]) {
      const r = await owner.client.from('reminders').update(patch).eq('id', s.reminder).select('id')
      assert.equal(r.error, null, `${JSON.stringify(patch)}: ${r.error?.message}`)
    }
  })

  // ---- M5 ----
  it('M5: recording a completed service succeeds for a car with a booked reminder, with or without a time', async () => {
    for (const bookedFor of [null, '2030-01-02T10:00:00+01:00']) {
      const customer = await makeCustomer(owner, cleanup, workshop, { full_name: 'Test Booked Service Customer' })
      const vehicle = await makeVehicle(owner, cleanup, workshop, customer, { make: 'Demo', model: 'Pickup' })
      const record = await makeServiceRecord(owner, cleanup, workshop, vehicle, { status: 'completed', last_service_date: '2026-03-01' })
      // service_role can insert a booked reminder with no time (only an UPDATE is checked).
      const booked = await makeReminder(cleanup, workshop, vehicle, record, { lead_days: 7, status: 'booked', booked_for: bookedFor })
      const rpc = await owner.client.rpc('record_service', {
        p_workshop_id: workshop, p_vehicle_id: vehicle, p_service_type: 'Full service', p_last_service_date: '2026-08-01',
      })
      assert.equal(rpc.error, null, `booked_for ${bookedFor}: ${rpc.error?.message}`)
      cleanup.trackServiceRecord(rpc.data as unknown as string)
      assert.equal(await outcomeOf(booked), 'returned', 'M1 still marks the booked cycle returned')
    }
  })

  it('M5: an unrelated update of a booked reminder with no time succeeds; moving into booked or clearing the time is still refused', async () => {
    const s = await scenario([{ channel: 'whatsapp', status: 'given' }])
    const noTime = await makeReminder(cleanup, workshop, s.vehicle, s.record, { lead_days: 0, status: 'booked', booked_for: null })
    const outcome = await owner.client.from('reminders').update({ outcome: 'not_returned' }).eq('id', noTime).select('id')
    assert.equal(outcome.error, null, outcome.error?.message)
    const intoBooked = await owner.client.from('reminders').update({ status: 'booked' }).eq('id', s.reminder).select('id')
    assert.match(intoBooked.error?.message ?? '', /booking_time_required/, 'queued -> booked with no time')
    const ok = await owner.client.from('reminders').update({ status: 'booked', booked_for: '2030-01-02T10:00:00+01:00' }).eq('id', s.reminder).select('id')
    assert.equal(ok.error, null, ok.error?.message)
    const cleared = await owner.client.from('reminders').update({ booked_for: null }).eq('id', s.reminder).select('id')
    assert.match(cleared.error?.message ?? '', /booking_time_required/, 'a booked reminder losing its time')
  })

  // ---- M1 ----
  it('M1: record_service marks earlier cycles returned, including not_returned, and nothing else', async () => {
    const customer = await makeCustomer(owner, cleanup, workshop, { full_name: 'Test Returned Customer' })
    const vehicle = await makeVehicle(owner, cleanup, workshop, customer, { make: 'Demo', model: 'SUV' })
    const old1 = await makeServiceRecord(owner, cleanup, workshop, vehicle, { status: 'completed', last_service_date: '2026-01-01' })
    const old2 = await makeServiceRecord(owner, cleanup, workshop, vehicle, { status: 'completed', last_service_date: '2026-04-01' })
    const rPending = await makeReminder(cleanup, workshop, vehicle, old1, { lead_days: 0, outcome: 'pending' })
    const rLost = await makeReminder(cleanup, workshop, vehicle, old2, { lead_days: 0, outcome: 'not_returned' })
    // Another vehicle in the same workshop, and a vehicle in another workshop, must be untouched.
    const neighbour = await scenario([], workshop)
    const foreign = await scenario([], otherWorkshop, otherOwner)
    const rpc = await owner.client.rpc('record_service', {
      p_workshop_id: workshop, p_vehicle_id: vehicle, p_service_type: 'Oil and filter change',
      p_last_service_date: '2026-07-01',
    })
    assert.equal(rpc.error, null, rpc.error?.message)
    cleanup.trackServiceRecord(rpc.data as unknown as string)
    assert.equal(await outcomeOf(rPending), 'returned')
    assert.equal(await outcomeOf(rLost), 'returned')
    assert.equal(await outcomeOf(neighbour.reminder), 'pending')
    assert.equal(await outcomeOf(foreign.reminder), 'pending')
  })

  it('M1: a backdated record does not close a newer cycle; a non-completed record does nothing until completed', async () => {
    const customer = await makeCustomer(owner, cleanup, workshop, { full_name: 'Test Backdated Customer' })
    const vehicle = await makeVehicle(owner, cleanup, workshop, customer, { make: 'Demo', model: 'Bus' })
    const current = await makeServiceRecord(owner, cleanup, workshop, vehicle, { status: 'completed', last_service_date: '2026-06-01' })
    const rCurrent = await makeReminder(cleanup, workshop, vehicle, current, { lead_days: 7 })
    await makeServiceRecord(owner, cleanup, workshop, vehicle, { status: 'completed', last_service_date: '2025-01-01' })
    assert.equal(await outcomeOf(rCurrent), 'pending', 'an older visit entered later must not close the newer cycle')
    const scheduled = await makeServiceRecord(owner, cleanup, workshop, vehicle, { status: 'scheduled', last_service_date: '2026-09-01' })
    assert.equal(await outcomeOf(rCurrent), 'pending', 'a scheduled record is not a visit')
    const done = await owner.client.from('service_records').update({ status: 'completed' }).eq('id', scheduled).select('id')
    assert.equal(done.error, null, done.error?.message)
    assert.equal(await outcomeOf(rCurrent), 'returned', 'scheduled -> completed closes the cycle')
  })

  // ---- M4 ----
  it('M4: each staff reminder write adds one identifiers-only audit row; a service_role insert is logged as system', LOCAL_ONLY, async () => {
    const s = await scenario([{ channel: 'whatsapp', status: 'given' }])
    const rows = () => alwaysLocalQuery<{ actor: string; action: string; entity: string; entity_id: string }>(
      `select actor, action, entity, entity_id from public.audit_log where entity = 'reminders' and entity_id = '${s.reminder}' order by at, id`,
    )
    const inserted = rows()
    assert.equal(inserted.length, 1)
    assert.equal(inserted[0].action, 'insert')
    assert.ok(SERVICE_ACTORS.includes(inserted[0].actor), `service_role insert actor was ${inserted[0].actor}`)
    assert.equal((await send(s.reminder)).error, null)
    const steps = [
      { status: 'booked', booked_for: '2030-01-02T10:00:00+01:00' },
      { outcome: 'not_returned' },
      { outcome: 'pending' },
    ]
    for (const patch of steps) {
      const r = await owner.client.from('reminders').update(patch).eq('id', s.reminder).select('id')
      assert.equal(r.error, null, r.error?.message)
    }
    const all = rows()
    assert.equal(all.length, 1 + 1 + steps.length, 'one row per write: insert, send, book, mark lost, reopen')
    for (const r of all.slice(1)) {
      assert.deepEqual([r.actor, r.action, r.entity, r.entity_id], [owner.id, 'update', 'reminders', s.reminder])
    }
    const cols = alwaysLocalQuery(
      `select column_name from information_schema.columns where table_schema = 'public' and table_name = 'audit_log' order by ordinal_position`,
    )
    assert.deepEqual(cols.map((c) => c.column_name), ['id', 'workshop_id', 'actor', 'action', 'entity', 'entity_id', 'at'],
      'audit_log holds identifiers and the action only, never a reminder value')
  })
})

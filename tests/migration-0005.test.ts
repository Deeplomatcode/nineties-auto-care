// Task 6.1: example tests for migration 0005 (reminders, customer_replies).
// Requirements: 12.3, 12.4, 12.5, 12.7, 18.1
import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  Cleanup, localQuery, makeCustomer, makeCustomerReply, makeReminder, makeServiceRecord, makeVehicle, makeWorkshop,
  serviceClient, signUpUser, type TestUser,
} from './helpers.ts'

const svc = serviceClient()
const cleanup = new Cleanup()
let owner: TestUser
let workshop: string
let vehicle: string
let record: string

before(async () => {
  owner = await signUpUser('owner')
  cleanup.trackUser(owner.id)
  workshop = await makeWorkshop(owner, cleanup)
  const customer = await makeCustomer(owner, cleanup, workshop)
  vehicle = await makeVehicle(owner, cleanup, workshop, customer)
  record = await makeServiceRecord(owner, cleanup, workshop, vehicle)
})
after(async () => {
  await cleanup.run()
})

describe('migration 0005: catalog', () => {
  it('both tables exist with RLS on', () => {
    const rows = localQuery(
      `select relname, relrowsecurity from pg_class
       where relnamespace = 'public'::regnamespace and relname in ('reminders','customer_replies') order by relname`,
    )
    assert.deepEqual(rows.map((r) => [r.relname, r.relrowsecurity]), [['customer_replies', 't'], ['reminders', 't']])
  })

  it('no INSERT grant on reminders to authenticated or anon, at table or column level', () => {
    const table = localQuery(
      `select r.role_name, has_table_privilege(r.role_name, 'public.reminders', 'INSERT')::text as ins
       from (values ('authenticated'), ('anon')) r(role_name)`,
    )
    for (const r of table) assert.equal(r.ins, 'false', `${r.role_name} table INSERT`)
    const cols = localQuery(
      `select r.role_name, a.attname, has_column_privilege(r.role_name, 'public.reminders', a.attname, 'INSERT')::text as ins
       from (values ('authenticated'), ('anon')) r(role_name), pg_attribute a
       where a.attrelid = 'public.reminders'::regclass and a.attnum > 0 and not a.attisdropped`,
    )
    assert.ok(cols.length > 0)
    for (const c of cols) assert.equal(c.ins, 'false', `${c.role_name} INSERT on ${c.attname}`)
  })

  it('UPDATE on reminders is scoped to exactly status, outcome, sent_at, channel, booked_for', () => {
    const rows = localQuery(
      `select a.attname from pg_attribute a
       where a.attrelid = 'public.reminders'::regclass and a.attnum > 0 and not a.attisdropped
         and has_column_privilege('authenticated', 'public.reminders', a.attname, 'UPDATE')
       order by a.attname`,
    )
    assert.deepEqual(rows.map((r) => r.attname), ['booked_for', 'channel', 'outcome', 'sent_at', 'status'])
    const anon = localQuery(
      `select a.attname from pg_attribute a
       where a.attrelid = 'public.reminders'::regclass and a.attnum > 0 and not a.attisdropped
         and has_column_privilege('anon', 'public.reminders', a.attname, 'UPDATE')`,
    )
    assert.deepEqual(anon, [])
    assert.equal(
      localQuery(`select has_table_privilege('authenticated', 'public.reminders', 'UPDATE')::text as u`)[0].u,
      'false',
      'no table-level UPDATE',
    )
  })

  it('UPDATE on customer_replies excludes id, reminder_id and workshop_id only', () => {
    const rows = localQuery(
      `select a.attname from pg_attribute a
       where a.attrelid = 'public.customer_replies'::regclass and a.attnum > 0 and not a.attisdropped
         and not has_column_privilege('authenticated', 'public.customer_replies', a.attname, 'UPDATE')
       order by a.attname`,
    )
    assert.deepEqual(rows.map((r) => r.attname), ['id', 'reminder_id', 'workshop_id'])
  })

  it('no DELETE grant on reminders or customer_replies for authenticated or anon', () => {
    const rows = localQuery(
      `select t.tbl, r.role_name, has_table_privilege(r.role_name, t.tbl, 'DELETE')::text as del
       from (values ('public.reminders'), ('public.customer_replies')) t(tbl),
            (values ('authenticated'), ('anon')) r(role_name)`,
    )
    assert.equal(rows.length, 4)
    for (const r of rows) assert.equal(r.del, 'false', `${r.role_name} must not delete from ${r.tbl}`)
  })

  it('anon has no access to either table', () => {
    const rows = localQuery(
      `select t.tbl, p.priv, has_table_privilege('anon', t.tbl, p.priv)::text as has
       from (values ('public.reminders'), ('public.customer_replies')) t(tbl),
            (values ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE')) p(priv)`,
    )
    for (const r of rows) assert.equal(r.has, 'false', `anon ${r.priv} on ${r.tbl}`)
  })

  it('no policy mentions mechanic; reminders has no INSERT policy', () => {
    const policies = localQuery(
      `select tablename, cmd, qual, with_check from pg_policies where tablename in ('reminders','customer_replies')`,
    )
    for (const p of policies) assert.ok(!/mechanic/.test(`${p.qual}${p.with_check}`), `${p.tablename} ${p.cmd}`)
    assert.deepEqual(
      policies.filter((p) => p.tablename === 'reminders').map((p) => p.cmd).sort(),
      ['SELECT', 'UPDATE'],
    )
    assert.deepEqual(
      policies.filter((p) => p.tablename === 'customer_replies').map((p) => p.cmd).sort(),
      ['INSERT', 'SELECT', 'UPDATE'],
    )
  })

  it('workshop_id-immutability trigger is attached to both tables', () => {
    const rows = localQuery(
      `select tgrelid::regclass::text as tbl from pg_trigger
       where tgrelid in ('public.reminders'::regclass, 'public.customer_replies'::regclass) and not tgisinternal and tgname not like '%write_audit_log'
         -- Spec 4a migration M2 adds reminders_check_update; match the workshop_id trigger by name so it does not count here.
         and tgname like '%block_workshop_id_change' order by 1`,
    )
    assert.deepEqual(rows.map((r) => r.tbl), ['customer_replies', 'reminders'])
  })
})

describe('migration 0005: fixed scenarios', () => {
  it("a reminder inserted without outcome stores 'pending'", async () => {
    const id = await makeReminder(cleanup, workshop, vehicle, record, { lead_days: 30 })
    const { data, error } = await svc.from('reminders').select('outcome').eq('id', id).single()
    assert.equal(error, null)
    assert.equal((data as { outcome: string }).outcome, 'pending')
  })

  it('booked_for is null on insert and can only be set by update', async () => {
    const id = await makeReminder(cleanup, workshop, vehicle, record, { lead_days: 14 })
    const before = (await svc.from('reminders').select('booked_for').eq('id', id).single()).data as { booked_for: string | null }
    assert.equal(before.booked_for, null)
    const when = '2030-02-03T09:30:00+00:00'
    const up = await owner.client.from('reminders').update({ booked_for: when, status: 'booked' }).eq('id', id).select('booked_for')
    assert.equal(up.error, null, up.error?.message)
    assert.equal(up.data?.length, 1)
    const after = (await svc.from('reminders').select('booked_for').eq('id', id).single()).data as { booked_for: string }
    assert.equal(Date.parse(after.booked_for), Date.parse(when))
  })

  it('a service_role client can insert into reminders; an authenticated client cannot', async () => {
    const viaService = await makeReminder(cleanup, workshop, vehicle, record, { lead_days: 0 })
    assert.ok(viaService)
    const attempt = await owner.client
      .from('reminders')
      .insert({ workshop_id: workshop, vehicle_id: vehicle, service_record_id: record, trigger: 'date', lead_days: 7, due_on: '2030-01-01' })
      .select('id')
    if (attempt.data) for (const r of attempt.data as { id: string }[]) cleanup.trackReminder(r.id)
    assert.ok(attempt.error, 'authenticated insert must be rejected')
    const rows = (await svc.from('reminders').select('id').eq('service_record_id', record).eq('lead_days', 7)).data as unknown[]
    assert.equal(rows.length, 0)
  })

  it('a customer reply inserted without needs_callback stores false', async () => {
    const reminder = await makeReminder(cleanup, workshop, vehicle, record, { lead_days: 7 })
    const id = await makeCustomerReply(owner, cleanup, workshop, reminder)
    const { data, error } = await svc.from('customer_replies').select('needs_callback').eq('id', id).single()
    assert.equal(error, null)
    assert.equal((data as { needs_callback: boolean }).needs_callback, false)
  })
})

describe('migration 0005: customer_replies reminder_id and reviewed_by rules', () => {
  const rcleanup = new Cleanup()
  const staff: Record<string, TestUser> = {}
  let rWorkshop: string
  let reminderA: string
  let reminderB: string

  before(async () => {
    try {
      for (const label of ['rowner', 'rmanager', 'radviser']) {
        staff[label] = await signUpUser(label)
        rcleanup.trackUser(staff[label].id)
      }
      rWorkshop = await makeWorkshop(staff.rowner, rcleanup)
      for (const [label, role] of [['rmanager', 'manager'], ['radviser', 'service_adviser']] as const) {
        const { error } = await svc.from('workshop_members').insert({ workshop_id: rWorkshop, user_id: staff[label].id, role })
        if (error) throw new Error(`membership setup failed: ${error.message}`)
      }
      const customer = await makeCustomer(staff.rowner, rcleanup, rWorkshop)
      const veh = await makeVehicle(staff.rowner, rcleanup, rWorkshop, customer)
      const rec = await makeServiceRecord(staff.rowner, rcleanup, rWorkshop, veh)
      reminderA = await makeReminder(rcleanup, rWorkshop, veh, rec, { lead_days: 30 })
      reminderB = await makeReminder(rcleanup, rWorkshop, veh, rec, { lead_days: 14 })
    } catch (e) {
      await rcleanup.run().catch(() => {})
      throw e
    }
  })
  after(async () => {
    await rcleanup.run()
  })

  const callers = [
    ['owner', 'rowner'],
    ['manager', 'rmanager'],
    ['service_adviser', 'radviser'],
  ] as const

  for (const [role, label] of callers) {
    it(`${role}: cannot change reminder_id of an existing reply`, async () => {
      const user = staff[label]
      const id = await makeCustomerReply(user, rcleanup, rWorkshop, reminderA)
      const res = await user.client.from('customer_replies').update({ reminder_id: reminderB }).eq('id', id).select('id')
      assert.ok(res.error, 'reminder_id update must be rejected')
      const row = (await svc.from('customer_replies').select('reminder_id').eq('id', id).single()).data as { reminder_id: string }
      assert.equal(row.reminder_id, reminderA)
    })

    it(`${role}: cannot attribute reviewed_by to another user (insert or update)`, async () => {
      const user = staff[label]
      const other = staff[label === 'rowner' ? 'rmanager' : 'rowner']
      const ins = await user.client
        .from('customer_replies')
        .insert({ workshop_id: rWorkshop, reminder_id: reminderA, reviewed_by: other.id })
        .select('id')
      if (ins.data) for (const r of ins.data as { id: string }[]) rcleanup.trackCustomerReply(r.id)
      assert.ok(ins.error, 'insert with another reviewed_by must be rejected')

      const id = await makeCustomerReply(user, rcleanup, rWorkshop, reminderA)
      const upd = await user.client.from('customer_replies').update({ reviewed_by: other.id }).eq('id', id).select('id')
      assert.ok(upd.error, 'update with another reviewed_by must be rejected')
      const row = (await svc.from('customer_replies').select('reviewed_by').eq('id', id).single()).data as { reviewed_by: string | null }
      assert.equal(row.reviewed_by, null)
    })

    it(`${role}: can set reviewed_by to own id or null (insert and update)`, async () => {
      const user = staff[label]
      const own = await user.client
        .from('customer_replies')
        .insert({ workshop_id: rWorkshop, reminder_id: reminderA, reviewed_by: user.id })
        .select('id, reviewed_by')
        .single()
      assert.equal(own.error, null, own.error?.message)
      const ownRow = own.data as { id: string; reviewed_by: string }
      rcleanup.trackCustomerReply(ownRow.id)
      assert.equal(ownRow.reviewed_by, user.id)

      const nul = await user.client
        .from('customer_replies')
        .insert({ workshop_id: rWorkshop, reminder_id: reminderA, reviewed_by: null })
        .select('id, reviewed_by')
        .single()
      assert.equal(nul.error, null, nul.error?.message)
      const nulRow = nul.data as { id: string; reviewed_by: string | null }
      rcleanup.trackCustomerReply(nulRow.id)
      assert.equal(nulRow.reviewed_by, null)

      // Update: set to own id, then clear back to null.
      const setOwn = await user.client.from('customer_replies').update({ reviewed_by: user.id }).eq('id', nulRow.id).select('reviewed_by')
      assert.equal(setOwn.error, null, setOwn.error?.message)
      assert.equal((setOwn.data as { reviewed_by: string }[])[0]?.reviewed_by, user.id)
      const clear = await user.client.from('customer_replies').update({ reviewed_by: null }).eq('id', nulRow.id).select('reviewed_by')
      assert.equal(clear.error, null, clear.error?.message)
      assert.equal((clear.data as { reviewed_by: string | null }[])[0]?.reviewed_by, null)
    })
  }
})

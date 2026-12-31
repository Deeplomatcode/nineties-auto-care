// Task 5.1: example tests for migration 0004 (service_records, service_costs).
// Requirements: 11.6, 11.8, 11.9, 11.10
import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  Cleanup, localQuery, makeCustomer, makeServiceCost, makeServiceRecord, makeVehicle, makeWorkshop, serviceClient, signUpUser,
  type TestUser,
} from './helpers.ts'

const columnsOf = (table: string) =>
  localQuery(
    `select column_name, column_default, is_nullable from information_schema.columns
     where table_schema = 'public' and table_name = '${table}'`,
  )

describe('migration 0004: catalog', () => {
  it('both tables exist with RLS on', () => {
    const rows = localQuery(
      `select relname, relrowsecurity from pg_class
       where relnamespace = 'public'::regnamespace and relname in ('service_records','service_costs') order by relname`,
    )
    assert.deepEqual(rows.map((r) => [r.relname, r.relrowsecurity]), [['service_costs', 't'], ['service_records', 't']])
  })

  it('labour_cost, total_cost and invoice_reference exist only on service_costs', () => {
    const costs = columnsOf('service_costs').map((c) => c.column_name)
    const records = columnsOf('service_records').map((c) => c.column_name)
    for (const c of ['labour_cost', 'total_cost', 'invoice_reference']) {
      assert.ok(costs.includes(c), `service_costs.${c} exists`)
      assert.ok(!records.includes(c), `service_records.${c} must not exist`)
    }
  })

  it('warranty_period_days exists on service_records', () => {
    assert.ok(columnsOf('service_records').some((c) => c.column_name === 'warranty_period_days'))
  })

  it("photos is not null and defaults to '[]'", () => {
    const photos = columnsOf('service_records').find((c) => c.column_name === 'photos')
    assert.ok(photos, 'photos column exists')
    assert.equal(photos.is_nullable, 'NO')
    assert.match(photos.column_default ?? '', /^'\[\]'::jsonb$/)
  })

  it('photos appears in no check constraint, policy, function, view or index', () => {
    const checks = localQuery(
      `select conname from pg_constraint
       where conrelid in ('public.service_records'::regclass, 'public.service_costs'::regclass)
         and contype = 'c' and pg_get_constraintdef(oid) ilike '%photos%'`,
    )
    assert.deepEqual(checks, [])
    const policies = localQuery(
      `select policyname from pg_policies
       where schemaname = 'public' and (coalesce(qual,'') ilike '%photos%' or coalesce(with_check,'') ilike '%photos%')`,
    )
    assert.deepEqual(policies, [])
    const funcs = localQuery(
      `select n.nspname || '.' || p.proname as qualified from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname in ('public','private') and p.prosrc ilike '%photos%' order by 1`,
    )
    // M2 (service record lock and correction): these two functions legitimately compare/copy photos.
    const PHOTOS_ALLOWED = ['private.lock_passport_records', 'public.correct_service_record']
    assert.deepEqual(funcs.map((f) => f.qualified).filter((q) => !PHOTOS_ALLOWED.includes(q ?? '')), [])
    const views = localQuery(
      `select viewname from pg_views where schemaname in ('public','private') and definition ilike '%photos%'`,
    )
    assert.deepEqual(views, [])
    const idx = localQuery(
      `select indexname from pg_indexes where schemaname = 'public'
       and tablename in ('service_records','service_costs') and indexdef ilike '%photos%'`,
    )
    assert.deepEqual(idx, [])
  })

  it('no DELETE grant on either table for any role', () => {
    const rows = localQuery(
      `select t.tbl, r.role_name, has_table_privilege(r.role_name, t.tbl, 'DELETE')::text as del
       from (values ('public.service_records'), ('public.service_costs')) t(tbl),
            (values ('authenticated'), ('anon')) r(role_name)`,
    )
    assert.equal(rows.length, 4)
    for (const r of rows) assert.equal(r.del, 'false', `${r.role_name} must not delete from ${r.tbl}`)
  })

  it('UPDATE is column-scoped and excludes id, workshop_id and the generated columns', () => {
    const rows = localQuery(
      `select c.tbl, c.col, has_column_privilege('authenticated', c.tbl, c.col, 'UPDATE')::text as upd
       from (values
         ('public.service_records','id'), ('public.service_records','workshop_id'),
         ('public.service_records','next_due_date'), ('public.service_records','next_due_mileage'),
         ('public.service_records','last_service_date'), ('public.service_records','photos'),
         ('public.service_costs','id'), ('public.service_costs','workshop_id'),
         ('public.service_costs','total_cost')) c(tbl, col)`,
    )
    const denied = ['id', 'workshop_id', 'next_due_date', 'next_due_mileage']
    for (const r of rows) {
      assert.equal(r.upd, denied.includes(r.col ?? '') ? 'false' : 'true', `${r.tbl}.${r.col}`)
    }
  })

  it('mechanic has no policy path to service_costs; service_records is readable by all roles', () => {
    const costs = localQuery(`select policyname, cmd, qual, with_check from pg_policies where tablename = 'service_costs'`)
    assert.equal(costs.length, 3)
    for (const p of costs) assert.ok(!/mechanic/.test(`${p.qual}${p.with_check}`), `${p.policyname} must not mention mechanic`)
    const records = localQuery(`select cmd, qual, with_check from pg_policies where tablename = 'service_records'`)
    assert.equal(records.length, 3)
    const sel = records.find((p) => p.cmd === 'SELECT')
    assert.match(sel?.qual ?? '', /mechanic/)
    for (const p of records.filter((p) => p.cmd !== 'SELECT')) assert.ok(!/mechanic/.test(`${p.qual}${p.with_check}`))
  })

  it('workshop_id-immutability trigger is attached to both tables', () => {
    const rows = localQuery(
      `select tgrelid::regclass::text as tbl from pg_trigger
       where tgrelid in ('public.service_records'::regclass, 'public.service_costs'::regclass) and not tgisinternal and tgname not like '%write_audit_log'
         -- Spec 4a migration M1 adds service_records_mark_reminders_returned; match the workshop_id trigger by name so it does not count here.
         and tgname like '%block_workshop_id_change' order by 1`,
    )
    assert.deepEqual(rows.map((r) => r.tbl), ['service_costs', 'service_records'])
  })
})

// Parent links are immutable: UPDATE grants exclude vehicle_id / service_record_id.
describe('migration 0004: parent links cannot be repointed', () => {
  const ROLES = ['owner', 'manager', 'service_adviser'] as const
  const cleanup = new Cleanup()
  const users: Record<string, TestUser> = {}
  let workshop: string
  let vehicleA: string
  let vehicleB: string
  let recordA: string
  let recordB: string
  let costA: string

  before(async () => {
    const svc = serviceClient()
    for (const label of ROLES) {
      users[label] = await signUpUser(label)
      cleanup.trackUser(users[label].id)
    }
    workshop = await makeWorkshop(users.owner, cleanup)
    for (const role of ['manager', 'service_adviser'] as const) {
      const { error } = await svc.from('workshop_members').insert({ workshop_id: workshop, user_id: users[role].id, role })
      if (error) throw new Error(`membership setup failed: ${error.message}`)
    }
    const customer = await makeCustomer(users.owner, cleanup, workshop)
    vehicleA = await makeVehicle(users.owner, cleanup, workshop, customer, { make: 'Orbit' })
    vehicleB = await makeVehicle(users.owner, cleanup, workshop, customer, { make: 'Orbit', model: 'Hatch Two' })
    recordA = await makeServiceRecord(users.owner, cleanup, workshop, vehicleA)
    recordB = await makeServiceRecord(users.owner, cleanup, workshop, vehicleA)
    costA = await makeServiceCost(users.owner, cleanup, workshop, recordA)
  })
  after(async () => {
    await cleanup.run()
  })

  for (const role of ROLES) {
    it(`${role} cannot change service_records.vehicle_id`, async () => {
      const res = await users[role].client.from('service_records').update({ vehicle_id: vehicleB }).eq('id', recordA).select('id')
      assert.ok(res.error, 'update must be rejected')
      const row = await serviceClient().from('service_records').select('vehicle_id').eq('id', recordA).single()
      assert.equal((row.data as { vehicle_id: string }).vehicle_id, vehicleA)
    })

    it(`${role} cannot change service_costs.service_record_id`, async () => {
      const res = await users[role].client.from('service_costs').update({ service_record_id: recordB }).eq('id', costA).select('id')
      assert.ok(res.error, 'update must be rejected')
      const row = await serviceClient().from('service_costs').select('service_record_id').eq('id', costA).single()
      assert.equal((row.data as { service_record_id: string }).service_record_id, recordA)
    })
  }
})

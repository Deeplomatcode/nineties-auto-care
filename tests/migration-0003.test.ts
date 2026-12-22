// Task 4.1: example tests for migration 0003 (vehicles, odometer_readings).
// Requirements: 10.2, 10.3, 10.4, 10.5, 10.6
import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { Cleanup, localQuery, makeCustomer, makeVehicle, makeWorkshop, serviceClient, signUpUser, type TestUser } from './helpers.ts'

describe('migration 0003: catalog', () => {
  it('both tables exist with RLS on', () => {
    const rows = localQuery(
      `select relname, relrowsecurity from pg_class
       where relnamespace = 'public'::regnamespace and relname in ('vehicles','odometer_readings') order by relname`,
    )
    assert.deepEqual(rows.map((r) => [r.relname, r.relrowsecurity]), [['odometer_readings', 't'], ['vehicles', 't']])
  })

  it('no DELETE grant on odometer_readings or vehicles; odometer UPDATE only on the three void columns (Spec 4b migration 3)', () => {
    const rows = localQuery(
      `select t.tbl, r.role_name,
              has_table_privilege(r.role_name, t.tbl, 'DELETE')::text as del,
              has_any_column_privilege(r.role_name, t.tbl, 'UPDATE')::text as upd
       from (values ('public.vehicles'), ('public.odometer_readings')) t(tbl),
            (values ('authenticated'), ('anon')) r(role_name)`,
    )
    assert.equal(rows.length, 4)
    for (const r of rows) {
      assert.equal(r.del, 'false', `${r.role_name} must not delete from ${r.tbl}`)
      if (r.role_name === 'anon') assert.equal(r.upd, 'false')
    }
    // Spec 4b migration 3: authenticated may update only voided_at, voided_by and void_reason.
    const cols = localQuery<{ column_name: string }>(
      `select column_name from information_schema.column_privileges
       where table_schema = 'public' and table_name = 'odometer_readings'
         and grantee = 'authenticated' and privilege_type = 'UPDATE' order by 1`,
    )
    assert.deepEqual(cols.map((c) => c.column_name), ['void_reason', 'voided_at', 'voided_by'])
  })

  it('vehicles UPDATE is column-scoped and excludes id and workshop_id', () => {
    const cols = ['customer_id', 'make', 'model', 'year', 'vehicle_use', 'plate_normalised', 'vin', 'fuel_type',
      'current_mileage', 'mileage_updated_at', 'km_per_day', 'km_per_day_source', 'notes']
    const list = ['id', 'workshop_id', ...cols].map((c) => `('${c}')`).join(',')
    const rows = localQuery(
      `select c.col, has_column_privilege('authenticated', 'public.vehicles', c.col, 'UPDATE')::text as upd
       from (values ${list}) c(col)`,
    )
    const by = Object.fromEntries(rows.map((r) => [r.col, r.upd]))
    for (const c of ['id', 'workshop_id']) assert.equal(by[c], 'false', c)
    for (const c of cols) assert.equal(by[c], 'true', c)
  })

  it('vehicles has plain indexes on (workshop_id, plate_normalised) and (workshop_id, vin)', () => {
    const idx = localQuery(`select indexdef from pg_indexes where schemaname = 'public' and tablename = 'vehicles'`)
    for (const cols of ['workshop_id, plate_normalised', 'workshop_id, vin']) {
      assert.ok(
        idx.some((i) => (i.indexdef ?? '').includes(`(${cols})`) && !/UNIQUE/.test(i.indexdef ?? '')),
        `index on (${cols})`,
      )
    }
    assert.ok(idx.some((i) => /UNIQUE/.test(i.indexdef ?? '') && /\(workshop_id, id\)/.test(i.indexdef ?? '')))
  })

  it('workshop_id-immutability trigger is attached to both tables', () => {
    const rows = localQuery(
      `select tgrelid::regclass::text as tbl from pg_trigger
       where tgrelid in ('public.vehicles'::regclass, 'public.odometer_readings'::regclass) and not tgisinternal and tgname not like '%write_audit_log'
         -- Spec 3 migration 2 adds odometer_readings_block_error_pct_change; match the
         -- workshop_id trigger by name so that trigger does not count here.
         and tgname like '%block_workshop_id_change' order by 1`,
    )
    assert.deepEqual(rows.map((r) => r.tbl), ['odometer_readings', 'vehicles'])
  })
})

describe('migration 0003: scenarios', () => {
  const cleanup = new Cleanup()
  const svc = serviceClient()
  let owner: TestUser
  let workshop: string
  let customer: string

  before(async () => {
    owner = await signUpUser('owner')
    cleanup.trackUser(owner.id)
    workshop = await makeWorkshop(owner, cleanup)
    customer = await makeCustomer(owner, cleanup, workshop)
  })
  after(async () => {
    await cleanup.run()
  })

  it('two vehicles in the same workshop may share a plate or VIN', async () => {
    const shared = { plate_normalised: 'ABC123DE', vin: 'TESTVIN0000000001' }
    const a = await makeVehicle(owner, cleanup, workshop, customer, shared)
    const b = await makeVehicle(owner, cleanup, workshop, customer, shared)
    assert.notEqual(a, b)
    const { data, error } = await svc.from('vehicles').select('id').eq('workshop_id', workshop).eq('plate_normalised', 'ABC123DE')
    assert.equal(error, null)
    assert.equal(data?.length, 2)
  })

  it("a vehicle inserted without km_per_day_source stores 'default'", async () => {
    const id = await makeVehicle(owner, cleanup, workshop, customer)
    const { data, error } = await svc.from('vehicles').select('km_per_day_source').eq('id', id).single()
    assert.equal(error, null)
    assert.equal((data as { km_per_day_source: string }).km_per_day_source, 'default')
  })

  it('authenticated cannot update or delete odometer readings, or delete vehicles', async () => {
    const id = await makeVehicle(owner, cleanup, workshop, customer)
    const ins = await owner.client.from('odometer_readings').insert({ workshop_id: workshop, vehicle_id: id, reading_km: 1000, source: 'staff' })
    assert.equal(ins.error, null)
    const upd = await owner.client.from('odometer_readings').update({ reading_km: 5 }).eq('vehicle_id', id).select()
    assert.ok(upd.error || (upd.data?.length ?? 0) === 0)
    const del = await owner.client.from('odometer_readings').delete().eq('vehicle_id', id).select()
    assert.ok(del.error || (del.data?.length ?? 0) === 0)
    const delV = await owner.client.from('vehicles').delete().eq('id', id).select()
    assert.ok(delV.error || (delV.data?.length ?? 0) === 0)
    const rows = (await svc.from('odometer_readings').select('reading_km').eq('vehicle_id', id)).data ?? []
    assert.deepEqual(rows.map((r) => r.reading_km), [1000])
  })
})

describe('migration 0003: odometer confirmed_by must be the caller', () => {
  const cleanup = new Cleanup()
  const svc = serviceClient()
  let owner: TestUser
  let adviser: TestUser
  let workshop: string
  let vehicle: string

  before(async () => {
    owner = await signUpUser('owner')
    cleanup.trackUser(owner.id)
    adviser = await signUpUser('adviser')
    cleanup.trackUser(adviser.id)
    workshop = await makeWorkshop(owner, cleanup)
    const { error } = await owner.client.from('workshop_members').insert({ workshop_id: workshop, user_id: adviser.id, role: 'service_adviser' })
    if (error) throw new Error(`member insert failed: ${error.message}`)
    const customer = await makeCustomer(owner, cleanup, workshop)
    vehicle = await makeVehicle(owner, cleanup, workshop, customer)
  })
  after(async () => {
    await cleanup.run()
  })

  it('rejects a reading attributed to another user', async () => {
    const res = await adviser.client
      .from('odometer_readings')
      .insert({ workshop_id: workshop, vehicle_id: vehicle, reading_km: 2000, source: 'staff', confirmed_by: owner.id })
    assert.ok(res.error, 'insert attributed to someone else must be rejected')
    const rows = (await svc.from('odometer_readings').select('id').eq('vehicle_id', vehicle).eq('reading_km', 2000)).data ?? []
    assert.equal(rows.length, 0)
  })

  it('accepts a reading with confirmed_by omitted (defaults to the caller) or set to the caller', async () => {
    const a = await adviser.client.from('odometer_readings').insert({ workshop_id: workshop, vehicle_id: vehicle, reading_km: 3000, source: 'staff' })
    assert.equal(a.error, null)
    const b = await adviser.client
      .from('odometer_readings')
      .insert({ workshop_id: workshop, vehicle_id: vehicle, reading_km: 3100, source: 'staff', confirmed_by: adviser.id })
    assert.equal(b.error, null)
    const rows = (await svc.from('odometer_readings').select('confirmed_by').eq('vehicle_id', vehicle).in('reading_km', [3000, 3100])).data ?? []
    assert.equal(rows.length, 2)
    for (const r of rows) assert.equal((r as { confirmed_by: string }).confirmed_by, adviser.id)
  })
})

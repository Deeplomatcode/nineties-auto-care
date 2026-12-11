// Task 7.1: example tests for migration 0006 (vehicle_passports, get_vehicle_passport).
// Requirements: 13.2, 13.6
import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  anonClient, Cleanup, localQuery, makeCustomer, makeServiceRecord, makeVehicle, makeVehiclePassport, makeWorkshop,
  signUpUser, type TestUser,
} from './helpers.ts'

const cleanup = new Cleanup()
let owner: TestUser

before(async () => {
  owner = await signUpUser('owner')
  cleanup.trackUser(owner.id)
})
after(async () => {
  await cleanup.run()
})

describe('migration 0006: catalog', () => {
  it('anon can execute get_vehicle_passport and no other function in the public or private schemas', () => {
    const rows = localQuery(
      `select n.nspname, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname in ('public','private') and has_function_privilege('anon', p.oid, 'EXECUTE')
       order by 1, 2`,
    )
    assert.deepEqual(rows.map((r) => `${r.nspname}.${r.proname}`), ['public.get_vehicle_passport'])
  })

  it('every function this project created is listed, and only the passport function is executable by anon', () => {
    const rows = localQuery(
      `select p.proname, has_function_privilege('anon', p.oid, 'EXECUTE')::text as anon_exec
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname in ('public','private') order by 1`,
    )
    const names = rows.map((r) => r.proname)
    for (const f of ['my_workshop_ids', 'my_role', 'check_last_owner', 'block_workshop_id_change', 'create_workshop', 'get_vehicle_passport']) {
      assert.ok(names.includes(f!), `${f} should exist`)
    }
    for (const r of rows) assert.equal(r.anon_exec, r.proname === 'get_vehicle_passport' ? 'true' : 'false', r.proname!)
  })

  it('authenticated cannot execute get_vehicle_passport (only anon, the public page caller)', () => {
    const r = localQuery(`select has_function_privilege('authenticated', 'public.get_vehicle_passport(text)', 'EXECUTE')::text as x`)
    assert.equal(r[0].x, 'false')
  })

  it('anon has no table or column privileges on any public table or view', () => {
    const rows = localQuery(
      `select c.relname from pg_class c
       where c.relnamespace = 'public'::regnamespace and c.relkind in ('r','v','m','p')
         and (has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
              or exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
                         and has_column_privilege('anon', c.oid, a.attnum, 'SELECT,INSERT,UPDATE,REFERENCES')))`,
    )
    assert.deepEqual(rows, [])
  })

  it('the function is SECURITY DEFINER, STABLE, with an empty search_path', () => {
    const r = localQuery(
      `select p.prosecdef::text as secdef, p.provolatile as vol, p.proconfig::text as cfg
       from pg_proc p where p.oid = 'public.get_vehicle_passport(text)'::regprocedure`,
    )
    assert.equal(r[0].secdef, 'true')
    assert.equal(r[0].vol, 's')
    assert.match(r[0].cfg ?? '', /search_path=\\"\\"/)
  })

  it('vehicle_passports has RLS on, and no DELETE grant at all', () => {
    const r = localQuery(
      `select relrowsecurity::text as rls,
              has_table_privilege('authenticated', 'public.vehicle_passports', 'DELETE')::text as del,
              has_table_privilege('anon', 'public.vehicle_passports', 'DELETE')::text as adel
       from pg_class where oid = 'public.vehicle_passports'::regclass`,
    )
    assert.deepEqual([r[0].rls, r[0].del, r[0].adel], ['true', 'false', 'false'])
  })

  it('authenticated can update only the active column', () => {
    const rows = localQuery(
      `select a.attname from pg_attribute a
       where a.attrelid = 'public.vehicle_passports'::regclass and a.attnum > 0 and not a.attisdropped
         and has_column_privilege('authenticated', 'public.vehicle_passports', a.attname, 'UPDATE')`,
    )
    assert.deepEqual(rows.map((r) => r.attname), ['active'])
  })
})

describe('migration 0006: passport fixed scenario', () => {
  it('returns exactly the expected fields and values, and nothing else', async () => {
    const workshop = await makeWorkshop(owner, cleanup, 'Fictional Motors Lagos')
    const customer = await makeCustomer(owner, cleanup, workshop, {
      full_name: 'Zzfictional Customer', phone_e164: '+2348000000001', email: 'zz@example.com', address: '1 Nowhere Street',
    })
    const vehicle = await makeVehicle(owner, cleanup, workshop, customer, {
      make: 'Toyota', model: 'Camry', year: 2012, plate_normalised: 'ABC123XY', vin: 'ZZVINSECRET0000001',
    })
    const record = await makeServiceRecord(owner, cleanup, workshop, vehicle, {
      status: 'completed', last_service_date: '2025-03-14', service_type: 'brake service',
      technician: 'Zztech Person', notes: 'zznotes secret',
    })
    // A record that is not completed must not appear.
    await makeServiceRecord(owner, cleanup, workshop, vehicle, { status: 'scheduled', last_service_date: '2026-01-01', service_type: 'tyre rotation' })
    assert.ok(record)
    const token = await makeVehiclePassport(cleanup, workshop, vehicle)

    const res = await anonClient().rpc('get_vehicle_passport', { p_token: token })
    assert.equal(res.error, null, res.error?.message)
    assert.deepEqual(res.data, [
      {
        workshop_name: 'Fictional Motors Lagos', make: 'Toyota', model: 'Camry', year: 2012,
        masked_plate: '*****3XY',
        service_date: '2025-03-14', service_type: 'brake service',
      },
    ])
    const text = JSON.stringify(res.data)
    for (const secret of ['Zzfictional', '+2348000000001', 'zz@example.com', 'Nowhere', 'ZZVINSECRET', 'Zztech', 'zznotes', 'ABC123XY']) {
      assert.ok(!text.includes(secret), `${secret} must not appear`)
    }
  })
})

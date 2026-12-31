// Task 7.1: example tests for migration 0006 (vehicle_passports, get_vehicle_passport).
// Requirements: 13.2, 13.6
import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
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

  it('authenticated can execute get_vehicle_passport (a signed-in staff browser calls it as authenticated)', () => {
    const r = localQuery(`select has_function_privilege('authenticated', 'public.get_vehicle_passport(text)', 'EXECUTE')::text as x`)
    assert.equal(r[0].x, 'true')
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
      make: 'Orbit', model: 'Saloon One', year: 2012, plate_normalised: 'ABC123XY', vin: 'ZZVINSECRET0000001',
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
    // The later of the passport's issued_at and the record's recorded_at, as a Lagos calendar date.
    // Read back from the database so the test does not depend on today's date.
    const lagos = localQuery(
      `select (greatest(p.issued_at, r.recorded_at) at time zone 'Africa/Lagos')::date::text as d
       from public.vehicle_passports p, public.service_records r
       where p.public_token = '${token}' and r.id = '${record}'`,
    )
    assert.equal(lagos.length, 1)
    assert.deepEqual(res.data, [
      {
        workshop_name: 'Fictional Motors Lagos', workshop_whatsapp: null, make: 'Orbit', model: 'Saloon One', year: 2012,
        fuel_type: null, body_type: null,
        masked_plate: '*****3XY',
        last_updated: lagos[0].d,
        record_reference: createHash('md5').update(record).digest('hex').slice(0, 8).toUpperCase(), // upper(left(md5(id::text), 8)), D48
        service_date: '2025-03-14', service_type: 'brake service',
        service_mileage: null, next_due_date: null, next_due_mileage: null, service_interval_days: null, corrected_on: null,
      },
    ])
    const text = JSON.stringify(res.data)
    for (const secret of ['Zzfictional', '+2348000000001', 'zz@example.com', 'Nowhere', 'ZZVINSECRET', 'Zztech', 'zznotes', 'ABC123XY']) {
      assert.ok(!text.includes(secret), `${secret} must not appear`)
    }
  })
})

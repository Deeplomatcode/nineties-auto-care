// Spec 2 task 1.1: example tests for the workshops.country_code migration.
import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { Cleanup, localQuery, makeWorkshop, serviceClient, signUpUser, type TestUser } from './helpers.ts'

describe('country_code migration: catalog', () => {
  it('country_code is text, not null, default NG, with an alpha-2 check constraint', () => {
    const [col] = localQuery(
      `select data_type, is_nullable, column_default from information_schema.columns
       where table_schema = 'public' and table_name = 'workshops' and column_name = 'country_code'`,
    )
    assert.ok(col, 'workshops.country_code should exist')
    assert.equal(col.data_type, 'text')
    assert.equal(col.is_nullable, 'NO')
    assert.match(col.column_default ?? '', /^'NG'::text$/)

    const checks = localQuery(
      `select pg_get_constraintdef(oid) as def from pg_constraint
       where conrelid = 'public.workshops'::regclass and contype = 'c'`,
    )
    const def = checks.map((c) => c.def ?? '').find((d) => d.includes('country_code'))
    assert.ok(def, 'a check constraint on country_code should exist')
    assert.match(def, /\[A-Z\]\{2\}/)
  })

  it('UPDATE grant on workshops includes country_code, and still excludes id and created_at', () => {
    const rows = localQuery(
      `select c.column_name,
              has_column_privilege('authenticated', 'public.workshops', c.column_name, 'UPDATE')::text as upd
       from information_schema.columns c
       where c.table_schema = 'public' and c.table_name = 'workshops'`,
    )
    const upd = (name: string) => rows.find((r) => r.column_name === name)?.upd
    assert.equal(upd('country_code'), 'true')
    assert.equal(upd('id'), 'false')
    assert.equal(upd('created_at'), 'false')
    // workshops is the primary table, so it has no workshop_id column.
    assert.equal(rows.some((r) => r.column_name === 'workshop_id'), false)
  })
})

describe('country_code migration: fixed scenarios', () => {
  const cleanup = new Cleanup()
  let owner: TestUser, manager: TestUser, adviser: TestUser, mechanic: TestUser
  let workshopId: string

  before(async () => {
    owner = await signUpUser('cc-owner')
    cleanup.trackUser(owner.id)
    manager = await signUpUser('cc-manager')
    cleanup.trackUser(manager.id)
    adviser = await signUpUser('cc-adviser')
    cleanup.trackUser(adviser.id)
    mechanic = await signUpUser('cc-mechanic')
    cleanup.trackUser(mechanic.id)
    workshopId = await makeWorkshop(owner, cleanup, 'Fictional Country Motors')
    for (const [u, role] of [
      [manager, 'manager'],
      [adviser, 'service_adviser'],
      [mechanic, 'mechanic'],
    ] as const) {
      const res = await owner.client.from('workshop_members').insert({ workshop_id: workshopId, user_id: u.id, role })
      if (res.error) throw new Error(`adding ${role} failed: ${res.error.message}`)
    }
  })
  after(async () => {
    await cleanup.run()
  })

  it('both seeded workshops read back country_code NG with no backfill', () => {
    const rows = localQuery(
      `select name, country_code from public.workshops
       where id in ('a0000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000001') order by name`,
    )
    assert.deepEqual(
      rows.map((r) => [r.name, r.country_code]),
      [
        ['Demo Motors Ikeja', 'NG'],
        ['Nineties Auto Care', 'NG'],
      ],
    )
  })

  it('a newly created workshop defaults to NG', async () => {
    const r = await serviceClient().from('workshops').select('country_code').eq('id', workshopId)
    assert.equal(r.data?.[0].country_code, 'NG')
  })

  it('owner and manager can change country_code; adviser and mechanic cannot', async () => {
    const own = await owner.client.from('workshops').update({ country_code: 'GB' }).eq('id', workshopId).select()
    assert.equal(own.error, null)
    assert.equal(own.data?.[0]?.country_code, 'GB')

    const mgr = await manager.client.from('workshops').update({ country_code: 'GH' }).eq('id', workshopId).select()
    assert.equal(mgr.error, null)
    assert.equal(mgr.data?.[0]?.country_code, 'GH')

    for (const u of [adviser, mechanic]) {
      const res = await u.client.from('workshops').update({ country_code: 'US' }).eq('id', workshopId).select()
      assert.ok(res.error || res.data?.length === 0, 'adviser/mechanic must not change country_code')
    }
    const after = await serviceClient().from('workshops').select('country_code').eq('id', workshopId)
    assert.equal(after.data?.[0].country_code, 'GH')
  })

  it('an invalid country code is rejected', async () => {
    for (const bad of ['gb', 'NGA', 'N', '']) {
      const res = await owner.client.from('workshops').update({ country_code: bad }).eq('id', workshopId).select()
      assert.ok(res.error, `"${bad}" must be rejected`)
    }
  })
})

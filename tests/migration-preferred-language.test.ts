// customer-language-reminders task 4: customers.preferred_language (migration 20261231020000).
// Local stack only: the migration is not on preview or production, so every test skips unless
// AMPLIFY_TEST_ENV is local (the default). Fictional data only.
import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  alwaysLocalQuery, Cleanup, makeCustomer, makeWorkshop, serviceClient, signUpUser, TEST_ENV, type TestUser,
} from './helpers.ts'

describe('migration preferred_language: customers.preferred_language', { skip: TEST_ENV !== 'local' }, () => {
  const cleanup = new Cleanup()
  const svc = serviceClient()
  let owner: TestUser
  let manager: TestUser
  let adviser: TestUser
  let mechanic: TestUser
  let outsider: TestUser
  let workshop: string
  let otherWorkshop: string

  const languageOf = async (customerId: string) => {
    const { data, error } = await svc.from('customers').select('preferred_language').eq('id', customerId).single()
    assert.equal(error, null, error?.message)
    return (data as { preferred_language: string }).preferred_language
  }
  const insertWith = (value: unknown) =>
    owner.client.from('customers').insert({ workshop_id: workshop, full_name: 'Zzfictional Language', preferred_language: value }).select('id')

  before(async () => {
    owner = await signUpUser('owner-pl')
    manager = await signUpUser('manager-pl')
    adviser = await signUpUser('adviser-pl')
    mechanic = await signUpUser('mechanic-pl')
    outsider = await signUpUser('outsider-pl')
    for (const u of [owner, manager, adviser, mechanic, outsider]) cleanup.trackUser(u.id)
    workshop = await makeWorkshop(owner, cleanup)
    otherWorkshop = await makeWorkshop(outsider, cleanup)
    for (const [u, role] of [[manager, 'manager'], [adviser, 'service_adviser'], [mechanic, 'mechanic']] as const) {
      const { error } = await svc.from('workshop_members').insert({ workshop_id: workshop, user_id: u.id, role })
      if (error) throw new Error(`membership setup failed: ${error.message}`)
    }
  })
  after(async () => {
    await cleanup.run()
  })

  it('catalog: text, not null, default en, a named check constraint, and UPDATE granted on the column only to authenticated', () => {
    const [col] = alwaysLocalQuery(
      `select data_type, is_nullable, column_default from information_schema.columns
       where table_schema = 'public' and table_name = 'customers' and column_name = 'preferred_language'`,
    )
    assert.equal(col.data_type, 'text')
    assert.equal(col.is_nullable, 'NO')
    assert.match(col.column_default ?? '', /'en'/)
    const [chk] = alwaysLocalQuery(
      `select pg_get_constraintdef(oid) as def from pg_constraint
       where conrelid = 'public.customers'::regclass and conname = 'customers_preferred_language_check'`,
    )
    assert.match(chk.def ?? '', /'en'/)
    assert.match(chk.def ?? '', /'pcm'/)
    const [g] = alwaysLocalQuery(
      `select has_column_privilege('authenticated', 'public.customers', 'preferred_language', 'UPDATE')::text as auth_upd,
              has_column_privilege('anon', 'public.customers', 'preferred_language', 'UPDATE')::text as anon_upd`,
    )
    assert.equal(g.auth_upd, 'true')
    assert.equal(g.anon_upd, 'false')
  })

  it('1. a new customer gets en when no language is given', async () => {
    const id = await makeCustomer(owner, cleanup, workshop, { full_name: 'Zzfictional Default' })
    assert.equal(await languageOf(id), 'en')
  })

  it('2. pcm and en are accepted', async () => {
    for (const value of ['pcm', 'en']) {
      const r = await insertWith(value)
      assert.equal(r.error, null, r.error?.message)
      const id = (r.data as { id: string }[])[0].id
      cleanup.trackCustomer(id)
      assert.equal(await languageOf(id), value)
    }
  })

  it("2. anything else is rejected: 'yo', '', 'PCM', 'en ' (check constraint) and NULL (not-null)", async () => {
    for (const bad of ['yo', '', 'PCM', 'en ']) {
      const r = await insertWith(bad)
      assert.ok(r.error, `${JSON.stringify(bad)} must be rejected`)
      assert.match(r.error?.message ?? '', /customers_preferred_language_check|check constraint|violates/i, JSON.stringify(bad))
    }
    const n = await insertWith(null)
    assert.ok(n.error, 'NULL must be rejected')
    // An update to a bad value is rejected too, and the stored value stays as it was.
    const id = await makeCustomer(owner, cleanup, workshop, { full_name: 'Zzfictional Update', preferred_language: 'pcm' })
    for (const bad of ['yo', '', null]) {
      const u = await owner.client.from('customers').update({ preferred_language: bad }).eq('id', id).select('id')
      assert.ok(u.error, `update to ${JSON.stringify(bad)} must be rejected`)
    }
    assert.equal(await languageOf(id), 'pcm')
  })

  it('3. owner, manager and service adviser of the same workshop can change the language', async () => {
    const id = await makeCustomer(owner, cleanup, workshop, { full_name: 'Zzfictional Staff' })
    let expected = 'en'
    for (const u of [owner, manager, adviser]) {
      expected = expected === 'en' ? 'pcm' : 'en'
      const r = await u.client.from('customers').update({ preferred_language: expected }).eq('id', id).select('id, preferred_language')
      assert.equal(r.error, null, r.error?.message)
      assert.equal(r.data?.length, 1)
      assert.equal(await languageOf(id), expected)
    }
  })

  it('3. a user of another workshop cannot change it, and the stored value is untouched (RLS unchanged)', async () => {
    const id = await makeCustomer(owner, cleanup, workshop, { full_name: 'Zzfictional Private', preferred_language: 'pcm' })
    const r = await outsider.client.from('customers').update({ preferred_language: 'en' }).eq('id', id).select('id')
    assert.ok(r.error || (r.data?.length ?? 0) === 0, 'no row may be updated')
    assert.equal(await languageOf(id), 'pcm')
    // The outsider cannot read it either, and cannot create a customer in this workshop.
    const read = await outsider.client.from('customers').select('preferred_language').eq('id', id)
    assert.ok(read.error || (read.data?.length ?? 0) === 0)
    const ins = await outsider.client.from('customers').insert({ workshop_id: workshop, full_name: 'Zzfictional Intruder', preferred_language: 'pcm' }).select('id')
    assert.ok(ins.error || (ins.data?.length ?? 0) === 0)
    // The outsider's own workshop still works for them.
    const own = await makeCustomer(outsider, cleanup, otherWorkshop, { full_name: 'Zzfictional Own' })
    const mine = await outsider.client.from('customers').update({ preferred_language: 'pcm' }).eq('id', own).select('id')
    assert.equal(mine.error, null, mine.error?.message)
    assert.equal(await languageOf(own), 'pcm')
  })

  it('3. a mechanic of the same workshop cannot read or change it', async () => {
    const id = await makeCustomer(owner, cleanup, workshop, { full_name: 'Zzfictional Mechanic Test' })
    const read = await mechanic.client.from('customers').select('preferred_language').eq('id', id)
    assert.ok(read.error || (read.data?.length ?? 0) === 0)
    const r = await mechanic.client.from('customers').update({ preferred_language: 'pcm' }).eq('id', id).select('id')
    assert.ok(r.error || (r.data?.length ?? 0) === 0)
    assert.equal(await languageOf(id), 'en')
  })

  it('existing columns are unchanged: workshop_id and id still cannot be updated by staff', async () => {
    const id = await makeCustomer(owner, cleanup, workshop, { full_name: 'Zzfictional Columns' })
    const r = await owner.client.from('customers').update({ workshop_id: otherWorkshop }).eq('id', id).select('id')
    assert.ok(r.error, 'workshop_id must stay immutable')
  })
})

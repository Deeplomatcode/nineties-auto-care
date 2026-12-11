// Task 3.1: example tests for migration 0002 (customers, consents, current_consents).
// Requirements: 9.1, 9.2, 9.7, 10.1, 10.3
import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { Cleanup, localQuery, makeCustomer, makeWorkshop, serviceClient, signUpUser, type TestUser } from './helpers.ts'

describe('migration 0002: catalog', () => {
  it('both tables exist with RLS on', () => {
    const rows = localQuery(
      `select relname, relrowsecurity from pg_class
       where relnamespace = 'public'::regnamespace and relname in ('customers','consents') order by relname`,
    )
    assert.deepEqual(rows.map((r) => [r.relname, r.relrowsecurity]), [['consents', 't'], ['customers', 't']])
  })

  it('no DELETE on either table; no UPDATE at all on consents', () => {
    const rows = localQuery(
      `select t.tbl, r.role_name,
              has_table_privilege(r.role_name, t.tbl, 'DELETE')::text as del,
              has_any_column_privilege(r.role_name, t.tbl, 'UPDATE')::text as upd
       from (values ('public.customers'), ('public.consents')) t(tbl),
            (values ('authenticated'), ('anon')) r(role_name)`,
    )
    for (const r of rows) {
      assert.equal(r.del, 'false', `${r.role_name} must not delete from ${r.tbl}`)
      if (r.tbl === 'public.consents') assert.equal(r.upd, 'false', `${r.role_name} must not update ${r.tbl}`)
      if (r.role_name === 'anon') assert.equal(r.upd, 'false')
    }
  })

  it('customers UPDATE excludes id, workshop_id, created_at', () => {
    const rows = localQuery(
      `select c.col, has_column_privilege('authenticated', 'public.customers', c.col, 'UPDATE')::text as upd
       from (values ('id'),('workshop_id'),('created_at'),('full_name'),('phone_e164'),('whatsapp_e164'),('email'),
                    ('address'),('customer_type'),('preferred_channel'),('notes')) c(col)`,
    )
    const by = Object.fromEntries(rows.map((r) => [r.col, r.upd]))
    for (const c of ['id', 'workshop_id', 'created_at']) assert.equal(by[c], 'false', c)
    for (const c of ['full_name', 'phone_e164', 'whatsapp_e164', 'email', 'address', 'customer_type', 'preferred_channel', 'notes'])
      assert.equal(by[c], 'true', c)
  })

  it('consents INSERT grant excludes captured_at, id and seq but includes captured_by', () => {
    const rows = localQuery(
      `select c.col, has_column_privilege('authenticated', 'public.consents', c.col, 'INSERT')::text as ins
       from (values ('id'),('seq'),('captured_at'),('workshop_id'),('customer_id'),('channel'),('purpose'),
                    ('status'),('captured_by'),('source')) c(col)`,
    )
    const by = Object.fromEntries(rows.map((r) => [r.col, r.ins]))
    for (const c of ['id', 'seq', 'captured_at']) assert.equal(by[c], 'false', c)
    for (const c of ['workshop_id', 'customer_id', 'channel', 'purpose', 'status', 'captured_by', 'source']) assert.equal(by[c], 'true', c)
  })

  it('customers has an index on (workshop_id, phone_e164) and the (workshop_id, id) unique key', () => {
    const idx = localQuery(`select indexdef from pg_indexes where schemaname = 'public' and tablename = 'customers'`)
    assert.ok(idx.some((i) => /\(workshop_id, phone_e164\)/.test(i.indexdef ?? '') && !/UNIQUE/.test(i.indexdef ?? '')))
    assert.ok(idx.some((i) => /UNIQUE/.test(i.indexdef ?? '') && /\(workshop_id, id\)/.test(i.indexdef ?? '')))
  })

  it('current_consents is a security_invoker view', () => {
    const [v] = localQuery(`select relkind, reloptions::text as opts from pg_class where oid = 'public.current_consents'::regclass`)
    assert.equal(v.relkind, 'v')
    assert.match(v.opts ?? '', /security_invoker=(true|on)/)
  })

  it('workshop_id-immutability trigger is attached to both tables', () => {
    const rows = localQuery(
      `select tgrelid::regclass::text as tbl, tgname from pg_trigger
       where tgrelid in ('public.customers'::regclass, 'public.consents'::regclass) and not tgisinternal and tgname not like '%write_audit_log' order by 1`,
    )
    assert.deepEqual(rows.map((r) => r.tbl), ['consents', 'customers'])
  })
})

describe('migration 0002: scenarios', () => {
  const cleanup = new Cleanup()
  const svc = serviceClient()
  let owner: TestUser
  let workshop: string

  before(async () => {
    owner = await signUpUser('owner')
    cleanup.trackUser(owner.id)
    workshop = await makeWorkshop(owner, cleanup)
  })
  after(async () => {
    await cleanup.run()
  })

  it('two customers in the same workshop may share a phone number', async () => {
    const phone = '+2348000000001'
    await makeCustomer(owner, cleanup, workshop, { full_name: 'Ada Example', phone_e164: phone })
    await makeCustomer(owner, cleanup, workshop, { full_name: 'Bola Example', phone_e164: phone })
    const { data, error } = await svc.from('customers').select('id').eq('workshop_id', workshop).eq('phone_e164', phone)
    assert.equal(error, null)
    assert.equal(data?.length, 2)
  })

  it('a repeated consent adds a row and never changes the first', async () => {
    const customer = await makeCustomer(owner, cleanup, workshop)
    const row = { workshop_id: workshop, customer_id: customer, channel: 'whatsapp', purpose: 'service_reminders', status: 'given' }
    const first = await owner.client.from('consents').insert(row)
    assert.equal(first.error, null)
    const read = () => svc.from('consents').select('*').eq('customer_id', customer).order('seq')
    const before1 = (await read()).data ?? []
    assert.equal(before1.length, 1)
    assert.equal(before1[0].captured_by, owner.id)
    const second = await owner.client.from('consents').insert(row)
    assert.equal(second.error, null)
    const after2 = (await read()).data ?? []
    assert.equal(after2.length, 2)
    assert.deepEqual(after2[0], before1[0])
    assert.ok(Number(after2[1].seq) > Number(after2[0].seq))
  })

  it('authenticated cannot set captured_at, update or delete consents', async () => {
    const customer = await makeCustomer(owner, cleanup, workshop)
    const base = { workshop_id: workshop, customer_id: customer, channel: 'sms', purpose: 'marketing', status: 'given' }
    const backdated = await owner.client.from('consents').insert({ ...base, captured_at: '2020-01-01T00:00:00Z' })
    assert.ok(backdated.error, 'backdating must be rejected')
    const ok = await owner.client.from('consents').insert(base)
    assert.equal(ok.error, null)
    const upd = await owner.client.from('consents').update({ status: 'withdrawn' }).eq('customer_id', customer).select()
    assert.ok(upd.error || (upd.data?.length ?? 0) === 0)
    const del = await owner.client.from('consents').delete().eq('customer_id', customer).select()
    assert.ok(del.error || (del.data?.length ?? 0) === 0)
    const rows = (await svc.from('consents').select('status').eq('customer_id', customer)).data ?? []
    assert.deepEqual(rows.map((r) => r.status), ['given'])
  })
})

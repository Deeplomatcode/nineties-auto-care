// Task 2.1: example tests for migration 0001 (workshops, members, helper functions, create_workshop).
// Requirements: 1.3, 1.6, 4.4, 4.8, 8.1, 8.2, 8.4, 8.5
import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { Cleanup, anonClient, localQuery, makeWorkshop, serviceClient, signUpUser, type TestUser } from './helpers.ts'

const sq = (rows: Record<string, string | null>[], key: string) => rows.map((r) => r[key])

describe('migration 0001: catalog', () => {
  it('both tables exist with RLS on', () => {
    const rows = localQuery(
      `select relname, relrowsecurity from pg_class
       where relnamespace = 'public'::regnamespace and relname in ('workshops','workshop_members') order by relname`,
    )
    assert.deepEqual(
      rows.map((r) => [r.relname, r.relrowsecurity]),
      [
        ['workshop_members', 't'],
        ['workshops', 't'],
      ],
    )
  })

  it('helper and trigger functions live in the private schema and are locked down', () => {
    const rows = localQuery(
      `select p.proname, p.prosecdef::text as secdef, p.provolatile::text as vol, p.proconfig::text as cfg,
              has_function_privilege('authenticated', p.oid, 'EXECUTE')::text as auth_exec,
              has_function_privilege('anon', p.oid, 'EXECUTE')::text as anon_exec
       from pg_proc p where p.pronamespace = 'private'::regnamespace order by p.proname`,
    )
    const by = Object.fromEntries(rows.map((r) => [r.proname, r]))
    for (const name of ['my_workshop_ids', 'my_role', 'check_last_owner', 'block_workshop_id_change']) {
      assert.ok(by[name], `private.${name} should exist`)
      assert.equal(by[name].anon_exec, 'false', `${name}: anon must not execute`)
    }
    for (const name of ['my_workshop_ids', 'my_role']) {
      assert.equal(by[name].secdef, 'true')
      assert.equal(by[name].vol, 's') // STABLE
      assert.match(by[name].cfg ?? '', /^\{"search_path=\\"\\""\}$/)
      assert.equal(by[name].auth_exec, 'true')
    }
    assert.equal(by.check_last_owner.secdef, 'true')
  })

  it('create_workshop is in public, SECURITY DEFINER, callable by authenticated only', () => {
    const [r] = localQuery(
      `select p.prosecdef::text as secdef, p.proconfig::text as cfg,
              has_function_privilege('authenticated', p.oid, 'EXECUTE')::text as auth_exec,
              has_function_privilege('anon', p.oid, 'EXECUTE')::text as anon_exec
       from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'create_workshop'`,
    )
    assert.equal(r.secdef, 'true')
    assert.match(r.cfg ?? '', /^\{"search_path=\\"\\""\}$/)
    assert.equal(r.auth_exec, 'true')
    assert.equal(r.anon_exec, 'false')
  })

  it('triggers and primary keys are in place', () => {
    const trg = localQuery(
      `select tgname from pg_trigger where tgrelid = 'public.workshop_members'::regclass and not tgisinternal and tgname not like '%write_audit_log' order by tgname`,
    )
    assert.deepEqual(sq(trg, 'tgname'), ['workshop_members_block_workshop_id_change', 'workshop_members_check_last_owner'])
    const [pk] = localQuery(
      `select pg_get_constraintdef(oid) as def from pg_constraint
       where conrelid = 'public.workshop_members'::regclass and contype = 'p'`,
    )
    assert.equal(pk.def, 'PRIMARY KEY (workshop_id, user_id)')
  })

  it('table grants match the access matrix', () => {
    const rows = localQuery(
      `select t.tbl, r.role_name, p.priv,
              has_table_privilege(r.role_name, t.tbl, p.priv)::text as has
       from (values ('public.workshops'), ('public.workshop_members')) t(tbl),
            (values ('authenticated'), ('anon')) r(role_name),
            (values ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE')) p(priv)`,
    )
    // Table-level grants: SELECT only, to authenticated. INSERT/UPDATE are column-scoped, DELETE is never granted.
    for (const r of rows) {
      const expected = r.role_name === 'authenticated' && r.priv === 'SELECT'
      assert.equal(r.has, expected ? "true" : "false", `${r.tbl} ${r.role_name} ${r.priv}`)
    }
  })

  it('UPDATE is granted on specific columns only, never id, workshop_id, user_id or created_at', () => {
    const rows = localQuery(
      `select c.table_name, c.column_name,
              has_column_privilege('authenticated', format('public.%I', c.table_name), c.column_name, 'UPDATE')::text as upd,
              has_column_privilege('authenticated', format('public.%I', c.table_name), c.column_name, 'INSERT')::text as ins,
              has_column_privilege('anon', format('public.%I', c.table_name), c.column_name, 'UPDATE')::text as anon_upd
       from information_schema.columns c
       where c.table_schema = 'public' and c.table_name in ('workshops','workshop_members')`,
    )
    const updatable = rows.filter((r) => r.upd === 'true').map((r) => `${r.table_name}.${r.column_name}`).sort()
    assert.deepEqual(updatable, [
      'workshop_members.role',
      'workshops.city',
      'workshops.country_code', // added by the Spec 2 country-code migration
      'workshops.default_km_per_day',
      'workshops.name',
      'workshops.whatsapp_number',
    ])
    const insertable = rows.filter((r) => r.ins === 'true').map((r) => `${r.table_name}.${r.column_name}`).sort()
    assert.deepEqual(insertable, ['workshop_members.role', 'workshop_members.user_id', 'workshop_members.workshop_id'])
    assert.ok(rows.every((r) => r.anon_upd === 'false'))
  })
})

describe('migration 0001: fixed scenarios', () => {
  const cleanup = new Cleanup()
  let owner: TestUser, manager: TestUser, adviser: TestUser, mechanic: TestUser, outsider: TestUser
  let workshopId: string

  before(async () => {
    owner = await signUpUser('owner')
    cleanup.trackUser(owner.id)
    manager = await signUpUser('manager')
    cleanup.trackUser(manager.id)
    adviser = await signUpUser('adviser')
    cleanup.trackUser(adviser.id)
    mechanic = await signUpUser('mechanic')
    cleanup.trackUser(mechanic.id)
    outsider = await signUpUser('outsider')
    cleanup.trackUser(outsider.id)
  })
  after(async () => {
    await cleanup.run()
  })

  it('create_workshop creates one workshop and one owner membership atomically', async () => {
    workshopId = await makeWorkshop(owner, cleanup, 'Fictional Motors')
    const ws = await serviceClient().from('workshops').select('*').eq('id', workshopId)
    assert.equal(ws.data?.length, 1)
    assert.equal(ws.data?.[0].name, 'Fictional Motors')
    assert.equal(ws.data?.[0].default_km_per_day, 30)
    const members = await serviceClient().from('workshop_members').select('*').eq('workshop_id', workshopId)
    assert.equal(members.data?.length, 1)
    assert.equal(members.data?.[0].user_id, owner.id)
    assert.equal(members.data?.[0].role, 'owner')
  })

  it('a rejected create_workshop leaves no rows behind (all-or-nothing)', async () => {
    const before = await outsider.client.from('workshop_members').select('*')
    const res = await outsider.client.rpc('create_workshop', { name: '   ', city: 'Lagos' })
    assert.ok(res.error, 'blank name must be rejected')
    const after = await outsider.client.from('workshop_members').select('*')
    assert.equal(after.data?.length, before.data?.length)
  })

  it('an anonymous call to create_workshop is rejected', async () => {
    const res = await anonClient().rpc('create_workshop', { name: 'Anon Motors', city: 'Lagos' })
    assert.ok(res.error)
    assert.equal(res.error?.code, '42501')
  })

  it('owner can add a member; a manager can add another member', async () => {
    const a = await owner.client.from('workshop_members').insert({ workshop_id: workshopId, user_id: manager.id, role: 'manager' })
    assert.equal(a.error, null)
    const b = await manager.client.from('workshop_members').insert({ workshop_id: workshopId, user_id: adviser.id, role: 'service_adviser' })
    assert.equal(b.error, null)
    const c = await owner.client.from('workshop_members').insert({ workshop_id: workshopId, user_id: mechanic.id, role: 'mechanic' })
    assert.equal(c.error, null)
  })

  it('adding a member with a user id that does not exist is rejected', async () => {
    const res = await owner.client.from('workshop_members').insert({ workshop_id: workshopId, user_id: 'no-such-user', role: 'mechanic' })
    assert.ok(res.error)
    const rows = await serviceClient().from('workshop_members').select('*').eq('user_id', 'no-such-user')
    assert.equal(rows.data?.length, 0)
  })

  it('a role outside the allowed four is rejected', async () => {
    const res = await owner.client.from('workshop_members').update({ role: 'janitor' }).eq('workshop_id', workshopId).eq('user_id', mechanic.id)
    assert.ok(res.error)
  })

  it('service_adviser and mechanic can read the workshop but only their own membership row', async () => {
    for (const u of [adviser, mechanic]) {
      const w = await u.client.from('workshops').select('id').eq('id', workshopId)
      assert.equal(w.data?.length, 1)
      const m = await u.client.from('workshop_members').select('user_id').eq('workshop_id', workshopId)
      assert.deepEqual(sq(m.data ?? [], 'user_id'), [u.id])
    }
  })

  it('owner and manager see every member of their workshop', async () => {
    for (const u of [owner, manager]) {
      const m = await u.client.from('workshop_members').select('user_id').eq('workshop_id', workshopId)
      assert.equal(m.data?.length, 4)
    }
  })

  it('only owner/manager can edit the workshop, and never its id or created_at', async () => {
    const ok = await manager.client.from('workshops').update({ city: 'Ikeja' }).eq('id', workshopId).select()
    assert.equal(ok.data?.[0]?.city, 'Ikeja')
    for (const u of [adviser, mechanic]) {
      const res = await u.client.from('workshops').update({ city: 'Hacked' }).eq('id', workshopId).select()
      assert.ok(res.error || res.data?.length === 0, 'adviser/mechanic must not change the workshop')
    }
    const idChange = await owner.client.from('workshops').update({ id: crypto.randomUUID() }).eq('id', workshopId)
    assert.ok(idChange.error)
    const createdChange = await owner.client.from('workshops').update({ created_at: '2000-01-01T00:00:00Z' }).eq('id', workshopId)
    assert.ok(createdChange.error)
  })

  it('adviser and mechanic cannot add members or change roles', async () => {
    for (const u of [adviser, mechanic]) {
      const ins = await u.client.from('workshop_members').insert({ workshop_id: workshopId, user_id: outsider.id, role: 'mechanic' })
      assert.ok(ins.error)
      const upd = await u.client.from('workshop_members').update({ role: 'owner' }).eq('workshop_id', workshopId).eq('user_id', u.id).select()
      assert.ok(upd.error || upd.data?.length === 0)
    }
    const row = await serviceClient().from('workshop_members').select('role').eq('workshop_id', workshopId).eq('user_id', mechanic.id)
    assert.equal(row.data?.[0].role, 'mechanic')
  })

  it('a user outside the workshop sees nothing of it and cannot join it', async () => {
    const w = await outsider.client.from('workshops').select('id').eq('id', workshopId)
    assert.equal(w.data?.length, 0)
    const m = await outsider.client.from('workshop_members').select('user_id').eq('workshop_id', workshopId)
    assert.equal(m.data?.length, 0)
    const ins = await outsider.client.from('workshop_members').insert({ workshop_id: workshopId, user_id: outsider.id, role: 'owner' })
    assert.ok(ins.error)
  })

  it('an anonymous caller cannot read either table', async () => {
    for (const t of ['workshops', 'workshop_members']) {
      const res = await anonClient().from(t).select('*')
      assert.ok(res.error || (res.data?.length ?? 0) === 0)
    }
  })
})

// Privilege-escalation fix: a manager can never create, promote to, or edit an owner row.
describe('migration 0001: manager cannot escalate to owner', () => {
  const cleanup = new Cleanup()
  let owner: TestUser, manager: TestUser, mechanic: TestUser, newcomer: TestUser
  let workshopId: string

  const roleOf = async (userId: string) => {
    const r = await serviceClient().from('workshop_members').select('role').eq('workshop_id', workshopId).eq('user_id', userId)
    return r.data?.[0]?.role as string | undefined
  }

  before(async () => {
    owner = await signUpUser('esc-owner')
    cleanup.trackUser(owner.id)
    manager = await signUpUser('esc-manager')
    cleanup.trackUser(manager.id)
    mechanic = await signUpUser('esc-mechanic')
    cleanup.trackUser(mechanic.id)
    newcomer = await signUpUser('esc-newcomer')
    cleanup.trackUser(newcomer.id)
    workshopId = await makeWorkshop(owner, cleanup, 'Fictional Escalation Motors')
    const a = await owner.client.from('workshop_members').insert({ workshop_id: workshopId, user_id: manager.id, role: 'manager' })
    assert.equal(a.error, null)
    const b = await owner.client.from('workshop_members').insert({ workshop_id: workshopId, user_id: mechanic.id, role: 'mechanic' })
    assert.equal(b.error, null)
  })
  after(async () => {
    await cleanup.run()
  })

  it('1. a manager cannot add a new member with role owner', async () => {
    const res = await manager.client.from('workshop_members').insert({ workshop_id: workshopId, user_id: newcomer.id, role: 'owner' })
    assert.ok(res.error)
    assert.equal(await roleOf(newcomer.id), undefined)
  })

  it('2. a manager cannot promote themselves to owner', async () => {
    const res = await manager.client.from('workshop_members').update({ role: 'owner' }).eq('workshop_id', workshopId).eq('user_id', manager.id).select()
    assert.ok(res.error || res.data?.length === 0)
    assert.equal(await roleOf(manager.id), 'manager')
  })

  it("3. a manager cannot change an existing owner's row", async () => {
    const res = await manager.client.from('workshop_members').update({ role: 'manager' }).eq('workshop_id', workshopId).eq('user_id', owner.id).select()
    assert.ok(res.error || res.data?.length === 0)
    assert.equal(await roleOf(owner.id), 'owner')
  })

  it("4. a manager can still change a mechanic's role to service_adviser", async () => {
    const res = await manager.client.from('workshop_members').update({ role: 'service_adviser' }).eq('workshop_id', workshopId).eq('user_id', mechanic.id).select()
    assert.equal(res.error, null)
    assert.equal(res.data?.length, 1)
    assert.equal(await roleOf(mechanic.id), 'service_adviser')
  })

  it("5. an owner can promote a manager to owner", async () => {
    const res = await owner.client.from('workshop_members').update({ role: 'owner' }).eq('workshop_id', workshopId).eq('user_id', manager.id).select()
    assert.equal(res.error, null)
    assert.equal(res.data?.length, 1)
    assert.equal(await roleOf(manager.id), 'owner')
  })
})

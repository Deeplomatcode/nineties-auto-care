// Task 8.1: example tests for migration 0007 (audit_log and triggers).
import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  alwaysLocalQuery, Cleanup, localQuery, makeWorkshop, serviceClient, signUpUser, TEST_ENV, type TestUser,
} from './helpers.ts'

// Spec 4a (M4) adds reminders as the ninth audited table. Spec 4b (migration 1) adds customer_replies as the tenth, and (migration 3) odometer_readings as the eleventh (void audit).
const AUDITED = [
  'consents', 'customer_replies', 'customers', 'odometer_readings', 'reminders', 'service_costs', 'service_records', 'vehicle_passports', 'vehicles',
  'workshop_members', 'workshops',
]

const cleanup = new Cleanup()
let owner: TestUser
let adviser: TestUser
let mechanic: TestUser
let workshop: string

before(async () => {
  owner = await signUpUser('owner')
  adviser = await signUpUser('adviser')
  mechanic = await signUpUser('mechanic')
  for (const u of [owner, adviser, mechanic]) cleanup.trackUser(u.id)
  workshop = await makeWorkshop(owner, cleanup, 'Fictional Garage')
})
after(async () => {
  await cleanup.run()
})

describe('audit_log catalog', () => {
  it('entity_id is text, not uuid', () => {
    const rows = localQuery<{ data_type: string }>(
      `select data_type from information_schema.columns
       where table_schema = 'public' and table_name = 'audit_log' and column_name = 'entity_id'`,
    )
    assert.equal(rows.length, 1)
    assert.equal(rows[0].data_type, 'text')
  })

  it('authenticated can only SELECT; anon has no privilege at all', () => {
    const rows = localQuery<{ grantee: string; privilege_type: string }>(
      `select grantee, privilege_type from information_schema.role_table_grants
       where table_schema = 'public' and table_name = 'audit_log' and grantee in ('authenticated','anon')`,
    )
    const auth = rows.filter((r) => r.grantee === 'authenticated').map((r) => r.privilege_type)
    assert.deepEqual(auth, ['SELECT'])
    assert.equal(rows.filter((r) => r.grantee === 'anon').length, 0)
  })

  it('RLS is enabled on audit_log', () => {
    const rows = localQuery<{ relrowsecurity: boolean | string }>(
      `select relrowsecurity from pg_class where oid = 'public.audit_log'::regclass`,
    )
    assert.ok(rows[0].relrowsecurity === true || rows[0].relrowsecurity === 't' || rows[0].relrowsecurity === 'true')
  })

  it('audit triggers exist on exactly the 11 audited tables', () => {
    const rows = localQuery<{ tbl: string }>(
      `select distinct c.relname as tbl from pg_trigger t
       join pg_class c on c.oid = t.tgrelid
       join pg_proc p on p.oid = t.tgfoid
       where p.proname = 'write_audit_log' and not t.tgisinternal
       order by 1`,
    )
    assert.deepEqual(rows.map((r) => r.tbl), AUDITED)
  })
  it('service_records has exactly three audit triggers; the _correct one passes the argument correct', () => {
    const rows = localQuery<{ tgname: string; def: string }>(
      `select t.tgname, pg_get_triggerdef(t.oid) as def from pg_trigger t
       join pg_proc p on p.oid = t.tgfoid join pg_namespace n on n.oid = p.pronamespace
       where t.tgrelid = 'public.service_records'::regclass and not t.tgisinternal
         and n.nspname = 'private' and p.proname = 'write_audit_log' order by 1`,
    )
    assert.deepEqual(rows.map((r) => r.tgname), [
      'service_records_write_audit_log', 'service_records_write_audit_log_correct', 'service_records_write_audit_log_update',
    ])
    const correct = rows.find((r) => r.tgname === 'service_records_write_audit_log_correct')
    assert.match(correct?.def ?? '', /EXECUTE FUNCTION private\.write_audit_log\('correct'\)/)
  })

  it('the trigger function is SECURITY DEFINER with an empty search_path', () => {
    const rows = localQuery<{ prosecdef: boolean | string; proconfig: string }>(
      `select prosecdef, proconfig::text as proconfig from pg_proc p
       join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'private' and p.proname = 'write_audit_log'`,
    )
    assert.equal(rows.length, 1)
    assert.ok([true, 't', 'true'].includes(rows[0].prosecdef as never))
    assert.match(rows[0].proconfig, /search_path=(\\?"){2}/)
  })
})

describe('audit_log access', () => {
  it('authenticated cannot insert, update or delete audit rows through the Data API', async () => {
    const ins = await owner.client.from('audit_log').insert({ actor: 'x', action: 'insert', entity: 'x', entity_id: 'x' })
    assert.ok(ins.error, 'insert must be refused')
    const upd = await owner.client.from('audit_log').update({ actor: 'y' }).eq('workshop_id', workshop)
    assert.ok(upd.error, 'update must be refused')
    const del = await owner.client.from('audit_log').delete().eq('workshop_id', workshop)
    assert.ok(del.error, 'delete must be refused')
  })

  it('owner and manager read the workshop audit rows; adviser and mechanic read none', async () => {
    const added = await owner.client.from('workshop_members').insert([
      { workshop_id: workshop, user_id: adviser.id, role: 'service_adviser' },
      { workshop_id: workshop, user_id: mechanic.id, role: 'mechanic' },
    ])
    assert.equal(added.error, null, added.error?.message)

    const ownerRows = await owner.client.from('audit_log').select('*').eq('workshop_id', workshop)
    assert.equal(ownerRows.error, null, ownerRows.error?.message)
    assert.ok((ownerRows.data as unknown[]).length >= 3)

    for (const u of [adviser, mechanic]) {
      const res = await u.client.from('audit_log').select('*').eq('workshop_id', workshop)
      assert.equal((res.data as unknown[] | null)?.length ?? 0, 0)
    }

    const promoted = await owner.client.from('workshop_members').update({ role: 'manager' }).eq('workshop_id', workshop).eq('user_id', adviser.id)
    assert.equal(promoted.error, null, promoted.error?.message)
    const mgrRows = await adviser.client.from('audit_log').select('*').eq('workshop_id', workshop)
    assert.ok(((mgrRows.data as unknown[] | null)?.length ?? 0) >= 3, 'manager must see the workshop audit rows')
  })
})

describe('create_workshop writes audit rows (regression: entity_id is text)', () => {
  it('writes a workshops row and a workshop_members row with no type-cast error', async () => {
    const user = await signUpUser('creator')
    cleanup.trackUser(user.id)
    const id = await makeWorkshop(user, cleanup, 'Fictional Creator Garage')

    const res = await user.client.from('audit_log').select('*').eq('workshop_id', id)
    assert.equal(res.error, null, res.error?.message)
    const rows = res.data as { actor: string; action: string; entity: string; entity_id: string }[]
    const w = rows.filter((r) => r.entity === 'workshops')
    const m = rows.filter((r) => r.entity === 'workshop_members')
    assert.equal(w.length, 1)
    assert.deepEqual([w[0].action, w[0].entity_id, w[0].actor], ['insert', id, user.id])
    assert.equal(m.length, 1)
    assert.deepEqual([m[0].action, m[0].entity_id, m[0].actor], ['insert', user.id, user.id])
  })
})

// Migration 0008 (audit log actor fix): NULL auth.uid() or an 'arn:'-prefixed auth.uid() is logged as 'system'.
describe('audit_log actor for callerless and service_role writes (migration 0008)', () => {
  it('a write with a NULL auth.uid() is logged as actor "system"', (t) => {
    if (TEST_ENV !== 'local') return t.skip('needs direct SQL access to the local stack')
    // The local admin SQL connection has no JWT, so auth.uid() is NULL there.
    const uid = alwaysLocalQuery<{ uid: string | null }>('select auth.uid() as uid')
    assert.equal(uid[0].uid, null)
    const w = alwaysLocalQuery<{ id: string }>(
      `insert into public.workshops (name, city) values ('Fictional Null Actor Garage', 'Lagos') returning id`,
    )
    const id = w[0].id
    try {
      const rows = alwaysLocalQuery<{ actor: string }>(
        `select actor from public.audit_log where entity = 'workshops' and entity_id = '${id}' and action = 'insert'`,
      )
      assert.deepEqual(rows.map((r) => r.actor), ['system'])
    } finally {
      alwaysLocalQuery(`delete from public.workshops where id = '${id}' returning id`)
    }
  })

  // What can be verified where:
  // - Locally, the service_role auth.uid() is the synthetic value 'local-service-role', NOT an 'arn:' value, so the
  //   'arn:' branch of the CASE expression cannot be exercised on the local stack, and no fake ARN is forced here.
  //   Locally this test only confirms that a service_role write still produces an audit row with a non-empty actor.
  // - Against a deployed backend (AMPLIFY_TEST_ENV=preview), the service_role auth.uid() is the signing identity's ARN,
  //   so the same test then asserts the actor is exactly 'system'. That is the real check of the arn: branch and is
  //   run separately against the preview backend.
  it('a service_role write is logged with an actor ("system" when auth.uid() is an ARN)', async () => {
    const svc = serviceClient()
    const { data, error } = await svc
      .from('customers')
      .insert({ workshop_id: workshop, full_name: 'Fictional Service Role Customer' })
      .select('id')
      .single()
    assert.equal(error, null, error?.message)
    const id = (data as { id: string }).id
    cleanup.trackCustomer(id)

    const rows = localQuery<{ actor: string }>(
      `select actor from public.audit_log where entity = 'customers' and entity_id = '${id}' and action = 'insert'`,
    )
    assert.equal(rows.length, 1)
    const actor = rows[0].actor
    assert.ok(actor.length > 0)
    if (TEST_ENV === 'preview') {
      assert.equal(actor, 'system', `service_role writes must be logged as system, got ${actor}`)
    } else {
      assert.ok(['system', 'local-service-role'].includes(actor), `unexpected local actor ${actor}`)
      assert.ok(!actor.startsWith('arn:'))
    }
  })
})

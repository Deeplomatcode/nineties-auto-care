// Tasks 2.2 - 2.6: property tests for migration 0001, using fast-check (numRuns: 100 each).
import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import fc from 'fast-check'
import { Cleanup, makeWorkshop, serviceClient, signUpUser, type TestUser } from './helpers.ts'

const NUM_RUNS = Number(process.env.PBT_NUM_RUNS ?? 100)
const ROLES = ['owner', 'manager', 'service_adviser', 'mechanic'] as const
type Role = (typeof ROLES)[number]
const roleArb = fc.constantFrom<Role>(...ROLES)

const svc = serviceClient()
const cleanup = new Cleanup()
const users: Record<string, TestUser> = {}

before(async () => {
  for (const label of ['owner', 'other', 'member1', 'member2', 'creator']) {
    users[label] = await signUpUser(label)
    cleanup.trackUser(users[label].id)
  }
})
after(async () => {
  await cleanup.run()
})

async function memberRow(workshopId: string, userId: string) {
  const { data, error } = await svc.from('workshop_members').select('*').eq('workshop_id', workshopId).eq('user_id', userId)
  assert.equal(error, null)
  return data ?? []
}

async function addMember(by: TestUser, workshopId: string, userId: string, role: Role) {
  const { error } = await by.client.from('workshop_members').insert({ workshop_id: workshopId, user_id: userId, role })
  assert.equal(error, null, `setup: adding member failed: ${error?.message}`)
}

// --- Property 8 -------------------------------------------------------------
describe('Property 8: whitespace-only workshop name rejection', () => {
  // Whitespace the database treats as whitespace: space, tab, newline, CR, form feed, vertical tab.
  const blankArb = fc.string({ unit: fc.constantFrom(' ', '\t', '\n', '\r', '\f', '\v'), minLength: 0, maxLength: 8 })
  const textUnit = fc.constantFrom(...'abcdefXYZ0189 .-&\'éọ'.split(''))
  const nonBlankArb = fc
    .tuple(
      fc.string({ unit: textUnit, maxLength: 8 }),
      fc.constantFrom(...'aZ9ọ'.split('')),
      fc.string({ unit: textUnit, maxLength: 8 }),
    )
    .map(([a, b, c]) => a + b + c)

  it('rejects empty/whitespace-only names with zero rows; accepts others with exactly two rows', async () => {
    // **Validates: Requirements 8.3**
    const u = users.creator
    const count = async () => {
      const w = await u.client.from('workshops').select('id', { count: 'exact', head: true })
      const m = await u.client.from('workshop_members').select('user_id', { count: 'exact', head: true })
      return (w.count ?? 0) + (m.count ?? 0)
    }
    await fc.assert(
      fc.asyncProperty(fc.oneof(blankArb, nonBlankArb), async (name) => {
        const before = await count()
        const res = await u.client.rpc('create_workshop', { name, city: 'Lagos' })
        if (res.data) cleanup.trackWorkshop(res.data as unknown as string)
        const after = await count()
        if (name.trim() === '') {
          assert.ok(res.error, `name ${JSON.stringify(name)} should be rejected`)
          assert.equal(after - before, 0)
        } else {
          assert.equal(res.error, null, `name ${JSON.stringify(name)} should be accepted`)
          assert.equal(after - before, 2)
        }
      }),
      { numRuns: NUM_RUNS },
    )
  })
})

// --- Property 9 -------------------------------------------------------------
describe('Property 9: one role per user per workshop', () => {
  it('a second membership row for the same (workshop, user) with a different role is rejected', async () => {
    // **Validates: Requirements 8.6**
    const owner = users.owner
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom('member1', 'member2'),
        roleArb,
        roleArb,
        async (who, role1, role2) => {
          fc.pre(role1 !== role2)
          const target = users[who]
          const w = await makeWorkshop(owner, cleanup)
          await addMember(owner, w, target.id, role1)
          const second = await owner.client.from('workshop_members').insert({ workshop_id: w, user_id: target.id, role: role2 })
          assert.ok(second.error, 'second role for the same user must be rejected')
          const rows = await memberRow(w, target.id)
          assert.equal(rows.length, 1)
          assert.equal(rows[0].role, role1)
        },
      ),
      { numRuns: NUM_RUNS },
    )
  })
})

// --- Property 10 ------------------------------------------------------------
describe('Property 10: last-owner protection', () => {
  const notOwner = fc.constantFrom<Role>('manager', 'service_adviser', 'mechanic')

  it('no update or delete can remove the only owner', async () => {
    // **Validates: Requirements 8.8**
    const owner = users.owner
    const extra = users.member1
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom('owner-client', 'manager-client', 'service-role'),
        fc.constantFrom('update', 'delete'),
        notOwner,
        async (actor, op, newRole) => {
          const w = await makeWorkshop(owner, cleanup)
          await addMember(owner, w, extra.id, 'manager') // exactly one owner, plus a manager
          const client = actor === 'service-role' ? svc : actor === 'owner-client' ? owner.client : extra.client
          const q = client.from('workshop_members')
          const res =
            op === 'update'
              ? await q.update({ role: newRole }).eq('workshop_id', w).eq('user_id', owner.id).select()
              : await q.delete().eq('workshop_id', w).eq('user_id', owner.id).select()
          // Rejected, or (for a role with no permission) matched nothing. Either way the owner row survives.
          const rows = await memberRow(w, owner.id)
          assert.equal(rows.length, 1, 'owner row must still exist')
          assert.equal(rows[0].role, 'owner', 'owner role must be unchanged')
          assert.ok(res.error || (res.data?.length ?? 0) === 0, 'the change must not go through')
          // Where the caller can reach the owner row, the trigger itself must be what stops it.
          // A manager's update is stopped earlier by RLS (managers cannot touch owner rows).
          if ((op === 'update' && actor === 'owner-client') || actor === 'service-role') {
            assert.match(res.error?.message ?? '', /at least one owner/)
          }
        },
      ),
      { numRuns: NUM_RUNS },
    )
  })

  it('with two owners, one can step down, and then the remaining one is protected', async () => {
    const owner = users.owner
    const second = users.member2
    const w = await makeWorkshop(owner, cleanup)
    await addMember(owner, w, second.id, 'owner')
    const down = await owner.client.from('workshop_members').update({ role: 'manager' }).eq('workshop_id', w).eq('user_id', second.id).select()
    assert.equal(down.error, null)
    assert.equal(down.data?.[0].role, 'manager')
    const blocked = await owner.client.from('workshop_members').update({ role: 'manager' }).eq('workshop_id', w).eq('user_id', owner.id)
    assert.match(blocked.error?.message ?? '', /at least one owner/)
  })
})

// --- Property 11 ------------------------------------------------------------
describe('Property 11: workshop_members update scope', () => {
  it('only a role-only update succeeds; workshop_id and user_id changes are always rejected', async () => {
    // **Validates: Requirements 8.9**
    const owner = users.owner
    const target = users.member1
    const other = users.member2
    await fc.assert(
      fc.asyncProperty(
        roleArb,
        roleArb,
        fc.record({ role: fc.boolean(), workshop_id: fc.boolean(), user_id: fc.boolean() }).filter((c) => c.role || c.workshop_id || c.user_id),
        async (startRole, newRole, cols) => {
          const w1 = await makeWorkshop(owner, cleanup)
          const w2 = await makeWorkshop(owner, cleanup)
          await addMember(owner, w1, target.id, startRole)
          const patch: Record<string, string> = {}
          if (cols.role) patch.role = newRole
          if (cols.workshop_id) patch.workshop_id = w2
          if (cols.user_id) patch.user_id = other.id
          const res = await owner.client.from('workshop_members').update(patch).eq('workshop_id', w1).eq('user_id', target.id).select()
          const roleOnly = cols.role && !cols.workshop_id && !cols.user_id
          if (roleOnly) {
            assert.equal(res.error, null)
            assert.equal(res.data?.length, 1)
            assert.equal(res.data?.[0].role, newRole)
          } else {
            assert.ok(res.error, 'update touching workshop_id or user_id must be rejected')
            const rows = await memberRow(w1, target.id)
            assert.equal(rows.length, 1)
            assert.equal(rows[0].role, startRole)
            assert.equal((await memberRow(w2, target.id)).length, 0)
            assert.equal((await memberRow(w1, other.id)).length, 0)
          }
        },
      ),
      { numRuns: NUM_RUNS },
    )
  })
})

// --- Property 2 (workshop_members) -------------------------------------------
describe('Property 2: no workshop_id reassignment on workshop_members', () => {
  it('moving a member row to another workshop is rejected for every caller, including service_role', async () => {
    // **Validates: Requirements 2.5**
    const owner = users.owner
    const otherOwner = users.other
    const target = users.member1
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom('owner-in-both', 'owner-in-source-only', 'member-of-destination-only', 'service-role'),
        roleArb,
        async (scenario, role) => {
          const source = await makeWorkshop(owner, cleanup)
          // Destination: owned by the same caller (belongs to both) or by someone else.
          const dest = await makeWorkshop(scenario === 'owner-in-both' ? owner : otherOwner, cleanup)
          await addMember(owner, source, target.id, role)
          const client = scenario === 'service-role' ? svc : scenario === 'member-of-destination-only' ? otherOwner.client : owner.client
          const res = await client.from('workshop_members').update({ workshop_id: dest }).eq('workshop_id', source).eq('user_id', target.id).select()
          assert.ok(res.error || (res.data?.length ?? 0) === 0, 'reassignment must not go through')
          if (scenario === 'service-role') {
            // Grants and RLS do not apply to service_role; the trigger is what stops it.
            assert.match(res.error?.message ?? '', /workshop_id cannot be changed/)
          }
          const rows = await memberRow(source, target.id)
          assert.equal(rows.length, 1)
          assert.equal(rows[0].role, role)
          assert.equal((await memberRow(dest, target.id)).length, 0)
        },
      ),
      { numRuns: NUM_RUNS },
    )
  })
})

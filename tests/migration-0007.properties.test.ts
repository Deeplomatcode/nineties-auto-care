// Task 8.2: property test for migration 0007 (Property 27: audit completeness and non-leakage),
// using fast-check (numRuns: 100 per audited table).
import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import fc from 'fast-check'
import {
  Cleanup, localQuery, makeCustomer, makeServiceRecord, makeVehicle, makeWorkshop, serviceClient, signUpUser,
  type TestUser,
} from './helpers.ts'

const NUM_RUNS = Number(process.env.PBT_NUM_RUNS ?? 100)
const svc = serviceClient()
const cleanup = new Cleanup()
let owner: TestUser
let member: TestUser
let workshop: string
let customer: string
let vehicle: string
let serviceRecord: string

before(async () => {
  owner = await signUpUser('owner')
  member = await signUpUser('member')
  cleanup.trackUser(owner.id)
  cleanup.trackUser(member.id)
  workshop = await makeWorkshop(owner, cleanup, 'Fictional Garage')
  customer = await makeCustomer(owner, cleanup, workshop)
  vehicle = await makeVehicle(owner, cleanup, workshop, customer)
  serviceRecord = await makeServiceRecord(owner, cleanup, workshop, vehicle)
})
after(async () => {
  await cleanup.run()
})

// A recognisable prefix means a random string can never collide with a uuid, an action or a table name.
const secretArb = fc.stringMatching(/^[a-z0-9]{8,20}$/).map((s) => `SENSITIVE-${s}`)
const secretsArb = fc.tuple(secretArb, secretArb)

// A callerless write is logged as 'system'. The local stack gives service_role an auth.uid() of
// 'local-service-role', so that value is accepted too.
const SERVICE = 'service_role'
const SERVICE_ACTORS = ['system', 'local-service-role']

interface AuditRow {
  workshop_id: string | null
  actor: string
  action: string
  entity: string
  entity_id: string
  at: string
}

function must<T extends { error: { message: string } | null }>(res: T, what: string): T {
  if (res.error) throw new Error(`${what} failed: ${res.error.message}`)
  return res
}

async function auditRows(entity: string, entityId: string, action?: string): Promise<AuditRow[]> {
  let q = owner.client.from('audit_log').select('*').eq('entity', entity).eq('entity_id', entityId)
  if (action) q = q.eq('action', action)
  const res = must(await q.order('at', { ascending: false }), `read audit_log for ${entity}`)
  return res.data as unknown as AuditRow[]
}

function assertNoLeak(rows: AuditRow[], secrets: string[]) {
  for (const r of rows) {
    for (const col of [r.entity_id, r.actor, r.entity, r.action]) {
      for (const s of secrets) assert.ok(!col.includes(s), `sensitive string leaked into audit_log: ${col}`)
    }
    assert.ok(!JSON.stringify(r).includes('SENSITIVE-'), 'sensitive string leaked into an audit_log row')
  }
}

/** Runs one write and asserts it produced exactly one new, correct audit row that leaks nothing. */
async function audited(
  op: { entity: string; entityId: string; action: 'insert' | 'update' | 'delete'; actor: string; workshopId: string },
  secrets: string[],
  write: () => PromiseLike<{ error: { message: string } | null }>,
) {
  const before = (await auditRows(op.entity, op.entityId, op.action)).length
  must(await write(), `${op.action} on ${op.entity}`)
  const rows = await auditRows(op.entity, op.entityId, op.action)
  assert.equal(rows.length - before, 1, `${op.action} on ${op.entity} must add exactly one audit row`)
  const row = rows[0]
  assert.equal(row.workshop_id, op.workshopId)
  assert.equal(row.action, op.action)
  assert.equal(row.entity, op.entity)
  assert.equal(row.entity_id, op.entityId)
  if (op.actor === SERVICE) assert.ok(SERVICE_ACTORS.includes(row.actor), `unexpected actor ${row.actor}`)
  else assert.equal(row.actor, op.actor)
  assertNoLeak(await auditRows(op.entity, op.entityId), secrets)
}

// --- Property 27 ------------------------------------------------------------
describe('Property 27: audit completeness and non-leakage', () => {
  it('workshops: insert, update and delete each write one audit row', async () => {
    // **Validates: Requirements 14.1, 14.2, 14.3**
    await fc.assert(
      fc.asyncProperty(secretsArb, async ([s1, s2]) => {
        // Insert as the caller (create_workshop), update as the caller, delete as service_role.
        const created = must(await owner.client.rpc('create_workshop', { name: s1, city: 'Lagos' }), 'create_workshop')
        const id = created.data as unknown as string
        cleanup.trackWorkshop(id)
        const ins = await auditRows('workshops', id)
        assert.equal(ins.length, 1)
        assert.deepEqual([ins[0].action, ins[0].actor, ins[0].workshop_id, ins[0].entity_id], ['insert', owner.id, id, id])

        await audited({ entity: 'workshops', entityId: id, action: 'update', actor: owner.id, workshopId: id }, [s1, s2], () =>
          owner.client.from('workshops').update({ name: s2 }).eq('id', id))

        // The workshop's audit rows become unreadable to its members once it is gone, so read them as admin.
        must(await svc.from('workshops').delete().eq('id', id), 'delete workshop')
        const all = localQuery<AuditRow>(
          `select workshop_id, actor, action, entity, entity_id, at from public.audit_log
           where entity = 'workshops' and entity_id = '${id}' order by at`,
        )
        assert.deepEqual(all.map((r) => r.action).sort(), ['delete', 'insert', 'update'])
        const del = all.find((r) => r.action === 'delete')!
        assert.equal(del.workshop_id, id)
        assert.ok(SERVICE_ACTORS.includes(del.actor), `unexpected actor ${del.actor}`)
        assertNoLeak(all, [s1, s2])
      }),
      { numRuns: NUM_RUNS },
    )
  })

  it('workshop_members: insert and update as the caller, delete as service_role', async () => {
    // **Validates: Requirements 14.1, 14.2, 14.3**
    await fc.assert(
      fc.asyncProperty(secretsArb, async (secrets) => {
        const op = { entity: 'workshop_members', entityId: member.id, workshopId: workshop }
        const keep = { workshop_id: workshop, user_id: member.id }
        try {
          await audited({ ...op, action: 'insert', actor: owner.id }, secrets, () =>
            owner.client.from('workshop_members').insert({ ...keep, role: 'mechanic' }))
          await audited({ ...op, action: 'update', actor: owner.id }, secrets, () =>
            owner.client.from('workshop_members').update({ role: 'service_adviser' }).match(keep))
        } finally {
          await audited({ ...op, action: 'delete', actor: SERVICE }, secrets, () =>
            svc.from('workshop_members').delete().match(keep))
        }
      }),
      { numRuns: NUM_RUNS },
    )
  })

  it('customers: sensitive strings in full_name and notes never reach audit_log', async () => {
    // **Validates: Requirements 14.1, 14.2, 14.3**
    await fc.assert(
      fc.asyncProperty(secretsArb, async (secrets) => {
        const ins = must(
          await owner.client.from('customers').insert({ workshop_id: workshop, full_name: secrets[0], notes: secrets[1] }).select('id').single(),
          'customer insert',
        )
        const id = (ins.data as { id: string }).id
        cleanup.trackCustomer(id)
        const op = { entity: 'customers', entityId: id, workshopId: workshop }
        // The insert already happened; check it, then the update and delete.
        const rows = await auditRows('customers', id, 'insert')
        assert.deepEqual([rows.length, rows[0].actor, rows[0].workshop_id], [1, owner.id, workshop])
        await audited({ ...op, action: 'update', actor: owner.id }, secrets, () =>
          owner.client.from('customers').update({ full_name: secrets[1], notes: secrets[0] }).eq('id', id))
        await audited({ ...op, action: 'delete', actor: SERVICE }, secrets, () => svc.from('customers').delete().eq('id', id))
      }),
      { numRuns: NUM_RUNS },
    )
  })

  it('consents: insert as the caller, update and delete as service_role', async () => {
    // **Validates: Requirements 14.1, 14.2, 14.3**
    await fc.assert(
      fc.asyncProperty(secretsArb, async (secrets) => {
        const ins = must(
          await owner.client.from('consents')
            .insert({ workshop_id: workshop, customer_id: customer, channel: 'whatsapp', purpose: 'service_reminders', status: 'given', captured_by: owner.id, source: secrets[0] })
            .select('id').single(),
          'consent insert',
        )
        const id = (ins.data as { id: string }).id
        const op = { entity: 'consents', entityId: id, workshopId: workshop }
        const rows = await auditRows('consents', id, 'insert')
        assert.deepEqual([rows.length, rows[0].actor, rows[0].workshop_id], [1, owner.id, workshop])
        try {
          await audited({ ...op, action: 'update', actor: SERVICE }, secrets, () =>
            svc.from('consents').update({ source: secrets[1] }).eq('id', id))
        } finally {
          await audited({ ...op, action: 'delete', actor: SERVICE }, secrets, () => svc.from('consents').delete().eq('id', id))
        }
      }),
      { numRuns: NUM_RUNS },
    )
  })

  it('vehicles: sensitive strings in model and notes never reach audit_log', async () => {
    // **Validates: Requirements 14.1, 14.2, 14.3**
    await fc.assert(
      fc.asyncProperty(secretsArb, async (secrets) => {
        const ins = must(
          await owner.client.from('vehicles')
            .insert({ workshop_id: workshop, customer_id: customer, make: 'Toyota', model: secrets[0], notes: secrets[1] })
            .select('id').single(),
          'vehicle insert',
        )
        const id = (ins.data as { id: string }).id
        cleanup.trackVehicle(id)
        const op = { entity: 'vehicles', entityId: id, workshopId: workshop }
        const rows = await auditRows('vehicles', id, 'insert')
        assert.deepEqual([rows.length, rows[0].actor, rows[0].workshop_id], [1, owner.id, workshop])
        await audited({ ...op, action: 'update', actor: owner.id }, secrets, () =>
          owner.client.from('vehicles').update({ notes: secrets[0], model: secrets[1] }).eq('id', id))
        await audited({ ...op, action: 'delete', actor: SERVICE }, secrets, () => svc.from('vehicles').delete().eq('id', id))
      }),
      { numRuns: NUM_RUNS },
    )
  })

  it('service_records: sensitive strings in technician and notes never reach audit_log', async () => {
    // **Validates: Requirements 14.1, 14.2, 14.3**
    await fc.assert(
      fc.asyncProperty(secretsArb, async (secrets) => {
        const ins = must(
          await owner.client.from('service_records')
            .insert({ workshop_id: workshop, vehicle_id: vehicle, service_type: 'oil change', technician: secrets[0], notes: secrets[1] })
            .select('id').single(),
          'service record insert',
        )
        const id = (ins.data as { id: string }).id
        cleanup.trackServiceRecord(id)
        const op = { entity: 'service_records', entityId: id, workshopId: workshop }
        const rows = await auditRows('service_records', id, 'insert')
        assert.deepEqual([rows.length, rows[0].actor, rows[0].workshop_id], [1, owner.id, workshop])
        await audited({ ...op, action: 'update', actor: owner.id }, secrets, () =>
          owner.client.from('service_records').update({ technician: secrets[1], notes: secrets[0] }).eq('id', id))
        await audited({ ...op, action: 'delete', actor: SERVICE }, secrets, () => svc.from('service_records').delete().eq('id', id))
      }),
      { numRuns: NUM_RUNS },
    )
  })

  it('service_costs: sensitive strings and amounts never reach audit_log', async () => {
    // **Validates: Requirements 14.1, 14.2, 14.3**
    await fc.assert(
      fc.asyncProperty(secretsArb, fc.integer({ min: 100000, max: 999999 }), async (secrets, cost) => {
        const ins = must(
          await owner.client.from('service_costs')
            .insert({ workshop_id: workshop, service_record_id: serviceRecord, labour_cost: cost, total_cost: cost, invoice_reference: secrets[0] })
            .select('id').single(),
          'service cost insert',
        )
        const id = (ins.data as { id: string }).id
        cleanup.trackServiceCost(id)
        const op = { entity: 'service_costs', entityId: id, workshopId: workshop }
        const rows = await auditRows('service_costs', id, 'insert')
        assert.deepEqual([rows.length, rows[0].actor, rows[0].workshop_id], [1, owner.id, workshop])
        await audited({ ...op, action: 'update', actor: owner.id }, [...secrets, String(cost)], () =>
          owner.client.from('service_costs').update({ invoice_reference: secrets[1], total_cost: cost + 1 }).eq('id', id))
        await audited({ ...op, action: 'delete', actor: SERVICE }, [...secrets, String(cost)], () =>
          svc.from('service_costs').delete().eq('id', id))
      }),
      { numRuns: NUM_RUNS },
    )
  })

  it('vehicle_passports: the public token never reaches audit_log', async () => {
    // **Validates: Requirements 14.1, 14.2, 14.3**
    await fc.assert(
      fc.asyncProperty(fc.boolean(), async (active) => {
        // A passport has no free-text column, so the secret to look for is its generated token.
        const v = await makeVehicle(owner, cleanup, workshop, customer)
        const op = { entity: 'vehicle_passports', entityId: v, workshopId: workshop }
        cleanup.trackPassport(v)
        const ins = must(
          await owner.client.from('vehicle_passports').insert({ workshop_id: workshop, vehicle_id: v, active }).select('public_token').single(),
          'passport insert',
        )
        const token = (ins.data as { public_token: string }).public_token
        const rows = await auditRows('vehicle_passports', v, 'insert')
        assert.deepEqual([rows.length, rows[0].actor, rows[0].workshop_id], [1, owner.id, workshop])
        await audited({ ...op, action: 'update', actor: owner.id }, [token], () =>
          owner.client.from('vehicle_passports').update({ active: !active }).eq('vehicle_id', v))
        await audited({ ...op, action: 'delete', actor: SERVICE }, [token], () =>
          svc.from('vehicle_passports').delete().eq('vehicle_id', v))
      }),
      { numRuns: NUM_RUNS },
    )
  })
})


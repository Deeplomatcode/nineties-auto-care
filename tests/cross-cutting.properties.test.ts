// Task 9: cross-cutting property tests.
//   Property 1:  role-table access matrix (including cross-workshop denial)
//   Property 28: anonymous caller isolation
// Uses its own ZZ-TEST fixtures (no seed data). Everything created is removed at the end, pass or fail.
import { randomUUID } from 'node:crypto'
import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import fc from 'fast-check'
import { createClient } from '@aws-amplifygen3/backend-client-js'
import {
  BACKEND_URL, Cleanup, PUBLISHABLE_KEY, RUN_PASSWORD, anonClient, makeCustomer, makeReminder, makeServiceRecord,
  makeVehicle, makeVehiclePassport, makeWorkshop, serviceClient, type Client, type TestUser,
} from './helpers.ts'

const NUM_RUNS = Number(process.env.PBT_NUM_RUNS ?? 100)
const RUN_ID = `${Date.now()}-${randomUUID().slice(0, 6)}`
const svc = serviceClient()
const cleanup = new Cleanup()

type Role = 'owner' | 'manager' | 'service_adviser' | 'mechanic'
type Op = 'select' | 'insert' | 'update' | 'delete'
const ROLES: Role[] = ['owner', 'manager', 'service_adviser', 'mechanic']
const OPS: Op[] = ['select', 'insert', 'update', 'delete']
const TABLES = [
  'workshops', 'workshop_members', 'customers', 'consents', 'vehicles', 'odometer_readings',
  'service_records', 'service_costs', 'reminders', 'customer_replies', 'vehicle_passports', 'audit_log',
] as const
type Table = (typeof TABLES)[number]

// Reference model (design document access matrix). R = select, I = insert, U = update. No role has D.
const R = 'select', I = 'insert', U = 'update'
const ALL3: Op[] = [R, I, U]
// NOTE: the design matrix shows '—' for mechanic on `workshops`, but Requirement 2.2 and migration 0001's own
// scenario test ("service_adviser and mechanic can read the workshop") make every member able to read their
// own workshop row (it holds no customer or cost data). The model follows that: mechanic = R.
const MATRIX: Record<Table, Record<Role, Op[]>> = {
  workshops: { owner: [R, U], manager: [R, U], service_adviser: [R], mechanic: [R] },
  workshop_members: { owner: ALL3, manager: ALL3, service_adviser: [R], mechanic: [R] },
  customers: { owner: ALL3, manager: ALL3, service_adviser: ALL3, mechanic: [] },
  consents: { owner: [R, I], manager: [R, I], service_adviser: [R, I], mechanic: [] },
  vehicles: { owner: ALL3, manager: ALL3, service_adviser: ALL3, mechanic: [R] },
  odometer_readings: { owner: [R, I], manager: [R, I], service_adviser: [R, I], mechanic: [R, I] },
  service_records: { owner: ALL3, manager: ALL3, service_adviser: ALL3, mechanic: [R] },
  service_costs: { owner: ALL3, manager: ALL3, service_adviser: ALL3, mechanic: [] },
  reminders: { owner: [R, U], manager: [R, U], service_adviser: [R, U], mechanic: [] },
  customer_replies: { owner: ALL3, manager: ALL3, service_adviser: ALL3, mechanic: [] },
  vehicle_passports: { owner: ALL3, manager: ALL3, service_adviser: ALL3, mechanic: [] },
  audit_log: { owner: [R], manager: [R], service_adviser: [], mechanic: [] },
}

// ---------------------------------------------------------------------------
// ZZ-TEST fixtures
// ---------------------------------------------------------------------------
interface Ws {
  id: string
  customer: string
  vehicle: string // has a passport
  spareVehicle: string // no passport (target of passport inserts)
  serviceRecord: string // has a reminder
  spareServiceRecord: string // no cost row (target of cost inserts)
  costId: string
  reminder: string
  reply: string
  memberRows: Record<string, string> // role -> user_id of an existing member row to update
}
interface Caller {
  role: Role
  home: 'A' | 'B'
  user: TestUser
}

let wsA: Ws
let wsB: Ws
let callers: Caller[]
let spareUserId: string // not a member of anything; used for workshop_members inserts

function must<T extends { error: { message: string } | null }>(res: T, what: string): T {
  if (res.error) throw new Error(`${what} failed: ${res.error.message}`)
  return res
}

async function signUp(label: string): Promise<TestUser> {
  const email = `zz-test-${label}-${RUN_ID}@example.com`
  const client = createClient(BACKEND_URL, PUBLISHABLE_KEY)
  const up = await client.auth.signUp.email({ email, password: RUN_PASSWORD, name: `ZZ-TEST ${label}` })
  if (up.error) throw new Error(`sign-up failed: ${up.error.message}`)
  let id = up.data?.user?.id
  if (!up.data?.session) {
    const inn = await client.auth.signIn.email({ email, password: RUN_PASSWORD })
    if (inn.error) throw new Error(`sign-in failed: ${inn.error.message}`)
    id = inn.data?.user?.id ?? id
  }
  if (!id) throw new Error('no user id returned')
  cleanup.trackUser(id)
  return { id, email, client }
}

async function buildWorkshopData(owner: TestUser, id: string, memberRows: Record<string, string>): Promise<Ws> {
  const customer = await makeCustomer(owner, cleanup, id, { full_name: 'ZZ-TEST Customer' })
  const vehicle = await makeVehicle(owner, cleanup, id, customer)
  const spareVehicle = await makeVehicle(owner, cleanup, id, customer)
  const serviceRecord = await makeServiceRecord(owner, cleanup, id, vehicle)
  const spareServiceRecord = await makeServiceRecord(owner, cleanup, id, vehicle)
  const costRes = must(
    await owner.client.from('service_costs')
      .insert({ workshop_id: id, service_record_id: serviceRecord, labour_cost: 5000, total_cost: 20000 })
      .select('id').single(),
    'cost fixture',
  )
  const costId = (costRes.data as { id: string }).id
  cleanup.trackServiceCost(costId)
  const reminder = await makeReminder(cleanup, id, vehicle, serviceRecord)
  const replyId = randomUUID()
  must(
    await owner.client.from('customer_replies').insert({ id: replyId, workshop_id: id, reminder_id: reminder, reply_text: 'ZZ-TEST reply' }),
    'reply fixture',
  )
  cleanup.trackCustomerReply(replyId)
  await makeVehiclePassport(cleanup, id, vehicle)
  must(
    await owner.client.from('consents').insert({
      workshop_id: id, customer_id: customer, channel: 'whatsapp', purpose: 'service_reminders', status: 'given',
      captured_by: owner.id,
    }),
    'consent fixture',
  )
  must(
    await owner.client.from('odometer_readings').insert({
      workshop_id: id, vehicle_id: vehicle, reading_km: 1000, source: 'staff', confirmed_by: owner.id,
    }),
    'odometer fixture',
  )
  return { id, customer, vehicle, spareVehicle, serviceRecord, spareServiceRecord, costId, reminder, reply: replyId, memberRows }
}

before(async () => {
  const owner = await signUp('owner')
  const manager = await signUp('manager')
  const adviser = await signUp('adviser')
  const mechanic = await signUp('mechanic')
  const ownerB = await signUp('owner-b')
  const spare = await signUp('spare')
  spareUserId = spare.id

  const idA = await makeWorkshop(owner, cleanup, 'ZZ-TEST Workshop A')
  for (const [u, role] of [[manager, 'manager'], [adviser, 'service_adviser'], [mechanic, 'mechanic']] as const) {
    must(await owner.client.from('workshop_members').insert({ workshop_id: idA, user_id: u.id, role }), `add ${role}`)
  }
  const idB = await makeWorkshop(ownerB, cleanup, 'ZZ-TEST Workshop B')

  wsA = await buildWorkshopData(owner, idA, { mechanic: mechanic.id })
  wsB = await buildWorkshopData(ownerB, idB, { owner: ownerB.id })
  callers = [
    { role: 'owner', home: 'A', user: owner },
    { role: 'manager', home: 'A', user: manager },
    { role: 'service_adviser', home: 'A', user: adviser },
    { role: 'mechanic', home: 'A', user: mechanic },
    { role: 'owner', home: 'B', user: ownerB },
  ]
})

after(async () => {
  await cleanup.run()
})

// ---------------------------------------------------------------------------
// Operations against the live Data API. Each returns true when the operation took effect.
// ---------------------------------------------------------------------------
const WS_COLUMN: Record<Table, string> = {
  workshops: 'id', workshop_members: 'workshop_id', customers: 'workshop_id', consents: 'workshop_id',
  vehicles: 'workshop_id', odometer_readings: 'workshop_id', service_records: 'workshop_id',
  service_costs: 'workshop_id', reminders: 'workshop_id', customer_replies: 'workshop_id',
  vehicle_passports: 'workshop_id', audit_log: 'workshop_id',
}

/** Row key (column, value) used to target one existing row of a table in the given workshop. */
function rowKey(table: Table, w: Ws): [string, string] {
  switch (table) {
    case 'workshops': return ['id', w.id]
    case 'workshop_members': {
      const [, uid] = Object.entries(w.memberRows)[0]
      return ['user_id', uid]
    }
    case 'customers': return ['id', w.customer]
    case 'consents': return ['customer_id', w.customer]
    case 'vehicles': return ['id', w.vehicle]
    case 'odometer_readings': return ['vehicle_id', w.vehicle]
    case 'service_records': return ['id', w.serviceRecord]
    case 'service_costs': return ['id', w.costId]
    case 'reminders': return ['id', w.reminder]
    case 'customer_replies': return ['id', w.reply]
    case 'vehicle_passports': return ['vehicle_id', w.vehicle]
    case 'audit_log': return ['workshop_id', w.id]
  }
}

/** A harmless patch that keeps values unchanged or equivalent, for tables with an UPDATE grant. */
function updatePatch(table: Table, w: Ws): Record<string, unknown> {
  switch (table) {
    case 'workshops': return { name: w === wsA ? 'ZZ-TEST Workshop A' : 'ZZ-TEST Workshop B' }
    case 'workshop_members': return { role: w === wsA ? 'mechanic' : 'owner' }
    case 'customers': return { notes: 'ZZ-TEST' }
    case 'vehicles': return { notes: 'ZZ-TEST' }
    case 'service_records': return { notes: 'ZZ-TEST' }
    case 'service_costs': return { invoice_reference: 'ZZ-TEST' }
    case 'reminders': return { outcome: 'pending' }
    case 'customer_replies': return { reply_text: 'ZZ-TEST reply' }
    case 'vehicle_passports': return { active: true }
    default: return { notes: 'ZZ-TEST' } // consents, odometer_readings, audit_log: no UPDATE grant
  }
}

/** Valid insert payload for the target workshop (parents belong to that workshop). */
function insertPayload(table: Table, w: Ws, callerId: string): Record<string, unknown> {
  const base = { workshop_id: w.id }
  switch (table) {
    case 'workshops': return { name: 'ZZ-TEST extra workshop' }
    case 'workshop_members': return { ...base, user_id: spareUserId, role: 'mechanic' }
    case 'customers': return { ...base, id: randomUUID(), full_name: 'ZZ-TEST Extra Customer' }
    case 'consents':
      return { ...base, customer_id: w.customer, channel: 'sms', purpose: 'marketing', status: 'given', captured_by: callerId }
    case 'vehicles': return { ...base, id: randomUUID(), customer_id: w.customer, make: 'Toyota', model: 'Camry' }
    case 'odometer_readings':
      return { ...base, id: randomUUID(), vehicle_id: w.vehicle, reading_km: 2000, source: 'staff', confirmed_by: callerId }
    case 'service_records': return { ...base, id: randomUUID(), vehicle_id: w.vehicle, service_type: 'ZZ-TEST' }
    case 'service_costs':
      return { ...base, id: randomUUID(), service_record_id: w.spareServiceRecord, labour_cost: 1, total_cost: 2 }
    case 'reminders':
      return { ...base, vehicle_id: w.vehicle, service_record_id: w.serviceRecord, trigger: 'date', lead_days: 14, due_on: '2031-01-01', status: 'queued' }
    case 'customer_replies': return { ...base, id: randomUUID(), reminder_id: w.reminder, reply_text: 'ZZ-TEST extra' }
    case 'vehicle_passports': return { ...base, vehicle_id: w.spareVehicle }
    case 'audit_log': return { ...base, actor: callerId, action: 'insert', entity: 'ZZ-TEST', entity_id: 'x' }
  }
}

/** Removes anything an allowed insert created, so each run starts from the same fixtures. */
async function undoInsert(table: Table, payload: Record<string, unknown>) {
  const id = payload.id as string | undefined
  switch (table) {
    case 'workshop_members':
      await svc.from('workshop_members').delete().eq('workshop_id', payload.workshop_id as string).eq('user_id', spareUserId)
      break
    case 'vehicle_passports':
      await svc.from('vehicle_passports').delete().eq('vehicle_id', payload.vehicle_id as string)
      break
    case 'service_costs':
      await svc.from('service_costs').delete().eq('id', id!)
      break
    case 'customers': cleanup.trackCustomer(id!); break
    case 'vehicles': cleanup.trackVehicle(id!); break
    case 'service_records': cleanup.trackServiceRecord(id!); break
    case 'customer_replies': cleanup.trackCustomerReply(id!); break
    case 'consents': // removed by the customer-level cleanup; keep the fixture tidy meanwhile
      await svc.from('consents').delete().eq('customer_id', payload.customer_id as string).eq('channel', 'sms')
      break
    case 'odometer_readings':
      await svc.from('odometer_readings').delete().eq('id', id!)
      break
    default: break
  }
}

/** True when the operation took effect (no error and, for reads and updates, at least one row). */
async function attempt(client: Client, table: Table, op: Op, w: Ws, callerId: string): Promise<boolean> {
  const [keyCol, keyVal] = rowKey(table, w)
  switch (op) {
    case 'select': {
      const { data, error } = await client.from(table).select('*').eq(WS_COLUMN[table], w.id).limit(5)
      return !error && Array.isArray(data) && data.length > 0
    }
    case 'update': {
      const { data, error } = await client.from(table).update(updatePatch(table, w)).eq(keyCol, keyVal).select()
      return !error && Array.isArray(data) && data.length > 0
    }
    case 'delete': {
      const { data, error } = await client.from(table).delete().eq(keyCol, keyVal).select()
      return !error && Array.isArray(data) && data.length > 0
    }
    case 'insert': {
      const payload = insertPayload(table, w, callerId)
      const { error } = await client.from(table).insert(payload)
      if (!error) await undoInsert(table, payload)
      return !error
    }
  }
}

// ---------------------------------------------------------------------------
// Property 1: Role-table access matrix
// ---------------------------------------------------------------------------
describe('Property 1: role-table access matrix (live Data API vs reference model)', () => {
  it('own workshop follows the matrix exactly; another workshop is always denied', async () => {
    // **Validates: Requirements 2.2, 2.3, 2.4, 4.2, 4.4, 5.2, 5.3, 5.4, 5.5, 5.6, 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 8.7**
    await fc.assert(
      fc.asyncProperty(
        fc.record({
          caller: fc.integer({ min: 0, max: 4 }),
          table: fc.constantFrom(...TABLES),
          op: fc.constantFrom(...OPS),
          other: fc.boolean(),
        }),
        async ({ caller: ci, table, op, other }) => {
          const caller = callers[ci]
          const own = caller.home === 'A' ? wsA : wsB
          const foreign = caller.home === 'A' ? wsB : wsA
          const target = other ? foreign : own
          const expected = !other && MATRIX[table][caller.role].includes(op)
          const actual = await attempt(caller.user.client, table, op, target, caller.user.id)
          assert.equal(
            actual, expected,
            `${caller.role} (${caller.home}) ${op} ${table} on ${other ? 'OTHER' : 'own'} workshop: expected ${expected ? 'allow' : 'deny'}`,
          )
        },
      ),
      { numRuns: NUM_RUNS },
    )
  })
})

// ---------------------------------------------------------------------------
// Property 28: Anonymous caller isolation
// ---------------------------------------------------------------------------
describe('Property 28: anonymous caller isolation', () => {
  it('an anonymous caller reads nothing and cannot insert, update or delete on any Business_Table', async () => {
    // **Validates: Requirements 16.1, 16.2, 16.3, 16.4**
    const anon = anonClient()
    await fc.assert(
      fc.asyncProperty(fc.constantFrom(...TABLES), fc.constantFrom(...OPS), async (table, op) => {
        const w = wsA
        if (op === 'select') {
          const { data } = await anon.from(table).select('*').limit(5)
          assert.equal(Array.isArray(data) ? data.length : 0, 0, `anon select on ${table} returned rows`)
          return
        }
        const [keyCol, keyVal] = rowKey(table, w)
        if (op === 'insert') {
          const payload = insertPayload(table, w, 'anonymous')
          const { error } = await anon.from(table).insert(payload)
          assert.ok(error, `anon insert on ${table} was not rejected`)
          if (!error) await undoInsert(table, payload)
          return
        }
        const q = op === 'update'
          ? anon.from(table).update(updatePatch(table, w)).eq(keyCol, keyVal).select()
          : anon.from(table).delete().eq(keyCol, keyVal).select()
        const { data, error } = await q
        assert.ok(error || (Array.isArray(data) && data.length === 0), `anon ${op} on ${table} affected rows`)
      }),
      { numRuns: NUM_RUNS },
    )
  })
})

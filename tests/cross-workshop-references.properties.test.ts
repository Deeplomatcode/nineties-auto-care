// Task 10: Property 2 (odometer_readings; the other tables are covered in migration-000N.properties.test.ts)
// and Property 3 (cross-workshop reference rejection), using fast-check (numRuns: 100).
// Uses its own fresh workshops. Everything created is removed at the end, pass or fail.
import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import fc from 'fast-check'
import {
  Cleanup, makeCustomer, makeReminder, makeServiceRecord, makeVehicle, makeWorkshop, serviceClient, signUpUser,
  type TestUser,
} from './helpers.ts'

const NUM_RUNS = Number(process.env.PBT_NUM_RUNS ?? 100)
const svc = serviceClient()
const cleanup = new Cleanup()
let owner: TestUser // owner of both W1 and W2
let w1: string
let w2: string
// W1 parents (the rows that get wrongly referenced from W2)
const p: Record<'customer' | 'vehicle' | 'serviceRecord' | 'reminder', string> = {} as never
// W2 rows that are valid, so only the one W1 reference is wrong
const q: Record<'customer' | 'vehicle' | 'serviceRecord' | 'reminder', string> = {} as never

before(async () => {
  owner = await signUpUser('owner')
  cleanup.trackUser(owner.id)
  w1 = await makeWorkshop(owner, cleanup, 'ZZ-TEST W1')
  w2 = await makeWorkshop(owner, cleanup, 'ZZ-TEST W2')
  p.customer = await makeCustomer(owner, cleanup, w1)
  p.vehicle = await makeVehicle(owner, cleanup, w1, p.customer)
  p.serviceRecord = await makeServiceRecord(owner, cleanup, w1, p.vehicle)
  p.reminder = await makeReminder(cleanup, w1, p.vehicle, p.serviceRecord)
  q.customer = await makeCustomer(owner, cleanup, w2)
  q.vehicle = await makeVehicle(owner, cleanup, w2, q.customer)
  q.serviceRecord = await makeServiceRecord(owner, cleanup, w2, q.vehicle)
})
after(async () => {
  await cleanup.run()
})

// --- Property 2 (odometer_readings) -----------------------------------------
describe('Property 2: no workshop_id reassignment on odometer_readings', () => {
  it('authenticated cannot move a reading; service_role is stopped by the trigger', async () => {
    // **Validates: Requirements 2.5**
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 0, max: 1_000_000 }), fc.constantFrom('authenticated', 'service-role'), async (km, who) => {
        // Written by service_role: a signed-in 'staff' reading is now checked for plausibility (Spec 4b
        // migration 3), and this property is about workshop_id, not about the figure.
        const ins = await svc
          .from('odometer_readings')
          .insert({ workshop_id: w1, vehicle_id: p.vehicle, reading_km: km, source: 'staff', confirmed_by: owner.id })
          .select('id')
          .single()
        assert.equal(ins.error, null, ins.error?.message)
        const id = (ins.data as { id: string }).id
        const client = who === 'service-role' ? svc : owner.client
        const res = await client.from('odometer_readings').update({ workshop_id: w2 }).eq('id', id).select()
        assert.ok(res.error || (res.data?.length ?? 0) === 0, 'reassignment must not go through')
        if (who === 'service-role') assert.match(res.error?.message ?? '', /workshop_id cannot be changed/)
        const now = (await svc.from('odometer_readings').select('workshop_id').eq('id', id)).data as { workshop_id: string }[]
        assert.equal(now.length, 1)
        assert.equal(now[0].workshop_id, w1)
      }),
      { numRuns: NUM_RUNS },
    )
  })
})

// --- Property 3 -------------------------------------------------------------
interface Rel {
  name: string
  table: string
  fk: string
  /** false when authenticated has no INSERT grant, so only service_role can attempt it */
  authInsert: boolean
  row: (n: number) => Record<string, unknown>
}

const RELS: Rel[] = [
  { name: 'vehicles -> customers', table: 'vehicles', fk: 'vehicles_customer_fk', authInsert: true,
    row: () => ({ customer_id: p.customer, make: 'Orbit', model: 'Saloon One' }) },
  { name: 'consents -> customers', table: 'consents', fk: 'consents_customer_fk', authInsert: true,
    row: () => ({ customer_id: p.customer, channel: 'sms', purpose: 'marketing', status: 'given' }) },
  { name: 'odometer_readings -> vehicles', table: 'odometer_readings', fk: 'odometer_readings_vehicle_fk', authInsert: true,
    row: (n) => ({ vehicle_id: p.vehicle, reading_km: n, source: 'staff' }) },
  { name: 'service_records -> vehicles', table: 'service_records', fk: 'service_records_vehicle_fk', authInsert: true,
    row: () => ({ vehicle_id: p.vehicle, service_type: 'oil change' }) },
  { name: 'service_costs -> service_records', table: 'service_costs', fk: 'service_costs_service_record_fk', authInsert: true,
    row: (n) => ({ service_record_id: p.serviceRecord, labour_cost: n, total_cost: n + 1 }) },
  { name: 'reminders -> vehicles', table: 'reminders', fk: 'reminders_vehicle_fk', authInsert: false,
    row: () => ({ vehicle_id: p.vehicle, service_record_id: q.serviceRecord, trigger: 'date', lead_days: 30, due_on: '2030-01-01', status: 'queued' }) },
  { name: 'reminders -> service_records', table: 'reminders', fk: 'reminders_service_record_fk', authInsert: false,
    row: () => ({ vehicle_id: q.vehicle, service_record_id: p.serviceRecord, trigger: 'date', lead_days: 30, due_on: '2030-01-01', status: 'queued' }) },
  { name: 'customer_replies -> reminders', table: 'customer_replies', fk: 'customer_replies_reminder_fk', authInsert: true,
    row: () => ({ reminder_id: p.reminder, reply_text: 'ZZ-TEST reply' }) },
  { name: 'vehicle_passports -> vehicles', table: 'vehicle_passports', fk: 'vehicle_passports_vehicle_fk', authInsert: false,
    row: () => ({ vehicle_id: p.vehicle }) },
]

describe('Property 3: cross-workshop reference rejection', () => {
  it('covers all nine named parent/child relationships', () => {
    // **Validates: Requirements 2.7**
    assert.equal(new Set(RELS.map((r) => r.name)).size, 9)
  })

  it('a child row in W2 that references a W1 parent is always rejected by the composite foreign key', async () => {
    // **Validates: Requirements 2.6, 2.7**
    await fc.assert(
      fc.asyncProperty(fc.constantFrom(...RELS), fc.integer({ min: 0, max: 1_000_000 }), async (rel, n) => {
        const row = { ...rel.row(n), workshop_id: w2 }
        const res = await svc.from(rel.table).insert(row).select()
        assert.ok(res.error, `${rel.name}: insert must be rejected`)
        assert.ok(res.error.message.includes(rel.fk), `${rel.name}: expected ${rel.fk}, got: ${res.error.message}`)
        assert.equal(res.data?.length ?? 0, 0)
      }),
      { numRuns: NUM_RUNS },
    )
  })

  it('an authenticated owner of W2 is also rejected (the foreign key and RLS agree)', async () => {
    // **Validates: Requirements 2.6, 2.7, 16.5**
    const rels = RELS.filter((r) => r.authInsert)
    await fc.assert(
      fc.asyncProperty(fc.constantFrom(...rels), fc.integer({ min: 0, max: 1_000_000 }), async (rel, n) => {
        const row = { ...rel.row(n), workshop_id: w2 }
        const res = await owner.client.from(rel.table).insert(row).select()
        assert.ok(res.error, `${rel.name}: insert must be rejected`)
        assert.equal(res.data?.length ?? 0, 0)
      }),
      { numRuns: NUM_RUNS },
    )
  })

  it('no stray rows were created in W2 by the rejected inserts', async () => {
    // **Validates: Requirements 2.7**
    const tables = ['consents', 'odometer_readings', 'service_costs', 'reminders', 'customer_replies', 'vehicle_passports']
    for (const t of tables) {
      const { data, error } = await svc.from(t).select('workshop_id').eq('workshop_id', w2)
      assert.equal(error, null)
      // W2 legitimately holds none of these: fixtures create only a customer, vehicle and service record.
      assert.equal(data?.length ?? 0, 0, `${t} must have no W2 rows`)
    }
  })
})

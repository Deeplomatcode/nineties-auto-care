// Tasks 5.2 - 5.7: property tests for migration 0004, using fast-check (numRuns: 100 each).
import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import fc from 'fast-check'
import {
  Cleanup, makeCustomer, makeServiceCost, makeServiceRecord, makeVehicle, makeWorkshop, serviceClient, signUpUser,
  type TestUser,
} from './helpers.ts'

const NUM_RUNS = Number(process.env.PBT_NUM_RUNS ?? 100)
const DAY_MS = 86_400_000
const svc = serviceClient()
const cleanup = new Cleanup()
const users: Record<string, TestUser> = {}
let ownerWorkshop: string
let otherWorkshop: string
let ownerVehicle: string

before(async () => {
  for (const label of ['owner', 'other']) {
    users[label] = await signUpUser(label)
    cleanup.trackUser(users[label].id)
  }
  ownerWorkshop = await makeWorkshop(users.owner, cleanup)
  otherWorkshop = await makeWorkshop(users.other, cleanup)
  const customer = await makeCustomer(users.owner, cleanup, ownerWorkshop)
  ownerVehicle = await makeVehicle(users.owner, cleanup, ownerWorkshop, customer)
})
after(async () => {
  await cleanup.run()
})

async function insertRecord(extra: Record<string, unknown>) {
  const res = await users.owner.client
    .from('service_records')
    .insert({ workshop_id: ownerWorkshop, vehicle_id: ownerVehicle, ...extra })
    .select('id, next_due_date, next_due_mileage')
    .single()
  if (res.data) cleanup.trackServiceRecord((res.data as { id: string }).id)
  return res
}

const isoDate = (d: Date) => d.toISOString().slice(0, 10)

// --- Property 15 ------------------------------------------------------------
describe('Property 15: due-date arithmetic', () => {
  it('next_due_date = last_service_date + service_interval_days, or null if either input is null', async () => {
    // **Validates: Requirements 11.1, 11.3**
    const dateArb = fc.date({ min: new Date('1990-01-01T00:00:00Z'), max: new Date('2100-12-31T00:00:00Z'), noInvalidDate: true })
    await fc.assert(
      fc.asyncProperty(
        fc.option(dateArb, { nil: null }),
        fc.option(fc.integer({ min: 1, max: 20000 }), { nil: null }),
        async (date, days) => {
          const lastDate = date ? isoDate(date) : null
          const res = await insertRecord({ last_service_date: lastDate, service_interval_days: days })
          assert.equal(res.error, null, res.error?.message)
          const expected =
            lastDate !== null && days !== null ? isoDate(new Date(Date.parse(lastDate) + days * DAY_MS)) : null
          assert.equal((res.data as { next_due_date: string | null }).next_due_date, expected)
        },
      ),
      { numRuns: NUM_RUNS },
    )
  })
})

// --- Property 16 ------------------------------------------------------------
describe('Property 16: due-mileage arithmetic', () => {
  it('next_due_mileage = last_service_mileage + mileage_interval, or null if either input is null', async () => {
    // **Validates: Requirements 11.2, 11.4**
    await fc.assert(
      fc.asyncProperty(
        fc.option(fc.integer({ min: 0, max: 1_000_000_000 }), { nil: null }),
        fc.option(fc.integer({ min: 1, max: 1_000_000_000 }), { nil: null }),
        async (mileage, interval) => {
          const res = await insertRecord({ last_service_mileage: mileage, mileage_interval: interval })
          assert.equal(res.error, null, res.error?.message)
          const expected = mileage !== null && interval !== null ? mileage + interval : null
          assert.equal((res.data as { next_due_mileage: number | null }).next_due_mileage, expected)
        },
      ),
      { numRuns: NUM_RUNS },
    )
  })
})

const intArb = fc.oneof(
  fc.integer({ min: -1000, max: 1000 }),
  fc.integer({ min: -2147483648, max: 2147483647 }),
  fc.constantFrom(-1, 0, 1, 2147483647, -2147483648),
)

// --- Property 17 ------------------------------------------------------------
describe('Property 17: positive interval validation', () => {
  it('service_interval_days and mileage_interval accept an integer iff n > 0', async () => {
    // **Validates: Requirements 11.5**
    await fc.assert(
      fc.asyncProperty(intArb, fc.constantFrom('service_interval_days', 'mileage_interval'), async (n, column) => {
        const res = await insertRecord({ [column]: n })
        if (n > 0) assert.equal(res.error, null, `${n} in ${column} should be accepted: ${res.error?.message}`)
        else assert.ok(res.error, `${n} in ${column} should be rejected`)
      }),
      { numRuns: NUM_RUNS },
    )
  })
})

// --- Property 18 ------------------------------------------------------------
describe('Property 18: non-negative warranty period validation', () => {
  it('warranty_period_days accepts an integer iff n >= 0', async () => {
    // **Validates: Requirements 11.11**
    await fc.assert(
      fc.asyncProperty(intArb, async (n) => {
        const res = await insertRecord({ warranty_period_days: n })
        if (n >= 0) assert.equal(res.error, null, `${n} should be accepted: ${res.error?.message}`)
        else assert.ok(res.error, `${n} should be rejected`)
      }),
      { numRuns: NUM_RUNS },
    )
  })
})

// --- Property 19 ------------------------------------------------------------
describe('Property 19: one service_costs row per service record', () => {
  it('a second cost row for the same service record is rejected with a unique violation', async () => {
    // **Validates: Requirements 11.7**
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 0, max: 1_000_000 }),
        fc.integer({ min: 0, max: 1_000_000 }),
        async (labour, total) => {
          const record = await makeServiceRecord(users.owner, cleanup, ownerWorkshop, ownerVehicle)
          const first = await makeServiceCost(users.owner, cleanup, ownerWorkshop, record, { labour_cost: labour, total_cost: total })
          const second = await users.owner.client
            .from('service_costs')
            .insert({ workshop_id: ownerWorkshop, service_record_id: record, labour_cost: total, total_cost: labour })
            .select('id')
            .single()
          if (second.data) cleanup.trackServiceCost((second.data as { id: string }).id)
          assert.ok(second.error, 'second cost row must be rejected')
          // The local Data API reports a unique violation as WRITE_CONFLICT (the caller is a valid owner,
          // all references are valid, so the only possible cause is the unique constraint).
          assert.equal((second.error as { code?: string }).code, 'WRITE_CONFLICT', second.error?.message)
          const rows = (await svc.from('service_costs').select('id').eq('service_record_id', record)).data as { id: string }[]
          assert.deepEqual(rows.map((r) => r.id), [first])
        },
      ),
      { numRuns: NUM_RUNS },
    )
  })
})

// --- Property 2 (service_records, service_costs) ----------------------------
describe('Property 2: no workshop_id reassignment on service_records and service_costs', () => {
  it('moving a row to another workshop is rejected for every caller, including service_role', async () => {
    // **Validates: Requirements 2.5**
    const owner = users.owner
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom('member-of-both', 'member-of-source-only', 'service-role'),
        fc.constantFrom('service_records', 'service_costs'),
        async (scenario, table) => {
          const source = await makeWorkshop(owner, cleanup)
          const dest = scenario === 'member-of-both' ? await makeWorkshop(owner, cleanup) : otherWorkshop
          const customer = await makeCustomer(owner, cleanup, source)
          const vehicle = await makeVehicle(owner, cleanup, source, customer)
          const record = await makeServiceRecord(owner, cleanup, source, vehicle)
          const rowId = table === 'service_records' ? record : await makeServiceCost(owner, cleanup, source, record)
          const client = scenario === 'service-role' ? svc : owner.client
          const res = await client.from(table).update({ workshop_id: dest }).eq('id', rowId).select()
          assert.ok(res.error || (res.data?.length ?? 0) === 0, 'reassignment must not go through')
          if (scenario === 'service-role') assert.match(res.error?.message ?? '', /workshop_id cannot be changed/)
          const now = (await svc.from(table).select('workshop_id').eq('id', rowId)).data as { workshop_id: string }[]
          assert.equal(now.length, 1)
          assert.equal(now[0].workshop_id, source)
        },
      ),
      { numRuns: NUM_RUNS },
    )
  })
})

// Tasks 7.2 - 7.6: property tests for migration 0006 (and Property 2 on vehicle_passports),
// using fast-check (numRuns: 100 each).
import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import fc from 'fast-check'
import {
  anonClient, Cleanup, makeCustomer, makeServiceCost, makeServiceRecord, makeVehicle, makeVehiclePassport, makeWorkshop,
  serviceClient, signUpUser, type TestUser,
} from './helpers.ts'

const NUM_RUNS = Number(process.env.PBT_NUM_RUNS ?? 100)
const svc = serviceClient()
const cleanup = new Cleanup()
let owner: TestUser
let other: TestUser
let workshop: string
let otherWorkshop: string
let customer: string

before(async () => {
  owner = await signUpUser('owner')
  other = await signUpUser('other')
  cleanup.trackUser(owner.id)
  cleanup.trackUser(other.id)
  workshop = await makeWorkshop(owner, cleanup, 'Fictional Garage')
  otherWorkshop = await makeWorkshop(other, cleanup)
  customer = await makeCustomer(owner, cleanup, workshop)
})
after(async () => {
  await cleanup.run()
})

/** Anon call: publishable key only, no Authorization header. */
async function passport(token: string) {
  return anonClient().rpc('get_vehicle_passport', { p_token: token })
}

const plateChar = fc.constantFrom(...'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'.split(''))
const tokenArb = fc.stringMatching(/^[a-f0-9]{40}$/)

// --- Property 23 ------------------------------------------------------------
describe('Property 23: passport token uniqueness', () => {
  it('a second passport cannot reuse a token that already exists', async () => {
    // **Validates: Requirements 13.1**
    await fc.assert(
      fc.asyncProperty(tokenArb, async (token) => {
        const v1 = await makeVehicle(owner, cleanup, workshop, customer)
        const v2 = await makeVehicle(owner, cleanup, workshop, customer)
        await makeVehiclePassport(cleanup, workshop, v1, { public_token: token })
        const dup = await svc.from('vehicle_passports').insert({ workshop_id: workshop, vehicle_id: v2, public_token: token }).select()
        assert.ok(dup.error, 'duplicate token must be rejected')
        assert.match(dup.error?.message ?? '', /unique|duplicate/i)
        const rows = (await svc.from('vehicle_passports').select('vehicle_id').eq('public_token', token)).data as { vehicle_id: string }[]
        assert.deepEqual(rows.map((r) => r.vehicle_id), [v1])
      }),
      { numRuns: NUM_RUNS },
    )
  })
})

// --- Property 24 ------------------------------------------------------------
describe('Property 24: plate masking', () => {
  it('masks every character except the last three; plates of three or fewer are unchanged', async () => {
    // **Validates: Requirements 13.3**
    const reference = (p: string) => (p.length <= 3 ? p : '*'.repeat(p.length - 3) + p.slice(-3))
    const plateArb = fc.oneof(
      fc.array(plateChar, { minLength: 0, maxLength: 12 }).map((a) => a.join('')),
      fc.integer({ min: 0, max: 5 }).chain((n) => fc.array(plateChar, { minLength: n, maxLength: n }).map((a) => a.join(''))),
    )
    await fc.assert(
      fc.asyncProperty(plateArb, async (plate) => {
        const v = await makeVehicle(owner, cleanup, workshop, customer, { plate_normalised: plate })
        const token = await makeVehiclePassport(cleanup, workshop, v)
        const res = await passport(token)
        assert.equal(res.error, null, res.error?.message)
        const rows = res.data as { masked_plate: string }[]
        assert.equal(rows.length, 1)
        assert.equal(rows[0].masked_plate, reference(plate), `plate '${plate}'`)
      }),
      { numRuns: NUM_RUNS, examples: [[''], ['A'], ['AB'], ['ABC'], ['ABCD'], ['ABC123XY']] },
    )
  })
})

// --- Property 25 ------------------------------------------------------------
describe('Property 25: passport field exclusion', () => {
  it('no generated customer, phone, VIN, cost, technician or notes value appears in the result', async () => {
    // **Validates: Requirements 13.4**
    // Each secret has a distinctive prefix so it cannot appear by coincidence in the allowed fields.
    const secret = (prefix: string) => fc.stringMatching(/^[a-z0-9]{10,16}$/).map((s) => `${prefix}${s}`)
    const arb = fc.record({
      name: secret('zzname'),
      email: secret('zzmail').map((s) => `${s}@example.com`),
      address: secret('zzaddr'),
      phone: fc.stringMatching(/^[1-9][0-9]{9}$/).map((s) => `+234${s}`),
      vin: secret('ZZVIN').map((s) => s.toUpperCase()),
      technician: secret('zztech'),
      notes: secret('zznotes'),
      labour: fc.integer({ min: 1000003, max: 9999999 }),
      total: fc.integer({ min: 1000003, max: 9999999 }),
      invoice: secret('zzinv'),
      services: fc.integer({ min: 1, max: 3 }),
    })
    await fc.assert(
      fc.asyncProperty(arb, async (g) => {
        const c = await makeCustomer(owner, cleanup, workshop, {
          full_name: g.name, phone_e164: g.phone, whatsapp_e164: g.phone, email: g.email, address: g.address, notes: g.notes,
        })
        const v = await makeVehicle(owner, cleanup, workshop, c, { make: 'Orbit', model: 'Hatch Two', year: 2010, vin: g.vin, plate_normalised: 'KJA123AA', notes: g.notes })
        for (let i = 0; i < g.services; i++) {
          const r = await makeServiceRecord(owner, cleanup, workshop, v, {
            status: 'completed', last_service_date: `2025-0${i + 1}-10`, service_type: `type ${i}`, technician: g.technician, notes: g.notes,
          })
          await makeServiceCost(owner, cleanup, workshop, r, { labour_cost: g.labour, total_cost: g.total, invoice_reference: g.invoice })
        }
        const token = await makeVehiclePassport(cleanup, workshop, v)
        const res = await passport(token)
        assert.equal(res.error, null, res.error?.message)
        const rows = res.data as Record<string, unknown>[]
        assert.equal(rows.length, g.services)
        const text = JSON.stringify(res.data)
        for (const s of [g.name, g.email, g.address, g.phone, g.phone.slice(1), g.vin, g.technician, g.notes, g.invoice, String(g.labour), String(g.total), 'KJA123AA']) {
          assert.ok(!text.includes(s), `'${s}' must not appear in the passport result`)
        }
        // Only the 17 documented columns are ever present.
        for (const row of rows) {
          assert.deepEqual(Object.keys(row).sort(), [
            'body_type', 'corrected_on', 'fuel_type', 'last_updated', 'make', 'masked_plate', 'model', 'next_due_date', 'next_due_mileage',
            'record_reference', 'service_date', 'service_interval_days', 'service_mileage', 'service_type', 'workshop_name', 'workshop_whatsapp', 'year',
          ])
        }
      }),
      { numRuns: NUM_RUNS },
    )
  })
})

// --- Property 26 ------------------------------------------------------------
describe('Property 26: unknown and inactive tokens look the same', () => {
  it('both return zero rows with no error', async () => {
    // **Validates: Requirements 13.5, 13.7**
    await fc.assert(
      fc.asyncProperty(fc.oneof(tokenArb, fc.string({ maxLength: 60 })), fc.boolean(), async (unknownToken, hasInactive) => {
        const unknown = await passport(unknownToken)
        assert.equal(unknown.error, null, `unknown token raised: ${unknown.error?.message}`)
        assert.deepEqual(unknown.data, [])

        if (hasInactive) {
          const v = await makeVehicle(owner, cleanup, workshop, customer, { plate_normalised: 'ABC123' })
          const token = await makeVehiclePassport(cleanup, workshop, v, { active: false })
          const inactive = await passport(token)
          assert.equal(inactive.error, null, `inactive token raised: ${inactive.error?.message}`)
          assert.deepEqual(inactive.data, unknown.data)
          // Switching it on makes the very same token return the vehicle.
          const on = await svc.from('vehicle_passports').update({ active: true }).eq('vehicle_id', v)
          assert.equal(on.error, null)
          assert.equal(((await passport(token)).data as unknown[]).length, 1)
        }
      }),
      { numRuns: NUM_RUNS },
    )
  })
})

// --- Property 2 (vehicle_passports) -----------------------------------------
describe('Property 2: no workshop_id reassignment on vehicle_passports', () => {
  it('moving a passport to another workshop is rejected for every caller, including service_role', async () => {
    // **Validates: Requirements 2.5**
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom('member-of-both', 'member-of-source-only', 'service-role'),
        async (scenario) => {
          const source = await makeWorkshop(owner, cleanup)
          const dest = scenario === 'member-of-both' ? await makeWorkshop(owner, cleanup) : otherWorkshop
          const cust = await makeCustomer(owner, cleanup, source)
          const veh = await makeVehicle(owner, cleanup, source, cust)
          await makeVehiclePassport(cleanup, source, veh)
          const client = scenario === 'service-role' ? svc : owner.client
          const res = await client.from('vehicle_passports').update({ workshop_id: dest }).eq('vehicle_id', veh).select()
          assert.ok(res.error || (res.data?.length ?? 0) === 0, 'reassignment must not go through')
          if (scenario === 'service-role') assert.match(res.error?.message ?? '', /workshop_id cannot be changed/)
          const now = (await svc.from('vehicle_passports').select('workshop_id').eq('vehicle_id', veh)).data as { workshop_id: string }[]
          assert.equal(now.length, 1)
          assert.equal(now[0].workshop_id, source)
        },
      ),
      { numRuns: NUM_RUNS },
    )
  })
})


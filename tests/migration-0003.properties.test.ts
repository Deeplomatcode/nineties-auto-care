// Tasks 4.2 - 4.4: property tests for migration 0003, using fast-check (numRuns: 100 each).
import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import fc from 'fast-check'
import { Cleanup, makeCustomer, makeVehicle, makeWorkshop, serviceClient, signUpUser, type TestUser } from './helpers.ts'

const NUM_RUNS = Number(process.env.PBT_NUM_RUNS ?? 100)
const svc = serviceClient()
const cleanup = new Cleanup()
const users: Record<string, TestUser> = {}
let ownerWorkshop: string
let otherWorkshop: string
let ownerCustomer: string
let ownerVehicle: string

before(async () => {
  for (const label of ['owner', 'other']) {
    users[label] = await signUpUser(label)
    cleanup.trackUser(users[label].id)
  }
  ownerWorkshop = await makeWorkshop(users.owner, cleanup)
  otherWorkshop = await makeWorkshop(users.other, cleanup)
  ownerCustomer = await makeCustomer(users.owner, cleanup, ownerWorkshop)
  ownerVehicle = await makeVehicle(users.owner, cleanup, ownerWorkshop, ownerCustomer)
})
after(async () => {
  await cleanup.run()
})

// --- Property 6 -------------------------------------------------------------
describe('Property 6: plate format validation', () => {
  const PLATE = /^[A-Z0-9]*$/
  const valid = fc.string({ unit: fc.constantFrom(...'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'.split('')), maxLength: 12 })
  const noisy = fc.string({ unit: fc.constantFrom(...'ABZ09az -_/.\n'.split('')), maxLength: 12 })
  const plateArb = fc.oneof(valid, noisy, valid.map((s) => s + '\n'), valid.map((s) => s.toLowerCase()), fc.constant(''))

  it('plate_normalised accepts a string iff it matches ^[A-Z0-9]*$', async () => {
    // **Validates: Requirements 3.5**
    await fc.assert(
      fc.asyncProperty(plateArb, async (plate) => {
        const res = await users.owner.client
          .from('vehicles')
          .insert({ workshop_id: ownerWorkshop, customer_id: ownerCustomer, plate_normalised: plate })
          .select('id')
          .single()
        if (res.data) cleanup.trackVehicle((res.data as { id: string }).id)
        if (PLATE.test(plate)) assert.equal(res.error, null, `${JSON.stringify(plate)} should be accepted: ${res.error?.message}`)
        else assert.ok(res.error, `${JSON.stringify(plate)} should be rejected`)
      }),
      { numRuns: NUM_RUNS },
    )
  })
})

// --- Property 7 -------------------------------------------------------------
describe('Property 7: non-negative numeric validation', () => {
  const intArb = fc.oneof(
    fc.integer({ min: -1000, max: 1000 }),
    fc.integer({ min: -2147483648, max: 2147483647 }),
    fc.constantFrom(-1, 0, 1, 2147483647, -2147483648),
  )

  it('vehicles.current_mileage and odometer_readings.reading_km accept an integer iff n >= 0', async () => {
    // **Validates: Requirements 3.6**
    await fc.assert(
      fc.asyncProperty(intArb, fc.constantFrom('current_mileage', 'reading_km'), async (n, column) => {
        let res
        if (column === 'current_mileage') {
          res = await users.owner.client
            .from('vehicles')
            .insert({ workshop_id: ownerWorkshop, customer_id: ownerCustomer, current_mileage: n })
            .select('id')
            .single()
          if (res.data) cleanup.trackVehicle((res.data as { id: string }).id)
        } else {
          res = await users.owner.client
            .from('odometer_readings')
            .insert({ workshop_id: ownerWorkshop, vehicle_id: ownerVehicle, reading_km: n, source: 'service_visit' })
            .select('id')
            .single()
        }
        if (n >= 0) assert.equal(res.error, null, `${n} in ${column} should be accepted: ${res.error?.message}`)
        else assert.ok(res.error, `${n} in ${column} should be rejected`)
      }),
      { numRuns: NUM_RUNS },
    )
  })
})

// --- Property 2 (vehicles) --------------------------------------------------
describe('Property 2: no workshop_id reassignment on vehicles', () => {
  it('moving a vehicle to another workshop is rejected for every caller, including service_role', async () => {
    // **Validates: Requirements 2.5**
    const owner = users.owner
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom('member-of-both', 'member-of-source-only', 'service-role'),
        async (scenario) => {
          const source = await makeWorkshop(owner, cleanup)
          const dest = scenario === 'member-of-both' ? await makeWorkshop(owner, cleanup) : otherWorkshop
          const customer = await makeCustomer(owner, cleanup, source)
          const vehicle = await makeVehicle(owner, cleanup, source, customer)
          const client = scenario === 'service-role' ? svc : owner.client
          const res = await client.from('vehicles').update({ workshop_id: dest }).eq('id', vehicle).select()
          assert.ok(res.error || (res.data?.length ?? 0) === 0, 'reassignment must not go through')
          if (scenario === 'service-role') assert.match(res.error?.message ?? '', /workshop_id cannot be changed/)
          const now = (await svc.from('vehicles').select('workshop_id').eq('id', vehicle)).data as { workshop_id: string }[]
          assert.equal(now.length, 1)
          assert.equal(now[0].workshop_id, source)
        },
      ),
      { numRuns: NUM_RUNS },
    )
  })
})

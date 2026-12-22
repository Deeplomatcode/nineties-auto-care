// Task 11.1 (Spec 4b): integration tests for migration 3, the reading plausibility trigger.
// The trigger is compared with the pure reference checkReading (src/lib/readings.ts) on a generated sample.
// Requirements: 11.4, 11.5, 11.6, 11.7, 11.10, 11.11
import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import fc from 'fast-check'
import { Cleanup, makeCustomer, makeVehicle, makeWorkshop, serviceClient, signUpUser, type TestUser } from './helpers.ts'
import { checkReading, type ReadingLike } from '../src/lib/readings.ts'

const NUM_RUNS = Number(process.env.PBT_NUM_RUNS ?? 100)
const svc = serviceClient()
const cleanup = new Cleanup()
const DAY = 86_400_000
let owner: TestUser
let workshop: string
let customer: string

async function seedReading(vehicle: string, r: ReadingLike & { voided?: boolean }) {
  const res = await svc.from('odometer_readings').insert({
    workshop_id: workshop, vehicle_id: vehicle, reading_km: r.reading_km, read_at: new Date(r.read_at).toISOString(),
    source: 'service_visit', confirmed_by: 'plausibility-test',
    ...(r.voided ? { voided_at: new Date().toISOString(), voided_by: 'plausibility-test', void_reason: 'Test void' } : {}),
  })
  assert.equal(res.error, null, res.error?.message)
}

before(async () => {
  owner = await signUpUser('owner-plaus')
  cleanup.trackUser(owner.id)
  workshop = await makeWorkshop(owner, cleanup)
  customer = await makeCustomer(owner, cleanup, workshop)
})

after(async () => {
  await cleanup.run()
})

describe('migration 3: plausibility trigger agrees with checkReading', () => {
  it('Feature: reply-capture-ai, the trigger refuses exactly what checkReading refuses', async () => {
    // **Validates: Requirements 11.4, 11.5, 11.6, 11.7, 11.10**
    const sample = fc.record({
      prevKm: fc.option(fc.integer({ min: 0, max: 1_400_000 }), { nil: null }),
      gapHours: fc.integer({ min: 0, max: 24 * 60 }),
      // New figure relative to the previous one, spread around the refusal edges.
      delta: fc.oneof(
        fc.integer({ min: -5_000, max: -1 }),
        fc.integer({ min: 0, max: 2_000 }),
        fc.integer({ min: 2_000, max: 80_000 }),
      ),
      outOfRange: fc.boolean(),
      voidedLater: fc.option(fc.integer({ min: 1, max: 200_000 }), { nil: null }),
      source: fc.constantFrom('staff', 'customer_reply'),
    })
    await fc.assert(
      fc.asyncProperty(sample, async ({ prevKm, gapHours, delta, outOfRange, voidedLater, source }) => {
        const vehicle = await makeVehicle(owner, cleanup, workshop, customer)
        const now = Date.now()
        const prevAt = now - gapHours * 3_600_000
        const active: ReadingLike[] = []
        if (prevKm !== null) {
          active.push({ reading_km: prevKm, read_at: new Date(prevAt) })
          await seedReading(vehicle, active[0])
        }
        // A voided reading, higher and more recent than the active one, must be ignored.
        if (voidedLater !== null) {
          await seedReading(vehicle, { reading_km: (prevKm ?? 0) + voidedLater, read_at: new Date(prevAt + 60_000), voided: true })
        }
        const base = prevKm ?? 10_000
        const km = outOfRange ? 1_500_001 + (Math.abs(delta) % 1000) : Math.max(0, base + delta)
        const readAt = new Date(now)
        const expected = checkReading({ reading_km: km, read_at: readAt }, active)
        const res = await owner.client.from('odometer_readings').insert({
          workshop_id: workshop, vehicle_id: vehicle, reading_km: km, read_at: readAt.toISOString(), source,
        })
        if (expected.ok) {
          assert.equal(res.error, null, `km ${km} after ${JSON.stringify(active)}: ${res.error?.message}`)
        } else {
          assert.ok(res.error, `km ${km} after ${JSON.stringify(active)} must be refused with ${expected.code}`)
          assert.equal(res.error.message, expected.code)
          if (expected.previousKm !== undefined) assert.equal(res.error.details, String(expected.previousKm))
        }
      }),
      { numRuns: NUM_RUNS },
    )
  })
})

describe('migration 3: writes the check does not apply to', () => {
  it('a lower service_visit reading by a signed-in user is still accepted', async () => {
    // **Validates: Requirements 11.11**
    const vehicle = await makeVehicle(owner, cleanup, workshop, customer)
    await seedReading(vehicle, { reading_km: 50_000, read_at: new Date(Date.now() - DAY) })
    const res = await owner.client.from('odometer_readings').insert({
      workshop_id: workshop, vehicle_id: vehicle, reading_km: 1_000, source: 'service_visit',
    })
    assert.equal(res.error, null, res.error?.message)
  })

  it('record_service (also used by CSV import) can still save a lower visit mileage', async () => {
    // **Validates: Requirements 11.11**
    const vehicle = await makeVehicle(owner, cleanup, workshop, customer)
    await seedReading(vehicle, { reading_km: 60_000, read_at: new Date(Date.now() - DAY) })
    const res = await owner.client.rpc('record_service', {
      p_workshop_id: workshop, p_vehicle_id: vehicle, p_service_type: 'oil change', p_last_service_mileage: 2_000,
    })
    assert.equal(res.error, null, res.error?.message)
    cleanup.trackServiceRecord(res.data as unknown as string)
    const rows = (await svc.from('odometer_readings').select('reading_km, source').eq('vehicle_id', vehicle).eq('reading_km', 2_000)).data ?? []
    assert.deepEqual(rows, [{ reading_km: 2_000, source: 'service_visit' }])
  })

  it('service_role can still write a lower or fast-rising staff or customer_reply reading', async () => {
    // **Validates: Requirements 11.11**
    const vehicle = await makeVehicle(owner, cleanup, workshop, customer)
    await seedReading(vehicle, { reading_km: 70_000, read_at: new Date(Date.now() - DAY) })
    for (const [km, source] of [[1_000, 'staff'], [500_000, 'customer_reply']] as const) {
      const res = await svc.from('odometer_readings').insert({
        workshop_id: workshop, vehicle_id: vehicle, reading_km: km, source, confirmed_by: 'plausibility-test',
      })
      assert.equal(res.error, null, `service_role ${source} ${km}: ${res.error?.message}`)
    }
  })
})

describe('migration 3b: server writes and NULL source', () => {
  it('a signed-in reading with a NULL source is checked, and a lower figure is refused', async () => {
    // **Validates: Requirements 11.5, 11.11**
    const vehicle = await makeVehicle(owner, cleanup, workshop, customer)
    await seedReading(vehicle, { reading_km: 80_000, read_at: new Date(Date.now() - DAY) })
    const low = await owner.client.from('odometer_readings').insert({ workshop_id: workshop, vehicle_id: vehicle, reading_km: 1_000 })
    assert.ok(low.error, 'NULL-source lower reading must be refused')
    assert.equal(low.error.message, 'reading_lower_than_previous')
    const ok = await owner.client.from('odometer_readings').insert({ workshop_id: workshop, vehicle_id: vehicle, reading_km: 80_100 })
    assert.equal(ok.error, null, ok.error?.message)
  })

  it('service_role accepts a lower reading whatever the source, including none', async () => {
    // **Validates: Requirements 11.11**
    const vehicle = await makeVehicle(owner, cleanup, workshop, customer)
    await seedReading(vehicle, { reading_km: 90_000, read_at: new Date(Date.now() - DAY) })
    for (const source of ['service_visit', 'staff', 'customer_reply', null]) {
      const res = await svc.from('odometer_readings').insert({
        workshop_id: workshop, vehicle_id: vehicle, reading_km: 100, source, confirmed_by: 'plausibility-test',
      })
      assert.equal(res.error, null, `service_role ${source}: ${res.error?.message}`)
    }
  })
})

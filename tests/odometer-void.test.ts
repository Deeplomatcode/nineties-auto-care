// Task 11.1 (Spec 4b): integration tests for migration 3, voiding a reading.
// Requirements: 12.4, 12.5, 12.6, 12.7, 12.8, 12.9, 12.11, 12.12, 12.16
import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  alwaysLocalQuery, Cleanup, makeCustomer, makeVehicle, makeWorkshop, serviceClient, signUpUser, type TestUser,
} from './helpers.ts'

const svc = serviceClient()
const cleanup = new Cleanup()
const DAY = 86_400_000
let owner: TestUser
let manager: TestUser
let adviser: TestUser
let mechanic: TestUser
let other: TestUser
let workshop: string
let otherWorkshop: string
let customer: string

async function newVehicle(): Promise<string> {
  return makeVehicle(owner, cleanup, workshop, customer)
}

/** Readings are set up as service_visit rows by service_role, so the plausibility check plays no part. */
async function reading(vehicle: string, km: number, daysAgo: number): Promise<string> {
  const r = await svc.from('odometer_readings').insert({
    workshop_id: workshop, vehicle_id: vehicle, reading_km: km, read_at: new Date(Date.now() - daysAgo * DAY).toISOString(),
    source: 'service_visit', confirmed_by: 'void-test',
  }).select('id').single()
  assert.equal(r.error, null, r.error?.message)
  return (r.data as { id: string }).id
}

async function row(id: string) {
  const { data, error } = await svc.from('odometer_readings').select('*').eq('id', id).single()
  assert.equal(error, null, error?.message)
  return data as Record<string, unknown>
}

async function vehicleMileage(id: string) {
  const { data, error } = await svc.from('vehicles').select('current_mileage, mileage_updated_at').eq('id', id).single()
  assert.equal(error, null, error?.message)
  return data as { current_mileage: number | null; mileage_updated_at: string | null }
}

async function setVehicleMileage(id: string, km: number, at: string) {
  const { error } = await svc.from('vehicles').update({ current_mileage: km, mileage_updated_at: at }).eq('id', id)
  assert.equal(error, null, error?.message)
}

function voidAs(user: TestUser, id: string, reason = 'Typed the wrong figure') {
  return user.client.from('odometer_readings').update({ voided_by: user.id, void_reason: reason }).eq('id', id).select()
}

before(async () => {
  owner = await signUpUser('owner-void')
  manager = await signUpUser('manager-void')
  adviser = await signUpUser('adviser-void')
  mechanic = await signUpUser('mechanic-void')
  other = await signUpUser('other-void')
  for (const u of [owner, manager, adviser, mechanic, other]) cleanup.trackUser(u.id)
  workshop = await makeWorkshop(owner, cleanup)
  otherWorkshop = await makeWorkshop(other, cleanup)
  for (const [u, role] of [[manager, 'manager'], [adviser, 'service_adviser'], [mechanic, 'mechanic']] as const) {
    const { error } = await svc.from('workshop_members').insert({ workshop_id: workshop, user_id: u.id, role })
    if (error) throw new Error(`membership setup failed: ${error.message}`)
  }
  customer = await makeCustomer(owner, cleanup, workshop)
})

after(async () => {
  await cleanup.run()
})

describe('migration 3: who can void', () => {
  it('an owner and a manager can void; the database sets the time and keeps the rest of the row', async () => {
    const v = await newVehicle()
    for (const user of [owner, manager]) {
      const id = await reading(v, 10_000, 30)
      const before = await row(id)
      const started = Date.now()
      const res = await voidAs(user, id)
      assert.equal(res.error, null, res.error?.message)
      assert.equal(res.data?.length, 1)
      const now = await row(id)
      assert.equal(now.voided_by, user.id)
      assert.equal(now.void_reason, 'Typed the wrong figure')
      assert.ok(now.voided_at, 'voided_at is set')
      assert.ok(Math.abs(new Date(now.voided_at as string).getTime() - started) < 60_000, 'voided_at is the database time')
      for (const col of Object.keys(before)) {
        if (['voided_at', 'voided_by', 'void_reason'].includes(col)) continue
        assert.deepEqual(now[col], before[col], `${col} must not change`)
      }
    }
  })

  it('a mechanic, an adviser and another workshop are refused in the database', async () => {
    const v = await newVehicle()
    const id = await reading(v, 20_000, 30)
    for (const user of [mechanic, adviser, other]) {
      const res = await voidAs(user, id)
      assert.ok(res.error || (res.data?.length ?? 0) === 0, 'void must not go through')
      const now = await row(id)
      assert.equal(now.voided_at, null)
      assert.equal(now.voided_by, null)
      assert.equal(now.void_reason, null)
    }
    assert.ok(otherWorkshop)
  })

  it('voided_by must be the caller', async () => {
    const v = await newVehicle()
    const id = await reading(v, 21_000, 30)
    const res = await owner.client.from('odometer_readings').update({ voided_by: manager.id, void_reason: 'Wrong car' }).eq('id', id).select()
    assert.ok(res.error, 'voiding in someone else\'s name must be refused')
    assert.equal((await row(id)).voided_at, null)
  })
})

describe('migration 3: the reason and the one-way rule', () => {
  it('a reason must be 3 to 200 characters after trimming', async () => {
    const v = await newVehicle()
    const id = await reading(v, 30_000, 30)
    for (const bad of ['', 'ab', '   ', '  ab  ', 'x'.repeat(201)]) {
      const res = await voidAs(owner, id, bad)
      assert.ok(res.error, `reason ${JSON.stringify(bad.slice(0, 10))} must be refused`)
      assert.equal((await row(id)).voided_at, null)
    }
    const noReason = await owner.client.from('odometer_readings').update({ voided_by: owner.id }).eq('id', id).select()
    assert.ok(noReason.error, 'a void with no reason must be refused')
    const ok = await voidAs(owner, id, 'x'.repeat(200))
    assert.equal(ok.error, null, ok.error?.message)
    assert.ok((await row(id)).voided_at)
  })

  it('signed-in users cannot change any other column, and nothing can be deleted', async () => {
    const v = await newVehicle()
    const id = await reading(v, 31_000, 30)
    for (const patch of [{ reading_km: 5 }, { read_at: new Date().toISOString() }, { source: 'staff' }, { error_pct: 1 }]) {
      const res = await owner.client.from('odometer_readings').update(patch).eq('id', id).select()
      assert.ok(res.error || (res.data?.length ?? 0) === 0, `${Object.keys(patch)[0]} must not change`)
    }
    await voidAs(owner, id)
    const del = await owner.client.from('odometer_readings').delete().eq('id', id).select()
    assert.ok(del.error || (del.data?.length ?? 0) === 0)
    const now = await row(id)
    assert.equal(now.reading_km, 31_000)
    assert.equal(now.source, 'service_visit')
  })

  it('voiding twice and un-voiding are refused, for staff and for service_role', async () => {
    const v = await newVehicle()
    const id = await reading(v, 32_000, 30)
    assert.equal((await voidAs(owner, id)).error, null)
    const first = await row(id)
    const again = await voidAs(manager, id, 'Another reason')
    assert.ok(again.error || (again.data?.length ?? 0) === 0)
    const unOwner = await owner.client.from('odometer_readings').update({ voided_by: null, void_reason: null, voided_at: null }).eq('id', id).select()
    assert.ok(unOwner.error || (unOwner.data?.length ?? 0) === 0)
    const unSvc = await svc.from('odometer_readings').update({ voided_by: null, void_reason: null, voided_at: null }).eq('id', id).select()
    assert.match(unSvc.error?.message ?? '', /reading_already_voided/)
    const reSvc = await svc.from('odometer_readings').update({ void_reason: 'Changed reason' }).eq('id', id).select()
    assert.match(reSvc.error?.message ?? '', /reading_already_voided/)
    const now = await row(id)
    assert.deepEqual([now.voided_at, now.voided_by, now.void_reason], [first.voided_at, first.voided_by, first.void_reason])
  })
})

describe('migration 3: the vehicle\'s last known mileage after a void', () => {
  it('goes back to the latest remaining reading when the voided figure was on the vehicle', async () => {
    const v = await newVehicle()
    await reading(v, 10_000, 10)
    const latest = await reading(v, 12_000, 5)
    await setVehicleMileage(v, 12_000, new Date(Date.now() - 5 * DAY).toISOString())
    assert.equal((await voidAs(owner, latest)).error, null)
    const m = await vehicleMileage(v)
    assert.equal(m.current_mileage, 10_000)
    const earlier = (await svc.from('odometer_readings').select('read_at').eq('vehicle_id', v).eq('reading_km', 10_000).single()).data as { read_at: string }
    assert.equal(new Date(m.mileage_updated_at!).getTime(), new Date(earlier.read_at).getTime())
  })

  it('does not change when the voided figure was not the one on the vehicle', async () => {
    const v = await newVehicle()
    const older = await reading(v, 10_000, 10)
    await reading(v, 12_000, 5)
    const at = new Date(Date.now() - 5 * DAY).toISOString()
    await setVehicleMileage(v, 12_000, at)
    assert.equal((await voidAs(owner, older)).error, null)
    const m = await vehicleMileage(v)
    assert.equal(m.current_mileage, 12_000)
    assert.equal(new Date(m.mileage_updated_at!).getTime(), new Date(at).getTime())
  })

  it('is cleared when no active reading remains', async () => {
    const v = await newVehicle()
    const only = await reading(v, 15_000, 5)
    await setVehicleMileage(v, 15_000, new Date(Date.now() - 5 * DAY).toISOString())
    assert.equal((await voidAs(manager, only)).error, null)
    const m = await vehicleMileage(v)
    assert.equal(m.current_mileage, null)
    assert.equal(m.mileage_updated_at, null)
  })
})

describe('migration 3: audit', () => {
  it('a void writes one audit row with identifiers and the action only', async () => {
    const v = await newVehicle()
    const id = await reading(v, 40_000, 5)
    const reason = 'Reading belonged to another car'
    assert.equal((await voidAs(owner, id, reason)).error, null)
    const rows = alwaysLocalQuery(
      `select * from public.audit_log where entity = 'odometer_readings' and entity_id = '${id}' order by at`,
    )
    assert.equal(rows.length, 1)
    const a = rows[0]
    assert.deepEqual(Object.keys(a).sort(), ['action', 'actor', 'at', 'entity', 'entity_id', 'id', 'workshop_id'])
    assert.equal(a.action, 'update')
    assert.equal(a.actor, owner.id)
    assert.equal(a.workshop_id, workshop)
    const text = JSON.stringify(a)
    assert.ok(!text.includes(reason), 'no reason text in the audit row')
    assert.ok(!text.includes('40000'), 'no reading in the audit row')
  })
})

describe('migration 3b: void fixes', () => {
  it('a signed-in void with a NULL reason is refused, whichever columns are named', async () => {
    const v = await newVehicle()
    const id = await reading(v, 50_000, 5)
    const res = await owner.client.from('odometer_readings').update({ voided_by: owner.id, void_reason: null }).eq('id', id).select()
    assert.ok(res.error, 'NULL reason must be refused')
    const svcRes = await svc.from('odometer_readings').update({ voided_at: new Date().toISOString(), voided_by: 'void-test' }).eq('id', id).select()
    assert.ok(svcRes.error, 'service_role void with no reason must be refused by the constraint')
    assert.equal((await row(id)).voided_at, null)
  })

  it('naming only voided_by and void_reason still rolls the mileage back and writes exactly one audit row', async () => {
    const v = await newVehicle()
    await reading(v, 10_000, 10)
    const latest = await reading(v, 12_000, 5)
    await setVehicleMileage(v, 12_000, new Date(Date.now() - 5 * DAY).toISOString())
    assert.equal((await voidAs(owner, latest, 'Wrong figure typed')).error, null)
    assert.equal((await vehicleMileage(v)).current_mileage, 10_000)
    const rows = alwaysLocalQuery(`select * from public.audit_log where entity = 'odometer_readings' and entity_id = '${latest}'`)
    assert.equal(rows.length, 1)
    assert.deepEqual(Object.keys(rows[0]).sort(), ['action', 'actor', 'at', 'entity', 'entity_id', 'id', 'workshop_id'])
    assert.ok(!JSON.stringify(rows[0]).includes('Wrong figure typed'))
  })

  it('the void triggers fire only on the void, not on other updates', async () => {
    const v = await newVehicle()
    const id = await reading(v, 51_000, 5)
    const e = await svc.from('odometer_readings').update({ error_pct: 2 }).eq('id', id)
    assert.equal(e.error, null, e.error?.message)
    const rows = alwaysLocalQuery(`select * from public.audit_log where entity = 'odometer_readings' and entity_id = '${id}'`)
    assert.equal(rows.length, 0)
  })
})

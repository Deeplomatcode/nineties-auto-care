// Task 2.1 (Service Passport): integration tests for migration M1 (columns, grants, corrections table).
// Requirements: 9.6, 9.8, 9.9, 12.11, 13.16
// Local stack only. All data is invented and removed at the end.
import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { importOneRow } from '../src/importRows.ts'
import { validateRow } from '../src/lib/validateRow.ts'
import { Cleanup, localQuery, makeCustomer, makeServiceRecord, makeVehicle, makeWorkshop, serviceClient, signUpUser, type TestUser } from './helpers.ts'

const DEMO_WORKSHOP = 'd0000000-0000-4000-9000-000000000001'
const STAFF = ['owner', 'manager', 'service_adviser'] as const
const svc = serviceClient()
const cleanup = new Cleanup()
const users: Record<string, TestUser> = {}
const correctionIds: string[] = []
let workshopA: string
let workshopB: string
let ownerB: TestUser
let customerA: string
let vehicleA: string
let vehicleB: string
let recordA: string
let recordB: string
let nonDemoBodyTypeCount = 0

function assertDenied(error: { code?: string; message?: string } | null | undefined, who: string) {
  assert.ok(error, `${who}: expected an error`)
  assert.equal(error.code, '42501', `${who}: expected 42501, got ${error.code} ${error.message}`)
}

async function addMember(workshop: string, user: TestUser, role: string) {
  const { error } = await svc.from('workshop_members').insert({ workshop_id: workshop, user_id: user.id, role })
  if (error) throw new Error(`membership setup failed: ${error.message}`)
}

before(async () => {
  // Taken before this file sets any body_type: no vehicle outside the demo workshop may have one.
  const rows = localQuery(`select count(*) as n from public.vehicles where workshop_id <> '${DEMO_WORKSHOP}' and body_type is not null`)
  nonDemoBodyTypeCount = Number(rows[0]?.n ?? 0)

  for (const label of [...STAFF, 'mechanic']) {
    users[label] = await signUpUser(`passport-${label}`)
    cleanup.trackUser(users[label].id)
  }
  workshopA = await makeWorkshop(users.owner, cleanup, 'Passport Insert Workshop A')
  await addMember(workshopA, users.manager, 'manager')
  await addMember(workshopA, users.service_adviser, 'service_adviser')
  await addMember(workshopA, users.mechanic, 'mechanic')
  customerA = await makeCustomer(users.owner, cleanup, workshopA, { full_name: 'Test Customer A', phone_e164: '+2348000000011' })
  vehicleA = await makeVehicle(users.owner, cleanup, workshopA, customerA, { make: 'Demo', model: 'Saloon', plate_normalised: 'DEM011AA' })
  recordA = await makeServiceRecord(users.owner, cleanup, workshopA, vehicleA)

  ownerB = await signUpUser('passport-owner-b')
  cleanup.trackUser(ownerB.id)
  workshopB = await makeWorkshop(ownerB, cleanup, 'Passport Insert Workshop B')
  const customerB = await makeCustomer(ownerB, cleanup, workshopB, { full_name: 'Test Customer B', phone_e164: '+2348000000012' })
  vehicleB = await makeVehicle(ownerB, cleanup, workshopB, customerB, { make: 'Demo', model: 'Saloon', plate_normalised: 'DEM012AA' })
  recordB = await makeServiceRecord(ownerB, cleanup, workshopB, vehicleB)
})

after(async () => {
  // The corrections table has no DELETE grant for the Data API; service_role bypasses grants.
  for (const id of correctionIds) {
    const { error } = await svc.from('service_record_corrections').delete().eq('id', id)
    if (error) console.error(`could not remove correction ${id}: ${error.message}`)
  }
  // Records created by record_service and by the import path.
  const vehicles = await svc.from('vehicles').select('id').in('workshop_id', [workshopA, workshopB].filter(Boolean))
  const ids = ((vehicles.data ?? []) as { id: string }[]).map((v) => v.id)
  if (ids.length) {
    const recs = await svc.from('service_records').select('id').in('vehicle_id', ids)
    for (const r of (recs.data ?? []) as { id: string }[]) cleanup.trackServiceRecord(r.id)
  }
  await cleanup.run()
})

describe('M1: service_records insert path (Requirements 9.8, 9.9, 12.11)', () => {
  for (const role of STAFF) {
    for (const column of ['replaced_at', 'corrects_record_id', 'recorded_at'] as const) {
      it(`${role}: an insert naming ${column} is refused with 42501`, async () => {
        const value = column === 'corrects_record_id' ? recordA : new Date().toISOString()
        const res = await users[role].client
          .from('service_records')
          .insert({ workshop_id: workshopA, vehicle_id: vehicleA, service_type: 'oil change', [column]: value })
        assertDenied(res.error, `${role} insert ${column}`)
      })

      it(`${role}: an update of ${column} is refused with 42501`, async () => {
        const value = column === 'corrects_record_id' ? recordA : new Date().toISOString()
        const res = await users[role].client.from('service_records').update({ [column]: value }).eq('id', recordA)
        assertDenied(res.error, `${role} update ${column}`)
      })
    }

    it(`${role}: the same insert without them succeeds and recorded_at comes from the default`, async () => {
      const before = Date.now()
      const id = await makeServiceRecord(users[role], cleanup, workshopA, vehicleA)
      const { data, error } = await svc.from('service_records').select('recorded_at, replaced_at, corrects_record_id').eq('id', id).single()
      assert.equal(error, null, error?.message)
      const row = data as { recorded_at: string; replaced_at: string | null; corrects_record_id: string | null }
      assert.ok(row.recorded_at, 'recorded_at is set')
      assert.ok(Math.abs(new Date(row.recorded_at).getTime() - before) < 60_000, 'recorded_at is about now')
      assert.equal(row.replaced_at, null)
      assert.equal(row.corrects_record_id, null)
    })
  }

  it('record_service (SECURITY INVOKER) still succeeds for a service adviser', async () => {
    const res = await users.service_adviser.client.rpc('record_service', {
      p_workshop_id: workshopA, p_vehicle_id: vehicleA, p_service_type: 'brake check', p_last_service_mileage: 41_000,
    })
    assert.equal(res.error, null, res.error?.message)
    const id = res.data as unknown as string
    cleanup.trackServiceRecord(id)
    const { data } = await svc.from('service_records').select('recorded_at').eq('id', id).single()
    assert.ok((data as { recorded_at: string }).recorded_at, 'recorded_at default applied')
  })

  it('the CSV import path (importOneRow) still writes a service record as an adviser', async () => {
    const result = validateRow(
      {
        'customer name': 'Import Test Customer', phone: '0800 000 0013', whatsapp: '', email: '',
        plate: 'DEM 013 AA', VIN: '', make: 'Demo', model: 'Saloon', year: '2018',
        'vehicle use': 'private', 'last service date': '15/11/2025', 'last service mileage': '52000',
        'service type': 'Oil change', 'interval days': '', 'interval km': '', consent: '',
      },
      new Date('2025-12-01T00:00:00Z'),
    )
    assert.equal(result.ok, true)
    if (!result.ok) return
    const outcome = await importOneRow(users.service_adviser.client, workshopA, result.row, 'none', null, null)
    assert.equal(outcome.kind, 'imported', JSON.stringify(outcome))
    if (outcome.kind === 'imported') {
      cleanup.trackCustomer(outcome.customerId)
      cleanup.trackVehicle(outcome.vehicleId)
      const { data } = await svc.from('service_records').select('id').eq('vehicle_id', outcome.vehicleId)
      assert.equal((data ?? []).length, 1, 'the import wrote one service record')
    }
  })
})

describe('M1: vehicles.body_type (Requirement 9.6)', () => {
  for (const value of ['saloon', 'suv', 'pickup', 'hatchback']) {
    it(`accepts ${value}`, async () => {
      const res = await users.owner.client.from('vehicles').update({ body_type: value }).eq('id', vehicleA).select('body_type').single()
      assert.equal(res.error, null, res.error?.message)
      assert.equal((res.data as { body_type: string }).body_type, value)
    })
  }

  it("rejects 'bus' with the check constraint (23514)", async () => {
    const res = await users.owner.client.from('vehicles').update({ body_type: 'bus' }).eq('id', vehicleA)
    assert.ok(res.error, 'expected an error')
    assert.equal(res.error.code, '23514', `${res.error.code} ${res.error.message}`)
  })

  it('a mechanic cannot set body_type (update changes nothing, insert is refused)', async () => {
    await svc.from('vehicles').update({ body_type: null }).eq('id', vehicleA)
    const upd = await users.mechanic.client.from('vehicles').update({ body_type: 'suv' }).eq('id', vehicleA)
    if (upd.error === null) {
      const { data } = await svc.from('vehicles').select('body_type').eq('id', vehicleA).single()
      assert.equal((data as { body_type: string | null }).body_type, null, 'no row may change for a mechanic')
    }
    const ins = await users.mechanic.client
      .from('vehicles')
      .insert({ workshop_id: workshopA, customer_id: customerA, make: 'Demo', model: 'Saloon', body_type: 'suv' })
    assert.ok(ins.error, 'a mechanic insert must be refused')
  })

  it('demo workshop cars: body_type is null or matches the model, never a wrong value', (t) => {
    const demo = localQuery(`select id from public.workshops where id = '${DEMO_WORKSHOP}'`)
    if (demo.length === 0) {
      t.skip('demo workshop does not exist on this local stack; backfill assertion skipped')
      return
    }
    const rows = localQuery(`select model, body_type, count(*) as n from public.vehicles where workshop_id = '${DEMO_WORKSHOP}' group by 1, 2`)
    const matching: Record<string, string> = { saloon: 'saloon', suv: 'suv', 'crossover two': 'suv', pickup: 'pickup', hatchback: 'hatchback' }
    for (const r of rows) {
      const model = String(r.model ?? '').toLowerCase()
      const allowed = model in matching ? matching[model] : null
      assert.ok(
        r.body_type === null || r.body_type === allowed,
        `demo ${r.model} has body_type ${r.body_type}; expected null or ${allowed}`,
      )
    }
  })

  it('no vehicle outside the demo workshop had a body_type before this file ran', () => {
    assert.equal(nonDemoBodyTypeCount, 0)
  })
})

describe('M1: service_record_corrections (Requirement 13.16)', () => {
  before(async () => {
    for (const [workshop, record] of [[workshopA, recordA], [workshopB, recordB]] as const) {
      const { data, error } = await svc
        .from('service_record_corrections')
        .insert({ workshop_id: workshop, record_id: record, kind: 'withdrawn', corrected_by: 'passport-test', reason: 'Entered by mistake' })
        .select('id')
        .single()
      if (error) throw new Error(`correction seed failed: ${error.message}`)
      correctionIds.push((data as { id: string }).id)
    }
  })

  for (const role of ['mechanic', 'service_adviser'] as const) {
    it(`${role} reads zero rows`, async () => {
      const res = await users[role].client.from('service_record_corrections').select('id')
      assert.equal(res.error, null, res.error?.message)
      assert.deepEqual(res.data, [])
    })
  }

  for (const role of ['owner', 'manager'] as const) {
    it(`${role} reads only their own workshop's rows`, async () => {
      const res = await users[role].client.from('service_record_corrections').select('id, workshop_id, record_id')
      assert.equal(res.error, null, res.error?.message)
      const rows = (res.data ?? []) as { id: string; workshop_id: string; record_id: string }[]
      assert.equal(rows.length, 1)
      assert.equal(rows[0].workshop_id, workshopA)
      assert.equal(rows[0].record_id, recordA)
    })
  }

  it("another workshop's owner sees only their own row", async () => {
    const res = await ownerB.client.from('service_record_corrections').select('workshop_id')
    assert.equal(res.error, null, res.error?.message)
    assert.deepEqual(res.data, [{ workshop_id: workshopB }])
  })

  for (const role of [...STAFF, 'mechanic'] as const) {
    it(`${role} cannot insert, update or delete (42501)`, async () => {
      const ins = await users[role].client
        .from('service_record_corrections')
        .insert({ workshop_id: workshopA, record_id: recordA, kind: 'replaced', corrected_by: 'x', reason: 'Not allowed here' })
      assertDenied(ins.error, `${role} insert`)
      const upd = await users[role].client.from('service_record_corrections').update({ reason: 'Changed it' }).eq('id', correctionIds[0])
      assertDenied(upd.error, `${role} update`)
      const del = await users[role].client.from('service_record_corrections').delete().eq('id', correctionIds[0])
      assertDenied(del.error, `${role} delete`)
    })
  }
})

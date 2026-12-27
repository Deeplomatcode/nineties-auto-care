// Task 4.1 (Service Passport): integration tests for re-issue (migration M3).
// Requirements: 11.4, 11.5, 11.7 to 11.11, 11.14
// Local stack only. All data is invented and removed at the end (audit_log rows are append-only and stay).
import { randomUUID } from 'node:crypto'
import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import fc from 'fast-check'
import {
  Cleanup, alwaysLocalQuery, anonClient, makeCustomer, makeVehicle, makeVehiclePassport, makeWorkshop,
  serviceClient, signUpUser, type TestUser,
} from './helpers.ts'

const TOKEN_RE = /^[0-9a-f]{32}$/
const svc = serviceClient()
const cleanup = new Cleanup()
const users = {} as Record<'owner' | 'manager' | 'service_adviser' | 'mechanic' | 'other', TestUser>
let workshop: string
let otherWorkshop: string
let customer: string
let plateSeq = 51
const startedAt = new Date()

const SEED = {
  last_service_date: '2025-06-01', last_service_mileage: 50000, service_interval_days: 180,
  mileage_interval: 5000, service_type: 'oil change', status: 'completed',
}

type AuditRow = { id: string; workshop_id: string; actor: string; action: string; entity: string; entity_id: string; at: string }

function auditRows(vehicleId: string): AuditRow[] {
  return alwaysLocalQuery<AuditRow>(
    `select id::text, workshop_id::text, actor, action, entity, entity_id, at::text from public.audit_log
      where entity = 'vehicle_passports' and entity_id = '${vehicleId}' order by at, id`,
  )
}
const countAction = (rows: AuditRow[], action: string) => rows.filter((r) => r.action === action).length

/** A fresh vehicle with one completed service record and a passport (non-demo). */
async function makePassportVehicle(): Promise<{ vehicle: string; token: string }> {
  const plate = `DEM${String(plateSeq++).padStart(3, '0')}AA`
  const vehicle = await makeVehicle(users.owner, cleanup, workshop, customer, { make: 'Demo', model: 'Saloon', plate_normalised: plate })
  const rec = await svc.from('service_records').insert({ workshop_id: workshop, vehicle_id: vehicle, ...SEED }).select('id').single()
  if (rec.error) throw new Error(`record insert failed: ${rec.error.message}`)
  cleanup.trackServiceRecord((rec.data as { id: string }).id)
  const token = await makeVehiclePassport(cleanup, workshop, vehicle)
  return { vehicle, token }
}

async function passportRow(vehicle: string) {
  const { data, error } = await svc.from('vehicle_passports').select('*').eq('vehicle_id', vehicle).single()
  if (error) throw new Error(`read passport failed: ${error.message}`)
  return data as { vehicle_id: string; workshop_id: string; public_token: string; active: boolean; issued_at: string }
}

async function publicRows(token: string): Promise<unknown[]> {
  const res = await anonClient().rpc('get_vehicle_passport', { p_token: token })
  if (res.error) throw new Error(`get_vehicle_passport failed: ${res.error.message}`)
  return (res.data ?? []) as unknown[]
}

async function reissue(caller: TestUser | 'anon', vehicle: string) {
  const client = caller === 'anon' ? anonClient() : caller.client
  return client.rpc('reissue_vehicle_passport', { p_vehicle_id: vehicle })
}

/** Names of public tables whose rows contain the text anywhere (whole-row text search). */
function tablesContaining(text: string): string[] {
  assert.match(text, TOKEN_RE)
  const tables = alwaysLocalQuery<{ table_name: string }>(
    `select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by 1`,
  ).map((t) => t.table_name)
  return tables.filter((t) => Number(alwaysLocalQuery<{ c: string }>(
    `select count(*)::text as c from public."${t}" x where x::text like '%${text}%'`,
  )[0].c) > 0)
}

before(async () => {
  for (const label of ['owner', 'manager', 'service_adviser', 'mechanic', 'other'] as const) {
    users[label] = await signUpUser(`reissue-${label}`)
    cleanup.trackUser(users[label].id)
  }
  workshop = await makeWorkshop(users.owner, cleanup, 'Passport Reissue Test Workshop')
  otherWorkshop = await makeWorkshop(users.other, cleanup, 'Passport Reissue Test Other Workshop')
  for (const [label, role] of [['manager', 'manager'], ['service_adviser', 'service_adviser'], ['mechanic', 'mechanic']] as const) {
    const { error } = await svc.from('workshop_members').insert({ workshop_id: workshop, user_id: users[label].id, role })
    if (error) throw new Error(`membership setup failed: ${error.message}`)
  }
  customer = await makeCustomer(users.owner, cleanup, workshop, { full_name: 'Test Customer Reissue', phone_e164: '+2348000000051' })
})

after(async () => {
  await cleanup.run()
  // Nothing of this file may remain (audit_log rows are append-only by design and are not counted).
  const ids = [workshop, otherWorkshop].filter(Boolean)
  if (ids.length) {
    const left = alwaysLocalQuery<{ c: string }>(`select count(*)::text as c from public.workshops where id in (${ids.map((i) => `'${i}'`).join(',')})`)[0].c
    assert.equal(left, '0', 'test workshops must be gone')
  }
  const plates = alwaysLocalQuery<{ c: string }>(`select count(*)::text as c from public.vehicles where plate_normalised like 'DEM05_AA' or plate_normalised like 'DEM06_AA'`)[0].c
  assert.equal(plates, '0', 'test vehicles must be gone')
})

describe('re-issue: who may (Requirements 11.4, 11.5)', () => {
  for (const label of ['owner', 'manager'] as const) {
    it(`${label} re-issues: a new 32-hex token comes back and is stored`, async () => {
      const { vehicle, token } = await makePassportVehicle()
      const res = await reissue(users[label], vehicle)
      assert.equal(res.error, null, res.error?.message)
      const fresh = res.data as unknown as string
      assert.match(fresh, TOKEN_RE)
      assert.notEqual(fresh, token)
      assert.equal((await passportRow(vehicle)).public_token, fresh)
    })
  }

  const DENIED: Array<['service_adviser' | 'mechanic' | 'other' | 'anon', string]> = [
    ['service_adviser', 'service adviser'], ['mechanic', 'mechanic'], ['other', 'owner of another workshop'], ['anon', 'anonymous caller'],
  ]
  for (const [who, label] of DENIED) {
    it(`${label}: refused, old token keeps working, no audit row`, async () => {
      const { vehicle, token } = await makePassportVehicle()
      const auditBefore = auditRows(vehicle)
      const before = await passportRow(vehicle)
      const res = await reissue(who === 'anon' ? 'anon' : users[who], vehicle)
      assert.ok(res.error, 'expected an error')
      const text = `${res.error?.code ?? ''} ${res.error?.message ?? ''}`
      if (who === 'anon') {
        // EXECUTE is granted to authenticated only (design), so the Data API refuses anon before the function runs.
        assert.match(text, /not_allowed|42501|permission denied/i, text)
      } else {
        assert.match(text, /not_allowed/, text)
      }
      assert.deepEqual(await passportRow(vehicle), before, 'passport row unchanged')
      assert.equal((await publicRows(token)).length > 0, true, 'old token still works')
      assert.equal(auditRows(vehicle).length, auditBefore.length, 'no audit row for a failed re-issue')
    })
  }

  it('a vehicle id with no passport gives the same not_allowed', async () => {
    const res = await reissue(users.owner, randomUUID())
    assert.match(`${res.error?.message}`, /not_allowed/)
  })
  it('a vehicle of the workshop that has no passport gives not_allowed too', async () => {
    const plate = `DEM${String(plateSeq++).padStart(3, '0')}AA`
    const vehicle = await makeVehicle(users.owner, cleanup, workshop, customer, { make: 'Demo', model: 'Saloon', plate_normalised: plate })
    const res = await reissue(users.owner, vehicle)
    assert.match(`${res.error?.message}`, /not_allowed/)
  })
})

describe('re-issue: effect on the tokens and the row (Requirements 11.7 to 11.9)', () => {
  it('old token returns no rows, new token returns the history', async () => {
    const { vehicle, token } = await makePassportVehicle()
    assert.ok((await publicRows(token)).length >= 1, 'history is visible before')
    const res = await reissue(users.owner, vehicle)
    assert.equal(res.error, null, res.error?.message)
    const fresh = res.data as unknown as string
    assert.equal((await publicRows(token)).length, 0)
    assert.ok((await publicRows(fresh)).length >= 1, 'new token shows the history')
  })
  it('an inactive passport becomes active and issued_at moves forward', async () => {
    const { vehicle } = await makePassportVehicle()
    const off = await svc.from('vehicle_passports').update({ active: false, issued_at: '2025-01-01T00:00:00Z' }).eq('vehicle_id', vehicle)
    assert.equal(off.error, null, off.error?.message)
    const before = await passportRow(vehicle)
    assert.equal(before.active, false)
    const res = await reissue(users.manager, vehicle)
    assert.equal(res.error, null, res.error?.message)
    const after = await passportRow(vehicle)
    assert.equal(after.active, true)
    assert.ok(new Date(after.issued_at) > new Date(before.issued_at), 'issued_at moved forward')
    assert.ok(new Date(after.issued_at).getTime() >= startedAt.getTime() - 5000, 'issued_at is recent')
    assert.ok((await publicRows(res.data as unknown as string)).length >= 1)
  })
  it('the workshop and vehicle of the passport do not change', async () => {
    const { vehicle } = await makePassportVehicle()
    await reissue(users.owner, vehicle)
    const row = await passportRow(vehicle)
    assert.equal(row.vehicle_id, vehicle)
    assert.equal(row.workshop_id, workshop)
  })
})

describe('re-issue: audit and storage (Requirements 11.10, 11.11)', () => {
  it('exactly one reissue audit row, no update row, and no token in any audit column', async () => {
    const { vehicle, token } = await makePassportVehicle()
    const before = auditRows(vehicle)
    const res = await reissue(users.owner, vehicle)
    assert.equal(res.error, null, res.error?.message)
    const fresh = res.data as unknown as string
    const after = auditRows(vehicle)
    assert.equal(after.length - before.length, 1, 'exactly one new audit row')
    assert.equal(countAction(after, 'reissue') - countAction(before, 'reissue'), 1)
    assert.equal(countAction(after, 'update') - countAction(before, 'update'), 0, 'no update row')
    const row = after.find((r) => !before.some((b) => b.id === r.id))!
    assert.equal(row.action, 'reissue')
    assert.equal(row.entity, 'vehicle_passports')
    assert.equal(row.entity_id, vehicle)
    assert.equal(row.workshop_id, workshop)
    assert.equal(row.actor, users.owner.id)
    for (const [col, val] of Object.entries(row)) {
      assert.ok(!String(val).includes(token), `old token not in audit column ${col}`)
      assert.ok(!String(val).includes(fresh), `new token not in audit column ${col}`)
    }
  })
  it('a manager re-issue records the manager as actor', async () => {
    const { vehicle } = await makePassportVehicle()
    const before = auditRows(vehicle)
    await reissue(users.manager, vehicle)
    const row = auditRows(vehicle).find((r) => !before.some((b) => b.id === r.id))!
    assert.equal(row.action, 'reissue')
    assert.equal(row.actor, users.manager.id)
  })
  it('the old token is stored in no table; only the new token is in vehicle_passports', async () => {
    const { vehicle, token } = await makePassportVehicle()
    assert.ok(tablesContaining(token).includes('vehicle_passports'), 'sanity: the scan finds a stored token')
    const res = await reissue(users.owner, vehicle)
    const fresh = res.data as unknown as string
    assert.deepEqual(tablesContaining(token), [], 'old token is in no public table')
    const held = alwaysLocalQuery<{ public_token: string }>(`select public_token from public.vehicle_passports where vehicle_id = '${vehicle}'`)
    assert.deepEqual(held.map((h) => h.public_token), [fresh])
    const audit = alwaysLocalQuery<{ c: string }>(`select count(*)::text c from public.audit_log a where a::text like '%${token}%' or a::text like '%${fresh}%'`)[0].c
    assert.equal(audit, '0')
  })
  it('a plain active change by staff writes exactly one update audit row and no reissue row', async () => {
    const { vehicle } = await makePassportVehicle()
    const before = auditRows(vehicle)
    const res = await users.service_adviser.client.from('vehicle_passports').update({ active: false }).eq('vehicle_id', vehicle).select('active')
    assert.equal(res.error, null, res.error?.message)
    assert.equal(((res.data ?? []) as unknown[]).length, 1)
    const after = auditRows(vehicle)
    assert.equal(countAction(after, 'update') - countAction(before, 'update'), 1)
    assert.equal(countAction(after, 'reissue') - countAction(before, 'reissue'), 0)
    assert.equal(after.length - before.length, 1)
  })
})

describe('Property 10', () => {
  let vehicle: string
  let firstToken: string
  before(async () => {
    const made = await makePassportVehicle()
    vehicle = made.vehicle
    firstToken = made.token
  })

  it('Feature: service-passport, Property 10: re-issue leaves exactly one valid token', async () => {
    let current = firstToken
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 1, max: 5 }), fc.constantFrom('owner', 'manager'), async (n, who) => {
        const tokens = [current]
        for (let i = 0; i < n; i++) {
          const res = await reissue(users[who], vehicle)
          assert.equal(res.error, null, res.error?.message)
          tokens.push(res.data as unknown as string)
        }
        current = tokens[tokens.length - 1]
        for (const t of tokens) assert.match(t, TOKEN_RE)
        assert.equal(new Set(tokens).size, tokens.length, 'no two tokens equal')
        assert.equal((await passportRow(vehicle)).public_token, current)
        assert.ok((await publicRows(current)).length >= 1, 'latest token returns rows')
        for (const old of tokens.slice(0, -1)) assert.equal((await publicRows(old)).length, 0, 'earlier token returns none')
      }),
      { numRuns: 100 },
    )
  })
})

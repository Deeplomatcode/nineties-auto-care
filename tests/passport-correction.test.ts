// Task 3.2 (Service Passport): integration tests for correct_service_record (migration M2).
// Requirements: 13.2 to 13.11, 13.16, 13.20. Properties 12 and 13 (database side).
// Local stack only. All data is invented and removed at the end.
import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import fc from 'fast-check'
import { Cleanup, anonClient, makeCustomer, makeVehicle, makeVehiclePassport, makeWorkshop, serviceClient, signUpUser, type Client, type TestUser } from './helpers.ts'
import { validateCorrectionReason } from '../src/lib/passportModel.ts'

const NAME_PREFIX = 'Passport Correction Test'
const svc = serviceClient()
const cleanup = new Cleanup()
const users = {} as Record<'owner' | 'manager' | 'adviser' | 'mechanic' | 'other', TestUser>
let workshop: string
let otherWorkshop: string
let vehicleP: string // passport: main cases
let vehicleN: string // no passport
let vehicleR: string // passport: Property 12
let vehicleS: string // passport: Property 13

const SEED = {
  last_service_date: '2025-06-01',
  last_service_mileage: 50000,
  service_interval_days: 180,
  mileage_interval: 5000,
  service_type: 'oil change',
  status: 'completed',
}
const PRIVATE = {
  technician: 'Demo Technician',
  notes: 'Demo note',
  parts_used: ['Demo filter', 'Demo gasket'],
  photos: ['demo-photo-1.jpg'],
  warranty_period_days: 30,
}
const REPLACEMENT = {
  p_service_type: 'brake check',
  p_last_service_date: '2025-07-15',
  p_last_service_mileage: 52000,
  p_service_interval_days: 90,
  p_mileage_interval: 7500,
}

type Row = Record<string, unknown>

async function addMember(user: TestUser, role: string) {
  const { error } = await svc.from('workshop_members').insert({ workshop_id: workshop, user_id: user.id, role })
  if (error) throw new Error(`membership setup failed: ${error.message}`)
}

async function makeRecord(vehicle: string, extra: Row = {}): Promise<string> {
  const { data, error } = await svc
    .from('service_records')
    .insert({ workshop_id: workshop, vehicle_id: vehicle, ...SEED, ...PRIVATE, ...extra })
    .select('id')
    .single()
  if (error) throw new Error(`record insert failed: ${error.message}`)
  const id = (data as { id: string }).id
  cleanup.trackServiceRecord(id)
  return id
}

async function row(id: string): Promise<Row> {
  const { data, error } = await svc.from('service_records').select('*').eq('id', id).single()
  if (error) throw new Error(`read failed: ${error.message}`)
  return data as Row
}

async function recordsOf(vehicle: string): Promise<Row[]> {
  const { data, error } = await svc.from('service_records').select('*').eq('vehicle_id', vehicle)
  if (error) throw new Error(`read failed: ${error.message}`)
  return (data ?? []) as Row[]
}

async function correctionsOf(recordIds: string[]): Promise<Row[]> {
  if (recordIds.length === 0) return []
  const { data, error } = await svc.from('service_record_corrections').select('*').in('record_id', recordIds)
  if (error) throw new Error(`read failed: ${error.message}`)
  return (data ?? []) as Row[]
}

type Outcome = { ok: true; id: string | null } | { ok: false; error: string }

async function correct(client: Client, id: string, reason: string, args: Row = {}): Promise<Outcome> {
  const res = await (client as unknown as { rpc: (n: string, a: Row) => Promise<{ data: unknown; error: { message: string } | null }> }).rpc(
    'correct_service_record',
    { p_record_id: id, p_reason: reason, ...args },
  )
  if (res.error) return { ok: false, error: res.error.message }
  return { ok: true, id: (res.data as string | null) ?? null }
}

const replace = (client: Client, id: string, reason = 'Wrong mileage entered', extra: Row = {}) =>
  correct(client, id, reason, { p_withdraw: false, ...REPLACEMENT, ...extra })
const withdraw = (client: Client, id: string, reason = 'Entered by mistake') => correct(client, id, reason, { p_withdraw: true })

function assertRefused(o: Outcome, token: string, label: string) {
  assert.equal(o.ok, false, `${label}: expected ${token}, but the call succeeded`)
  if (!o.ok) assert.match(o.error, new RegExp(token), `${label}: expected ${token}, got: ${o.error}`)
}

function trackReplacement(o: Outcome) {
  if (o.ok && o.id) cleanup.trackServiceRecord(o.id)
}

before(async () => {
  for (const label of ['owner', 'manager', 'adviser', 'mechanic', 'other'] as const) {
    users[label] = await signUpUser(`corr-${label}`)
    cleanup.trackUser(users[label].id)
  }
  workshop = await makeWorkshop(users.owner, cleanup, `${NAME_PREFIX} Workshop`)
  otherWorkshop = await makeWorkshop(users.other, cleanup, `${NAME_PREFIX} Other Workshop`)
  await addMember(users.manager, 'manager')
  await addMember(users.adviser, 'service_adviser')
  await addMember(users.mechanic, 'mechanic')
  const customer = await makeCustomer(users.owner, cleanup, workshop, { full_name: 'Test Customer Correction', phone_e164: '+2348000000031' })
  const plates = ['DEM031AA', 'DEM032AA', 'DEM033AA', 'DEM034AA']
  const ids: string[] = []
  for (const plate of plates) ids.push(await makeVehicle(users.owner, cleanup, workshop, customer, { make: 'Demo', model: 'Saloon', plate_normalised: plate }))
  ;[vehicleP, vehicleN, vehicleR, vehicleS] = ids
  for (const v of [vehicleP, vehicleR, vehicleS]) await makeVehiclePassport(cleanup, workshop, v)
})

after(async () => {
  const errors: string[] = []
  if (workshop) {
    // FK order: costs, corrections, replacement records, then originals (tracked), then Cleanup does the rest.
    const recs = await svc.from('service_records').select('id, corrects_record_id').eq('workshop_id', workshop)
    const all = (recs.data ?? []) as { id: string; corrects_record_id: string | null }[]
    for (const r of all) {
      const c = await svc.from('service_costs').delete().eq('service_record_id', r.id)
      if (c.error) errors.push(`costs of ${r.id}: ${c.error.message}`)
    }
    const c = await svc.from('service_record_corrections').delete().eq('workshop_id', workshop)
    if (c.error) errors.push(`corrections: ${c.error.message}`)
    // Replacements can form chains (a replacement that is corrected again), so delete leaves first.
    let pending = all.filter((x) => x.corrects_record_id)
    while (pending.length) {
      const referenced = new Set(pending.map((x) => x.corrects_record_id))
      const leaves = pending.filter((x) => !referenced.has(x.id))
      if (leaves.length === 0) {
        errors.push('replacement chain has a cycle')
        break
      }
      for (const r of leaves) {
        const d = await svc.from('service_records').delete().eq('id', r.id)
        if (d.error) errors.push(`replacement ${r.id}: ${d.error.message}`)
      }
      const gone = new Set(leaves.map((x) => x.id))
      pending = pending.filter((x) => !gone.has(x.id))
    }
    for (const r of all.filter((x) => !x.corrects_record_id)) cleanup.trackServiceRecord(r.id)
  }
  await cleanup.run()
  if (errors.length) throw new Error(`cleanup problems:\n${errors.join('\n')}`)
})

describe('who may correct (Requirements 13.2, 13.3)', () => {
  for (const who of ['owner', 'manager'] as const) {
    it(`${who} can replace a locked record`, async () => {
      const id = await makeRecord(vehicleP)
      const o = await replace(users[who].client, id)
      trackReplacement(o)
      assert.equal(o.ok, true, JSON.stringify(o))
      assert.ok(o.ok && o.id, 'the new record id is returned')
    })
    it(`${who} can withdraw a locked record`, async () => {
      const id = await makeRecord(vehicleP)
      const o = await withdraw(users[who].client, id)
      assert.equal(o.ok, true, JSON.stringify(o))
      assert.ok(o.ok && o.id === null, 'withdraw returns no record id')
      const r = await row(id)
      assert.equal(r.status, 'cancelled')
      assert.ok(r.replaced_at)
    })
  }

  for (const who of ['adviser', 'mechanic', 'other'] as const) {
    it(`${who} gets not_allowed and nothing changes`, async () => {
      const id = await makeRecord(vehicleP)
      const before = await row(id)
      assertRefused(await replace(users[who].client, id), 'not_allowed', `${who} replace`)
      assertRefused(await withdraw(users[who].client, id), 'not_allowed', `${who} withdraw`)
      assert.deepEqual(await row(id), before)
      assert.equal((await correctionsOf([id])).length, 0)
    })
  }

  it('an anonymous caller gets not_allowed (or no access at all) and nothing changes', async () => {
    const id = await makeRecord(vehicleP)
    const before = await row(id)
    const o = await replace(anonClient(), id)
    assert.equal(o.ok, false)
    if (!o.ok) assert.match(o.error, /not_allowed|permission denied|not authorized|unauthor/i, o.error)
    assert.deepEqual(await row(id), before)
    assert.equal((await correctionsOf([id])).length, 0)
  })

  it('a record id that does not exist gives the same not_allowed', async () => {
    assertRefused(await withdraw(users.owner.client, '00000000-0000-4000-8000-000000000031'), 'not_allowed', 'missing record')
  })
})

describe('reason validation (Requirements 13.4, 13.5)', () => {
  const bad: [string, string][] = [
    ['empty', ''],
    ['2 characters', 'ab'],
    ['201 characters', 'x'.repeat(201)],
    ['spaces only', '     '],
    ['2 characters padded with spaces', '   ab   '],
    ['201 characters with padding', ` ${'x'.repeat(201)} `],
  ]
  for (const [label, reason] of bad) {
    it(`${label} gets reason_invalid and writes nothing`, async () => {
      const id = await makeRecord(vehicleP)
      const before = await row(id)
      assertRefused(await withdraw(users.owner.client, id, reason), 'reason_invalid', label)
      assert.deepEqual(await row(id), before)
      assert.equal((await correctionsOf([id])).length, 0)
    })
  }
  const good: [string, string, string][] = [
    ['3 characters', 'abc', 'abc'],
    ['200 characters', 'y'.repeat(200), 'y'.repeat(200)],
    ['3 characters with padding', '   abc  ', 'abc'],
    ['200 characters with padding', ` ${'z'.repeat(200)} `, 'z'.repeat(200)],
  ]
  for (const [label, reason, stored] of good) {
    it(`${label} succeeds and the stored reason is trimmed`, async () => {
      const id = await makeRecord(vehicleP)
      const o = await withdraw(users.owner.client, id, reason)
      assert.equal(o.ok, true, JSON.stringify(o))
      const c = await correctionsOf([id])
      assert.equal(c.length, 1)
      assert.equal(c[0].reason, stored)
    })
  }
})

describe('what can be corrected (Requirements 13.2, 13.6)', () => {
  it('a record on a vehicle without a passport is not_correctable', async () => {
    const id = await makeRecord(vehicleN)
    assertRefused(await replace(users.owner.client, id), 'not_correctable', 'no passport')
    assert.equal((await row(id)).status, 'completed')
    assert.equal((await correctionsOf([id])).length, 0)
  })
  for (const status of ['scheduled', 'in_progress', 'cancelled']) {
    it(`a ${status} record is not_correctable`, async () => {
      const id = await makeRecord(vehicleP, { status })
      assertRefused(await withdraw(users.owner.client, id), 'not_correctable', status)
      assert.equal((await row(id)).status, status)
      assert.equal((await correctionsOf([id])).length, 0)
    })
  }
  it('a second correction of the same record is refused, after a replace and after a withdraw', async () => {
    for (const first of ['replace', 'withdraw'] as const) {
      const id = await makeRecord(vehicleP)
      const o = first === 'replace' ? await replace(users.owner.client, id) : await withdraw(users.owner.client, id)
      trackReplacement(o)
      assert.equal(o.ok, true)
      const before = await row(id)
      const count = (await recordsOf(vehicleP)).length
      assertRefused(await replace(users.manager.client, id), 'not_correctable', `second replace after ${first}`)
      assertRefused(await withdraw(users.owner.client, id), 'not_correctable', `second withdraw after ${first}`)
      assert.deepEqual(await row(id), before)
      assert.equal((await recordsOf(vehicleP)).length, count)
      assert.equal((await correctionsOf([id])).length, 1)
    }
  })
  it('a replacement record can itself be corrected once, but only through a new correction', async () => {
    const id = await makeRecord(vehicleP)
    const o1 = await replace(users.owner.client, id)
    trackReplacement(o1)
    assert.ok(o1.ok && o1.id)
    const o2 = await replace(users.owner.client, (o1 as { id: string }).id, 'Corrected again', { p_service_type: 'tyre rotation' })
    trackReplacement(o2)
    assert.equal(o2.ok, true, JSON.stringify(o2))
  })
})

describe('replacement details (Requirement 13.8)', () => {
  const missing: [string, Row][] = [
    ['no service type', { p_service_type: null }],
    ['an empty service type', { p_service_type: '   ' }],
    ['no service date', { p_last_service_date: null }],
  ]
  for (const [label, extra] of missing) {
    it(`replace with ${label} gets details_invalid and writes nothing`, async () => {
      const id = await makeRecord(vehicleP)
      const before = await row(id)
      const count = (await recordsOf(vehicleP)).length
      assertRefused(await replace(users.owner.client, id, 'Wrong details', extra), 'details_invalid', label)
      assert.deepEqual(await row(id), before)
      assert.equal((await recordsOf(vehicleP)).length, count)
      assert.equal((await correctionsOf([id])).length, 0)
    })
  }
  it('withdraw needs no service type or date', async () => {
    const id = await makeRecord(vehicleP)
    assert.equal((await withdraw(users.owner.client, id)).ok, true)
  })
})

describe('the replacement and the original (Requirements 13.7 to 13.11, 13.16)', () => {
  it('the replacement is completed, linked, carries the new values and copies the private fields', async () => {
    const id = await makeRecord(vehicleP)
    const o = await replace(users.manager.client, id)
    trackReplacement(o)
    assert.ok(o.ok && o.id)
    const n = await row((o as { id: string }).id)
    assert.equal(n.status, 'completed')
    assert.equal(n.corrects_record_id, id)
    assert.equal(n.replaced_at, null)
    assert.equal(n.workshop_id, workshop)
    assert.equal(n.vehicle_id, vehicleP)
    assert.equal(n.service_type, REPLACEMENT.p_service_type)
    assert.equal(String(n.last_service_date).slice(0, 10), REPLACEMENT.p_last_service_date)
    assert.equal(n.last_service_mileage, REPLACEMENT.p_last_service_mileage)
    assert.equal(n.service_interval_days, REPLACEMENT.p_service_interval_days)
    assert.equal(n.mileage_interval, REPLACEMENT.p_mileage_interval)
    assert.equal(n.technician, PRIVATE.technician)
    assert.equal(n.notes, PRIVATE.notes)
    assert.deepEqual(n.parts_used, PRIVATE.parts_used)
    assert.deepEqual(n.photos, PRIVATE.photos)
    assert.equal(n.warranty_period_days, PRIVATE.warranty_period_days)
  })

  it('the service type is stored trimmed', async () => {
    const id = await makeRecord(vehicleP)
    const o = await replace(users.owner.client, id, 'Typo in type', { p_service_type: '  tyre check  ' })
    trackReplacement(o)
    assert.ok(o.ok && o.id)
    assert.equal((await row((o as { id: string }).id)).service_type, 'tyre check')
  })

  it('the old record is cancelled and marked, keeps its values, and the row count never drops', async () => {
    const id = await makeRecord(vehicleP)
    const before = await row(id)
    const count = (await recordsOf(vehicleP)).length
    const o = await replace(users.owner.client, id)
    trackReplacement(o)
    assert.equal(o.ok, true)
    const after = await row(id)
    assert.equal(after.status, 'cancelled')
    assert.ok(after.replaced_at)
    for (const k of ['last_service_date', 'last_service_mileage', 'service_interval_days', 'mileage_interval', 'service_type', 'vehicle_id', 'workshop_id']) {
      assert.deepEqual(after[k], before[k], `${k} must be kept`)
    }
    assert.equal((await recordsOf(vehicleP)).length, count + 1)
  })

  it('a withdraw keeps the row and adds no record', async () => {
    const id = await makeRecord(vehicleP)
    const count = (await recordsOf(vehicleP)).length
    assert.equal((await withdraw(users.owner.client, id)).ok, true)
    assert.equal((await recordsOf(vehicleP)).length, count)
    const c = await correctionsOf([id])
    assert.equal(c.length, 1)
    assert.equal(c[0].kind, 'withdrawn')
    assert.equal(c[0].corrected_by, users.owner.id)
  })

  it('a replace writes a correction row of kind replaced with the acting user', async () => {
    const id = await makeRecord(vehicleP)
    const o = await replace(users.manager.client, id, 'Date was wrong')
    trackReplacement(o)
    const c = await correctionsOf([id])
    assert.equal(c.length, 1)
    assert.equal(c[0].kind, 'replaced')
    assert.equal(c[0].corrected_by, users.manager.id)
    assert.equal(c[0].reason, 'Date was wrong')
    assert.equal(c[0].workshop_id, workshop)
  })

  it('no service_costs row is copied to the replacement; the cost stays with the original', async () => {
    const id = await makeRecord(vehicleP)
    const cost = await svc
      .from('service_costs')
      .insert({ workshop_id: workshop, service_record_id: id, labour_cost: 5000, total_cost: 20000 })
      .select('id')
      .single()
    if (cost.error) throw new Error(`cost seed failed: ${cost.error.message}`)
    cleanup.trackServiceCost((cost.data as { id: string }).id)
    const o = await replace(users.owner.client, id)
    trackReplacement(o)
    assert.ok(o.ok && o.id)
    const mine = await svc.from('service_costs').select('id, service_record_id').in('service_record_id', [id, (o as { id: string }).id])
    const rows = (mine.data ?? []) as { id: string; service_record_id: string }[]
    assert.equal(rows.length, 1)
    assert.equal(rows[0].service_record_id, id)
  })
})

describe('rollback (Requirement 13.9)', () => {
  const failing: [string, Row][] = [
    ['service interval of 0', { p_service_interval_days: 0 }],
    ['mileage interval of 0', { p_mileage_interval: 0 }],
    ['negative mileage', { p_last_service_mileage: -1 }],
  ]
  for (const [label, extra] of failing) {
    it(`a replacement with ${label} fails at the insert and rolls everything back`, async () => {
      const id = await makeRecord(vehicleP)
      const before = await row(id)
      const records = await recordsOf(vehicleP)
      const o = await replace(users.owner.client, id, 'Will fail', extra)
      assert.equal(o.ok, false, 'the call must fail')
      if (!o.ok) assert.doesNotMatch(o.error, /not_allowed|not_correctable|reason_invalid|details_invalid/, `failed for the wrong reason: ${o.error}`)
      assert.equal((await correctionsOf([id])).length, 0, 'no correction row')
      const after = await recordsOf(vehicleP)
      assert.equal(after.length, records.length, 'no replacement row')
      assert.equal(after.filter((r) => r.corrects_record_id === id).length, 0)
      assert.deepEqual(await row(id), before, 'status and replaced_at unchanged')
      // The record is still correctable afterwards.
      const retry = await replace(users.owner.client, id, 'Second try')
      trackReplacement(retry)
      assert.equal(retry.ok, true, JSON.stringify(retry))
    })
  }
})

describe('who can read the reasons (Requirement 13.20)', () => {
  it('an owner and a manager read the row; an adviser, a mechanic and another workshop read nothing', async () => {
    const id = await makeRecord(vehicleP)
    const o = await replace(users.owner.client, id, 'Reason to read')
    trackReplacement(o)
    assert.equal(o.ok, true)
    const counts: Record<string, number> = {}
    for (const who of ['owner', 'manager', 'adviser', 'mechanic', 'other'] as const) {
      const { data, error } = await users[who].client.from('service_record_corrections').select('id, reason').eq('record_id', id)
      assert.equal(error, null, `${who}: ${error?.message}`)
      counts[who] = (data ?? []).length
    }
    assert.deepEqual(counts, { owner: 1, manager: 1, adviser: 0, mechanic: 0, other: 0 })
  })
  it('nobody can write a correction row directly', async () => {
    const id = await makeRecord(vehicleP)
    for (const who of ['owner', 'manager'] as const) {
      const res = await users[who].client
        .from('service_record_corrections')
        .insert({ workshop_id: workshop, record_id: id, kind: 'withdrawn', corrected_by: users[who].id, reason: 'Direct write' })
      assert.ok(res.error, `${who} must not be able to insert`)
    }
    assert.equal((await correctionsOf([id])).length, 0)
  })
})

// ---- Property 12 --------------------------------------------------------------------------------
const DAY = 24 * 3600 * 1000
const dateFrom = (n: number) => new Date(Date.UTC(2020, 0, 1) + n * DAY).toISOString().slice(0, 10)
const opArb = fc.record({
  by: fc.constantFrom('owner', 'manager'),
  withdraw: fc.boolean(),
  retry: fc.boolean(),
  origMileage: fc.integer({ min: 0, max: 300000 }),
  origDays: fc.integer({ min: 0, max: 3000 }),
  origInterval: fc.integer({ min: 1, max: 400 }),
  origMileageInterval: fc.integer({ min: 1, max: 20000 }),
  serviceType: fc.constantFrom('oil change', 'brake check', 'tyre rotation', 'air filter'),
  newDays: fc.integer({ min: 0, max: 3000 }),
  newMileage: fc.integer({ min: 0, max: 300000 }),
  newInterval: fc.option(fc.integer({ min: 1, max: 400 }), { nil: null }),
  newMileageInterval: fc.option(fc.integer({ min: 1, max: 20000 }), { nil: null }),
})

describe('Property 12: A correction keeps the original', () => {
  it('Feature: service-passport, Property 12: a correction keeps the original', async () => {
    // **Validates: Requirements 13.7, 13.9, 13.10, 13.11, 13.16**
    await fc.assert(
      fc.asyncProperty(fc.array(opArb, { minLength: 1, maxLength: 4 }), async (ops) => {
        const startRecords = (await recordsOf(vehicleR)).length
        const created: { id: string; seed: Row; op: (typeof ops)[number] }[] = []
        for (const op of ops) {
          const seed = {
            last_service_date: dateFrom(op.origDays),
            last_service_mileage: op.origMileage,
            service_interval_days: op.origInterval,
            mileage_interval: op.origMileageInterval,
            service_type: op.serviceType,
          }
          created.push({ id: await makeRecord(vehicleR, seed), seed, op })
        }
        assert.equal((await recordsOf(vehicleR)).length, startRecords + ops.length)
        let expectedRecords = startRecords + ops.length
        let expectedCorrections = 0
        for (const { id, seed, op } of created) {
          const client = users[op.by as 'owner' | 'manager'].client
          const o = op.withdraw
            ? await withdraw(client, id, 'Generated correction')
            : await replace(client, id, 'Generated correction', {
                p_service_type: 'replacement ' + op.serviceType,
                p_last_service_date: dateFrom(op.newDays),
                p_last_service_mileage: op.newMileage,
                p_service_interval_days: op.newInterval,
                p_mileage_interval: op.newMileageInterval,
              })
          trackReplacement(o)
          assert.equal(o.ok, true, JSON.stringify(o))
          expectedCorrections += 1
          if (!op.withdraw) expectedRecords += 1
          if (op.retry) {
            assertRefused(await withdraw(client, id), 'not_correctable', 'retry')
          }
          const r = await row(id)
          assert.equal(r.status, 'cancelled')
          assert.ok(r.replaced_at)
          assert.equal(String(r.last_service_date).slice(0, 10), seed.last_service_date)
          assert.equal(r.last_service_mileage, seed.last_service_mileage)
          assert.equal(r.service_interval_days, seed.service_interval_days)
          assert.equal(r.mileage_interval, seed.mileage_interval)
          assert.equal(r.service_type, seed.service_type)
          const links = (await recordsOf(vehicleR)).filter((x) => x.corrects_record_id === id)
          assert.equal(links.length, op.withdraw ? 0 : 1)
        }
        const now = await recordsOf(vehicleR)
        assert.ok(now.length >= startRecords + ops.length, 'the row count never drops')
        assert.equal(now.length, expectedRecords)
        assert.equal((await correctionsOf(created.map((c) => c.id))).length, expectedCorrections)
      }),
      { numRuns: 100 },
    )
  })
})

// ---- Property 13 (database side) ----------------------------------------------------------------
async function dbAccepts(reason: string): Promise<boolean> {
  const id = await makeRecord(vehicleS)
  const o = await withdraw(users.owner.client, id, reason)
  if (o.ok) return true
  assert.match(o.error, /reason_invalid/, `unexpected failure for ${JSON.stringify(reason)}: ${o.error}`)
  return false
}

// The shared subset: ASCII letters, digits, punctuation and plain spaces. Here JavaScript trim and
// Postgres btrim agree, and JavaScript string length equals Postgres character count.
const coreChar = fc.constantFrom(...'abcXYZ019-.,;:!?()/'.split(''))
const reasonArb = fc.tuple(
  fc.integer({ min: 0, max: 4 }),
  fc.oneof(fc.integer({ min: 0, max: 6 }), fc.integer({ min: 195, max: 206 })),
  fc.integer({ min: 0, max: 4 }),
  fc.array(fc.constantFrom(' ', 'a'), { minLength: 0, maxLength: 3 }),
).chain(([lead, len, trail, mid]) =>
  fc.array(coreChar, { minLength: len, maxLength: len }).map((chars) => {
    const body = chars.join('')
    // An inner space is allowed anywhere inside the body (it is never at an end).
    const inner = body.length > 2 && mid.includes(' ') ? body.slice(0, 1) + ' ' + body.slice(2) : body
    return ' '.repeat(lead) + inner + ' '.repeat(trail)
  }),
)

describe('Property 13 (database side): Reason validation', () => {
  it('Feature: service-passport, Property 13: the database accepts a reason iff its trimmed length is 3 to 200, and agrees with validateCorrectionReason', async () => {
    // **Validates: Requirements 13.4, 13.5**
    await fc.assert(
      fc.asyncProperty(reasonArb, async (reason) => {
        const trimmed = reason.replace(/^ +| +$/g, '')
        const expected = trimmed.length >= 3 && trimmed.length <= 200
        assert.equal(await dbAccepts(reason), expected, `database vs rule for ${JSON.stringify(reason)}`)
        assert.equal(validateCorrectionReason(reason).ok, expected, `front end vs rule for ${JSON.stringify(reason)}`)
      }),
      { numRuns: 100 },
    )
  })

  // DOCUMENTS A DISAGREEMENT (decision for the user). JavaScript trim() removes tabs, newlines, no-break
  // and other Unicode spaces; Postgres btrim(text) removes plain spaces only. JavaScript .length counts
  // UTF-16 units; Postgres char_length counts characters. This test records the actual outcomes.
  it('documents where the database and validateCorrectionReason disagree (outside the shared subset)', async () => {
    const cases: [string, string][] = [
      ['two tabs around "ab"', '\t\tab\t\t'],
      ['only tabs', '\t\t\t'],
      ['newlines around "ab"', '\n\nab\n\n'],
      ['carriage returns around "ab"', '\r\rab\r\r'],
      ['no-break spaces around "ab"', '\u00a0\u00a0ab\u00a0\u00a0'],
      ['em spaces around "ab"', '\u2003\u2003ab\u2003\u2003'],
      ['ideographic spaces around "ab"', '\u3000\u3000ab\u3000\u3000'],
      ['101 emoji (101 characters, 202 UTF-16 units)', '😀'.repeat(101)],
    ]
    const found: string[] = []
    for (const [label, reason] of cases) {
      const db = await dbAccepts(reason)
      const js = validateCorrectionReason(reason).ok
      found.push(`${label}: database ${db ? 'accepts' : 'rejects'}, front end ${js ? 'accepts' : 'rejects'}${db === js ? ' (agree)' : ' (DISAGREE)'}`)
    }
    console.log(`Property 13 trim comparison:\n  ${found.join('\n  ')}`)
    // Expected today: the database accepts every one of these; the front end rejects all of them.
    for (const line of found) assert.match(line, /DISAGREE/, line)
  })
})


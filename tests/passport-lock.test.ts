// Task 3.1 (Service Passport): integration tests for the lock in migration M2.
// Requirements: 12.1, 12.2, 12.5, 12.6, 12.8, 12.9, 12.10, 13.7
// Local stack only. All data is invented and removed at the end.
import { execFileSync } from 'node:child_process'
import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import fc from 'fast-check'
import { Cleanup, localQuery, makeCustomer, makeVehicle, makeVehiclePassport, makeWorkshop, serviceClient, signUpUser, anonClient, type TestUser } from './helpers.ts'

const NAME_PREFIX = 'Passport Lock Test'
const STAFF = ['owner', 'manager', 'service_adviser'] as const
type Staff = (typeof STAFF)[number]
type Caller = Staff | 'service_role'
const CALLERS: Caller[] = [...STAFF, 'service_role']

const svc = serviceClient()
const cleanup = new Cleanup()
const users = {} as Record<Staff | 'mechanic', TestUser>
let workshop: string
let customer: string
let vehicleP: string // has a passport
let vehicleN: string // never gets a passport
let vehicleQ: string // a second vehicle in the same workshop
let ownerCanWrite = false
let ownerSkipReason = ''
let seq = 0

const SEED = {
  last_service_date: '2025-06-01',
  last_service_mileage: 50000,
  service_interval_days: 180,
  mileage_interval: 5000,
  service_type: 'oil change',
  status: 'completed',
}

const LOCKED_CHANGES: Record<string, unknown> = {
  last_service_date: '2025-07-01',
  last_service_mileage: 51000,
  service_interval_days: 90,
  mileage_interval: 7500,
  service_type: 'brake check',
  status: 'cancelled',
}
const PRIVATE_CHANGES: Record<string, unknown> = {
  technician: 'Demo Technician',
  notes: 'Demo note',
  parts_used: ['Demo filter'],
  warranty_period_days: 30,
}

async function addMember(user: TestUser, role: string) {
  const { error } = await svc.from('workshop_members').insert({ workshop_id: workshop, user_id: user.id, role })
  if (error) throw new Error(`membership setup failed: ${error.message}`)
}

/** A record created by service_role (fast), tracked for cleanup. */
async function makeRecord(vehicle: string, extra: Record<string, unknown> = {}): Promise<string> {
  const { data, error } = await svc
    .from('service_records')
    .insert({ workshop_id: workshop, vehicle_id: vehicle, ...SEED, ...extra })
    .select('id')
    .single()
  if (error) throw new Error(`record insert failed: ${error.message}`)
  const id = (data as { id: string }).id
  cleanup.trackServiceRecord(id)
  return id
}

async function row(id: string): Promise<Record<string, unknown>> {
  const { data, error } = await svc.from('service_records').select('*').eq('id', id).single()
  if (error) throw new Error(`read failed: ${error.message}`)
  return data as Record<string, unknown>
}

type Outcome = { ok: boolean; error?: string }

async function update(caller: Caller, id: string, patch: Record<string, unknown>): Promise<Outcome> {
  const client = caller === 'service_role' ? svc : users[caller].client
  const res = await client.from('service_records').update(patch).eq('id', id).select('id')
  if (res.error) return { ok: false, error: `${res.error.code ?? ''} ${res.error.message}` }
  // RLS hides rows silently: zero rows means nothing was updated.
  if (((res.data ?? []) as unknown[]).length !== 1) return { ok: false, error: 'no row updated' }
  return { ok: true }
}

function isLocked(o: Outcome) {
  return !o.ok && /record_locked/.test(o.error ?? '')
}

function sqlLiteral(v: unknown): string {
  if (typeof v === 'number') return String(v)
  if (Array.isArray(v)) return `'${JSON.stringify(v).replace(/'/g, "''")}'::jsonb`
  return `'${String(v).replace(/'/g, "''")}'`
}

/** One UPDATE through the local db query connection (amplify_admin, which owns the table and the trigger function). */
function ownerUpdate(id: string, patch: Record<string, unknown>, prefix = ''): Outcome {
  const set = Object.entries(patch).map(([k, v]) => `${k} = ${sqlLiteral(v)}`).join(', ')
  // A settings prefix is folded into one statement (a CTE joined into the UPDATE) so the CLI sees a single result set.
  const sql = prefix
    ? `with s as (select ${prefix}) update public.service_records r set ${set} from s where r.id = '${id}' returning r.id`
    : `update public.service_records set ${set} where id = '${id}' returning id`
  const env = { ...process.env }
  delete env.AWS_PROFILE
  try {
    const out = execFileSync('aws', ['amplifygen3', 'local', 'db', 'query', sql, '--output', 'json'], {
      env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    })
    const parsed = JSON.parse(out) as unknown[]
    return parsed.length === 1 ? { ok: true } : { ok: false, error: 'no row updated' }
  } catch (e) {
    const err = e as { stderr?: string; stdout?: string; message?: string }
    return { ok: false, error: `${err.stderr ?? ''} ${err.stdout ?? ''} ${err.message ?? ''}` }
  }
}

async function expectRefused(caller: Caller, id: string, patch: Record<string, unknown>, label: string) {
  const before = await row(id)
  const o = await update(caller, id, patch)
  assert.ok(isLocked(o), `${label}: expected record_locked, got ${JSON.stringify(o)}`)
  assert.deepEqual(await row(id), before, `${label}: row must be unchanged`)
}

before(async () => {
  for (const label of [...STAFF, 'mechanic'] as const) {
    users[label] = await signUpUser(`lock-${label}`)
    cleanup.trackUser(users[label].id)
  }
  workshop = await makeWorkshop(users.owner, cleanup, `${NAME_PREFIX} Workshop`)
  await addMember(users.manager, 'manager')
  await addMember(users.service_adviser, 'service_adviser')
  await addMember(users.mechanic, 'mechanic')
  customer = await makeCustomer(users.owner, cleanup, workshop, { full_name: 'Test Customer Lock', phone_e164: '+2348000000021' })
  vehicleP = await makeVehicle(users.owner, cleanup, workshop, customer, { make: 'Demo', model: 'Saloon', plate_normalised: 'DEM021AA' })
  vehicleN = await makeVehicle(users.owner, cleanup, workshop, customer, { make: 'Demo', model: 'Saloon', plate_normalised: 'DEM022AA' })
  vehicleQ = await makeVehicle(users.owner, cleanup, workshop, customer, { make: 'Demo', model: 'Saloon', plate_normalised: 'DEM023AA' })
  await makeVehiclePassport(cleanup, workshop, vehicleP)

  // Can the local db query connection write? Probe with a private-field update on an unlocked record.
  const probe = await makeRecord(vehicleN)
  const who = localQuery<{ u: string; su: string; fo: string; to: string }>(
    `select current_user as u, (select rolsuper::text from pg_roles where rolname = current_user) as su,
            (select pg_get_userbyid(proowner) from pg_proc where proname = 'lock_passport_records') as fo,
            (select pg_get_userbyid(relowner) from pg_class where oid = 'public.service_records'::regclass) as "to"`,
  )[0]
  if (who.u !== who.fo || who.u !== who.to) {
    ownerSkipReason = `db query connects as ${who.u}, but the lock function is owned by ${who.fo} and the table by ${who.to}`
  } else {
    const o = ownerUpdate(probe, { notes: 'probe' })
    ownerCanWrite = o.ok
    if (!o.ok) ownerSkipReason = `a write through local db query failed: ${o.error?.slice(0, 200)}`
  }
})

after(async () => {
  const errors: string[] = []
  const ws = workshop ? [workshop] : []
  if (ws.length) {
    // FK order: corrections, then replacement records, then the rest (originals), then Cleanup does the remainder.
    const c = await svc.from('service_record_corrections').delete().in('workshop_id', ws)
    if (c.error) errors.push(`corrections: ${c.error.message}`)
    const recs = await svc.from('service_records').select('id, corrects_record_id').in('workshop_id', ws)
    const all = (recs.data ?? []) as { id: string; corrects_record_id: string | null }[]
    for (const r of all.filter((x) => x.corrects_record_id)) {
      const d = await svc.from('service_records').delete().eq('id', r.id)
      if (d.error) errors.push(`replacement ${r.id}: ${d.error.message}`)
    }
    for (const r of all.filter((x) => !x.corrects_record_id)) cleanup.trackServiceRecord(r.id)
  }
  await cleanup.run()
  if (errors.length) throw new Error(`cleanup problems:\n${errors.join('\n')}`)
})

describe('lock: locked fields of a completed record with a passport (Requirements 12.1, 12.2)', () => {
  for (const caller of CALLERS) {
    for (const [field, value] of Object.entries(LOCKED_CHANGES)) {
      it(`${caller}: changing ${field} fails with record_locked and leaves the row unchanged`, async () => {
        const id = await makeRecord(vehicleP)
        await expectRefused(caller, id, { [field]: value }, `${caller} ${field}`)
      })
    }
    for (const [field, value] of Object.entries(PRIVATE_CHANGES)) {
      if (caller === 'service_role') continue
      it(`${caller}: changing ${field} succeeds`, async () => {
        const id = await makeRecord(vehicleP)
        const o = await update(caller, id, { [field]: value })
        assert.equal(o.ok, true, `${caller} ${field}: ${o.error}`)
        assert.deepEqual((await row(id))[field], value)
      })
    }
  }
  it('service_role: changing technician, notes, parts and warranty succeeds', async () => {
    const id = await makeRecord(vehicleP)
    const o = await update('service_role', id, PRIVATE_CHANGES)
    assert.equal(o.ok, true, o.error)
  })
  it('a locked change mixed with a private change is refused as a whole', async () => {
    const id = await makeRecord(vehicleP)
    await expectRefused('owner', id, { service_type: 'brake check', notes: 'Demo note' }, 'mixed')
  })
  it('the function owner (db query connection): locked changes fail, private changes succeed', (t) => {
    if (!ownerCanWrite) {
      t.skip(`function-owner caller skipped: ${ownerSkipReason}`)
      return
    }
    return (async () => {
      for (const [field, value] of Object.entries(LOCKED_CHANGES)) {
        const id = await makeRecord(vehicleP)
        const before = await row(id)
        const o = ownerUpdate(id, { [field]: value })
        assert.ok(isLocked(o), `function owner ${field}: expected record_locked, got ${JSON.stringify(o).slice(0, 300)}`)
        assert.deepEqual(await row(id), before)
      }
      const id = await makeRecord(vehicleP)
      const o = ownerUpdate(id, PRIVATE_CHANGES)
      assert.equal(o.ok, true, o.error)
    })()
  })
})

describe('lock: cases where nothing is locked (Requirement 12.8)', () => {
  for (const caller of CALLERS) {
    it(`${caller}: all locked fields change when the vehicle has no passport`, async () => {
      const id = await makeRecord(vehicleN)
      for (const [field, value] of Object.entries(LOCKED_CHANGES)) {
        if (field === 'status') continue // status goes last so the record stays editable in between
        const o = await update(caller, id, { [field]: value })
        assert.equal(o.ok, true, `${caller} ${field}: ${o.error}`)
      }
      const o = await update(caller, id, { status: 'cancelled' })
      assert.equal(o.ok, true, `${caller} status: ${o.error}`)
    })
    it(`${caller}: locked fields change when the record is not completed (scheduled, in a vehicle with a passport)`, async () => {
      const id = await makeRecord(vehicleP, { status: 'scheduled' })
      for (const [field, value] of Object.entries(LOCKED_CHANGES)) {
        if (field === 'status') continue
        const o = await update(caller, id, { [field]: value })
        assert.equal(o.ok, true, `${caller} ${field}: ${o.error}`)
      }
    })
  }
  it('a not-completed record can be moved to completed, and then it is locked', async () => {
    const id = await makeRecord(vehicleP, { status: 'in_progress' })
    assert.equal((await update('owner', id, { status: 'completed' })).ok, true)
    await expectRefused('owner', id, { service_type: 'brake check' }, 'after completing')
  })
})

describe('lock: passport state (Requirements 12.5, 12.6)', () => {
  it('setting the passport active = false does not unlock', async () => {
    const v = await makeVehicle(users.owner, cleanup, workshop, customer, { make: 'Demo', model: 'Saloon', plate_normalised: 'DEM024AA' })
    await makeVehiclePassport(cleanup, workshop, v)
    const id = await makeRecord(v)
    const off = await svc.from('vehicle_passports').update({ active: false }).eq('vehicle_id', v)
    assert.equal(off.error, null, off.error?.message)
    for (const caller of CALLERS) await expectRefused(caller, id, { service_type: 'brake check' }, `inactive passport, ${caller}`)
  })
  it('creating a passport locks existing records and changes no content', async () => {
    const v = await makeVehicle(users.owner, cleanup, workshop, customer, { make: 'Demo', model: 'Saloon', plate_normalised: 'DEM025AA' })
    const a = await makeRecord(v)
    const b = await makeRecord(v, { service_type: 'tyre rotation' })
    assert.equal((await update('owner', a, { last_service_mileage: 50500 })).ok, true, 'editable before the passport')
    const beforeRows = [await row(a), await row(b)]
    await makeVehiclePassport(cleanup, workshop, v)
    assert.deepEqual([await row(a), await row(b)], beforeRows, 'no content change from creating the passport')
    await expectRefused('manager', a, { last_service_mileage: 51000 }, 'record a after passport')
    await expectRefused('service_adviser', b, { service_type: 'brake check' }, 'record b after passport')
  })
  it('adding a new completed record for a vehicle with a passport still works', async () => {
    const viaService = await makeRecord(vehicleP)
    assert.ok(viaService)
    const res = await users.service_adviser.client.rpc('record_service', {
      p_workshop_id: workshop, p_vehicle_id: vehicleP, p_service_type: 'brake check', p_last_service_mileage: 52_000,
    })
    assert.equal(res.error, null, res.error?.message)
    cleanup.trackServiceRecord(res.data as unknown as string)
    const r = await row(res.data as unknown as string)
    assert.equal(r.status, 'completed')
    const direct = await users.manager.client.from('service_records')
      .insert({ workshop_id: workshop, vehicle_id: vehicleP, service_type: 'inspection' }).select('id').single()
    assert.equal(direct.error, null, direct.error?.message)
    cleanup.trackServiceRecord((direct.data as { id: string }).id)
  })
})

describe('lock: frozen records and vehicle moves (Requirements 12.10, 13.7)', () => {
  async function frozenRecord(): Promise<string> {
    const id = await makeRecord(vehicleP)
    const res = await users.owner.client.rpc('correct_service_record', {
      p_record_id: id, p_reason: 'Entered by mistake', p_withdraw: true,
    })
    assert.equal(res.error, null, `correction failed: ${res.error?.message}`)
    const r = await row(id)
    assert.ok(r.replaced_at, 'record is frozen')
    return id
  }
  const EVERY_COLUMN: Record<string, unknown> = { ...LOCKED_CHANGES, ...PRIVATE_CHANGES, photos: [] }
  for (const caller of CALLERS) {
    it(`${caller}: every update of any column of a frozen record fails with record_locked`, async () => {
      const id = await frozenRecord()
      for (const [field, value] of Object.entries(EVERY_COLUMN)) {
        await expectRefused(caller, id, { [field]: value }, `${caller} frozen ${field}`)
      }
      // A no-op update (same value) is an update too.
      await expectRefused(caller, id, { notes: (await row(id)).notes }, `${caller} frozen no-op`)
    })
  }
  it('service_role: replaced_at and replaced_at-clearing updates on a frozen record are refused', async () => {
    const id = await frozenRecord()
    await expectRefused('service_role', id, { replaced_at: null, status: 'completed' }, 'unfreeze')
    await expectRefused('service_role', id, { replaced_at: new Date().toISOString() }, 'refreeze')
  })
  it('the function owner (db query connection): any update of a frozen record fails', (t) => {
    if (!ownerCanWrite) {
      t.skip(`function-owner caller skipped: ${ownerSkipReason}`)
      return
    }
    return (async () => {
      const id = await frozenRecord()
      const before = await row(id)
      for (const [field, value] of Object.entries({ notes: 'Demo note', service_type: 'brake check' })) {
        const o = ownerUpdate(id, { [field]: value })
        assert.ok(isLocked(o), `function owner frozen ${field}: ${JSON.stringify(o).slice(0, 300)}`)
      }
      assert.deepEqual(await row(id), before)
    })()
  })
  it('service_role cannot move a locked record to another vehicle of the same workshop (approved addition)', async () => {
    const id = await makeRecord(vehicleP)
    await expectRefused('service_role', id, { vehicle_id: vehicleQ }, 'move locked record')
  })
  it('a record without a passport can still be moved (nothing is locked)', async () => {
    const id = await makeRecord(vehicleN)
    const o = await update('service_role', id, { vehicle_id: vehicleQ })
    assert.equal(o.ok, true, o.error)
  })
  it('no Data API role can update vehicle_id (column grant)', async () => {
    const id = await makeRecord(vehicleN)
    for (const role of STAFF) {
      const o = await update(role, id, { vehicle_id: vehicleQ })
      assert.equal(o.ok, false)
      assert.match(o.error ?? '', /42501/)
    }
  })
})

describe('lock: app.* session settings change nothing (Requirement 12.2)', () => {
  it('app.confirming_reply = on and another app.* setting do not unlock (function owner connection)', (t) => {
    if (!ownerCanWrite) {
      t.skip(`session-setting check through db query skipped: ${ownerSkipReason}`)
      return
    }
    return (async () => {
      const id = await makeRecord(vehicleP)
      const before = await row(id)
      const prefix = `set_config('app.confirming_reply','on',false) as a, set_config('app.demo_reset','on',false) as b, set_config('app.anything','on',false) as c`
      const o = ownerUpdate(id, { service_type: 'brake check' }, prefix)
      assert.ok(isLocked(o), `expected record_locked with app.* settings on, got ${JSON.stringify(o).slice(0, 300)}`)
      assert.deepEqual(await row(id), before)
      const frozenPrefix = prefix
      const o2 = ownerUpdate(id, { notes: 'Demo note' }, frozenPrefix)
      assert.equal(o2.ok, true, `private change still allowed: ${o2.error?.slice(0, 200)}`)
    })()
  })
  it('the lock trigger function reads no setting, role or session value (definition scan)', () => {
    const rows = localQuery<{ d: string }>(`select pg_get_functiondef('private.lock_passport_records'::regproc) as d`)
    const def = rows[0].d
    assert.doesNotMatch(def, /current_setting|set_config|current_user|session_user|auth\.|my_role|app\./)
  })
})

describe('lock: no DELETE for any Data API role (Requirement 12.9)', () => {
  for (const role of [...STAFF, 'mechanic', 'anon'] as const) {
    it(`${role}: delete does not remove the row`, async () => {
      const id = await makeRecord(vehicleN)
      const client = role === 'anon' ? anonClient() : users[role].client
      const res = await client.from('service_records').delete().eq('id', id).select('id')
      if (res.error) assert.match(`${res.error.code} ${res.error.message}`, /42501|permission/i)
      assert.equal(((res.error ? [] : res.data) ?? []).length, 0)
      assert.ok(await row(id), 'row still exists')
    })
  }
})

describe('Property 11', () => {
  let lockedPool: string[] = []
  let frozenPool: string[] = []
  before(async () => {
    for (let i = 0; i < 3; i++) {
      const id = await makeRecord(vehicleP)
      const res = await users.owner.client.rpc('correct_service_record', { p_record_id: id, p_reason: `Entered twice ${i}`, p_withdraw: true })
      assert.equal(res.error, null, res.error?.message)
      frozenPool.push(id)
    }
    lockedPool = []
  })

  const lockedChange = fc.oneof(
    fc.integer({ min: 1, max: 400 }).map((n) => ({ last_service_date: new Date(Date.UTC(2025, 5, 1 + n)).toISOString().slice(0, 10) })),
    fc.integer({ min: 50001, max: 200000 }).map((n) => ({ last_service_mileage: n })),
    fc.integer({ min: 181, max: 1000 }).map((n) => ({ service_interval_days: n })),
    fc.integer({ min: 5001, max: 20000 }).map((n) => ({ mileage_interval: n })),
    fc.constantFrom('brake check', 'tyre rotation', 'inspection').map((s) => ({ service_type: s })),
    fc.constantFrom('scheduled', 'in_progress', 'cancelled').map((s) => ({ status: s })),
  )
  const privateChange = fc.oneof(
    fc.stringMatching(/^[A-Za-z0-9 ]{1,20}$/).map((s) => ({ technician: s })),
    fc.stringMatching(/^[A-Za-z0-9 ]{1,40}$/).map((s) => ({ notes: s })),
    fc.stringMatching(/^[A-Za-z0-9 ]{1,20}$/).map((s) => ({ parts_used: [s] })),
    fc.integer({ min: 0, max: 365 }).map((n) => ({ warranty_period_days: n })),
  )
  const anyColumnChange = fc.oneof(lockedChange, privateChange)

  it('Feature: service-passport, Property 11: locked and frozen records cannot be changed in place', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom<Caller>(...CALLERS),
        fc.oneof(
          fc.record({ kind: fc.constant('locked' as const), change: lockedChange }),
          fc.record({ kind: fc.constant('private' as const), change: privateChange }),
          fc.record({ kind: fc.constant('frozen' as const), change: anyColumnChange, pick: fc.nat(2) }),
        ),
        async (caller, scenario) => {
          if (scenario.kind === 'frozen') {
            const id = frozenPool[scenario.pick % frozenPool.length]
            const before = await row(id)
            const o = await update(caller, id, scenario.change)
            assert.ok(isLocked(o), `frozen ${caller} ${JSON.stringify(scenario.change)}: ${JSON.stringify(o)}`)
            assert.deepEqual(await row(id), before)
            return
          }
          const id = await makeRecord(vehicleP)
          const before = await row(id)
          const o = await update(caller, id, scenario.change)
          if (scenario.kind === 'locked') {
            assert.ok(isLocked(o), `locked ${caller} ${JSON.stringify(scenario.change)}: ${JSON.stringify(o)}`)
            assert.deepEqual(await row(id), before)
          } else {
            assert.equal(o.ok, true, `private ${caller} ${JSON.stringify(scenario.change)}: ${o.error}`)
            const after = await row(id)
            for (const [k, v] of Object.entries(scenario.change)) assert.deepEqual(after[k], v)
            for (const k of ['last_service_date', 'last_service_mileage', 'service_interval_days', 'mileage_interval', 'service_type', 'status', 'vehicle_id']) {
              assert.deepEqual(after[k], before[k], `${k} must not change`)
            }
          }
        },
      ),
      { numRuns: 120 },
    )
  })
})

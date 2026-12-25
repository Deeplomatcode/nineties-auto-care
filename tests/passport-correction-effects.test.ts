// Task 3.3 (Service Passport): side effects and audit of a correction (migration M2 + audit fix).
// Requirements: 12.11, 13.5, 13.6, 13.12, 13.13, 13.14. Local stack only. All data is invented and removed at the end.
// Audit rows have no delete path for any role (and the helpers do not remove them), so they stay.
import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { Cleanup, makeCustomer, makeReminder, makeVehicle, makeVehiclePassport, makeWorkshop, serviceClient, signUpUser, type Client, type TestUser } from './helpers.ts'
import { selectDueCycle } from '../src/lib/dueCycle.ts'
import { createReminders } from '../functions/daily-reminder-job/steps.mjs'

const NAME_PREFIX = 'Passport Effects Test'
const svc = serviceClient()
const cleanup = new Cleanup()
const users = {} as Record<'owner' | 'manager', TestUser>
let workshop: string
const V = {} as Record<'reminders' | 'mileage' | 'cycle' | 'audit' | 'linkA' | 'linkB' | 'hand' | 'job', string>

const SEED = {
  last_service_date: '2025-06-01',
  last_service_mileage: 50731,
  service_interval_days: 180,
  mileage_interval: 5000,
  service_type: 'oil change',
  status: 'completed',
}
const REPLACEMENT = {
  p_service_type: 'brake check',
  p_last_service_date: '2025-07-15',
  p_last_service_mileage: 52419,
  p_service_interval_days: 90,
  p_mileage_interval: 7500,
}

type Row = Record<string, unknown>

async function makeRecord(vehicle: string, extra: Row = {}): Promise<string> {
  const { data, error } = await svc
    .from('service_records')
    .insert({ workshop_id: workshop, vehicle_id: vehicle, ...SEED, technician: 'Demo Technician', ...extra })
    .select('id')
    .single()
  if (error) throw new Error(`record insert failed: ${error.message}`)
  const id = (data as { id: string }).id
  cleanup.trackServiceRecord(id)
  return id
}

async function row(table: string, id: string): Promise<Row> {
  const { data, error } = await svc.from(table).select('*').eq('id', id).single()
  if (error) throw new Error(`read failed: ${error.message}`)
  return data as Row
}

async function recordsOf(vehicle: string): Promise<Row[]> {
  const { data, error } = await svc.from('service_records').select('*').eq('vehicle_id', vehicle)
  if (error) throw new Error(`read failed: ${error.message}`)
  return (data ?? []) as Row[]
}

async function odometerCount(vehicle: string): Promise<number> {
  const { data, error } = await svc.from('odometer_readings').select('id').eq('vehicle_id', vehicle)
  if (error) throw new Error(`read failed: ${error.message}`)
  return (data ?? []).length
}

async function audit(ids: string[]): Promise<Row[]> {
  const { data, error } = await users.owner.client
    .from('audit_log')
    .select('*')
    .eq('workshop_id', workshop)
    .eq('entity', 'service_records')
    .in('entity_id', ids)
  if (error) throw new Error(`audit read failed: ${error.message}`)
  return (data ?? []) as Row[]
}

/** Audit rows that exist now and did not exist in `before`. */
const added = (beforeRows: Row[], afterRows: Row[]) => {
  const seen = new Set(beforeRows.map((r) => r.id))
  return afterRows.filter((r) => !seen.has(r.id))
}

type Outcome = { ok: true; id: string | null } | { ok: false; error: string }

async function correct(client: Client, id: string, reason: string, args: Row = {}): Promise<Outcome> {
  const res = await (client as unknown as { rpc: (n: string, a: Row) => Promise<{ data: unknown; error: { message: string } | null }> }).rpc(
    'correct_service_record',
    { p_record_id: id, p_reason: reason, ...args },
  )
  if (res.error) return { ok: false, error: res.error.message }
  const newId = (res.data as string | null) ?? null
  if (newId) cleanup.trackServiceRecord(newId)
  return { ok: true, id: newId }
}
const replace = (id: string, reason = 'Wrong details entered', extra: Row = {}) =>
  correct(users.owner.client, id, reason, { p_withdraw: false, ...REPLACEMENT, ...extra })
const withdraw = (id: string, reason = 'Entered by mistake') => correct(users.owner.client, id, reason, { p_withdraw: true })

async function newId(o: Outcome): Promise<string> {
  assert.ok(o.ok, JSON.stringify(o))
  assert.ok(o.ok && o.id, 'a replacement id is returned')
  return (o as { id: string }).id
}

function assertFails(error: { message: string } | null, token: string, label: string) {
  assert.ok(error, `${label}: expected ${token}, but the call succeeded`)
  assert.match(error.message, new RegExp(token), `${label}: expected ${token}, got: ${error.message}`)
}

before(async () => {
  for (const label of ['owner', 'manager'] as const) {
    users[label] = await signUpUser(`effects-${label}`)
    cleanup.trackUser(users[label].id)
  }
  workshop = await makeWorkshop(users.owner, cleanup, `${NAME_PREFIX} Workshop`)
  const m = await svc.from('workshop_members').insert({ workshop_id: workshop, user_id: users.manager.id, role: 'manager' })
  if (m.error) throw new Error(`membership setup failed: ${m.error.message}`)
  const customer = await makeCustomer(users.owner, cleanup, workshop, { full_name: 'Test Customer Effects', phone_e164: '+2348000000041' })
  const jobCustomer = await makeCustomer(users.owner, cleanup, workshop, { full_name: 'Test Customer Effects Job', phone_e164: '+2348000000042' })
  const consent = await svc.from('consents').insert({
    workshop_id: workshop, customer_id: jobCustomer, channel: 'whatsapp', purpose: 'service_reminders', status: 'given', captured_by: 'system', source: 'effects-test',
  })
  if (consent.error) throw new Error(`consent setup failed: ${consent.error.message}`)
  const names = ['reminders', 'mileage', 'cycle', 'audit', 'linkA', 'linkB', 'hand', 'job'] as const
  for (const [i, name] of names.entries()) {
    const plate = `DEM04${i + 1}AA`
    V[name] = await makeVehicle(users.owner, cleanup, workshop, name === 'job' ? jobCustomer : customer, { make: 'Demo', model: 'Saloon', plate_normalised: plate })
    await makeVehiclePassport(cleanup, workshop, V[name])
  }
  const set = await svc.from('vehicles').update({ current_mileage: 60000, mileage_updated_at: '2025-01-01T00:00:00Z' }).eq('id', V.mileage)
  if (set.error) throw new Error(`vehicle setup failed: ${set.error.message}`)
})

after(async () => {
  const errors: string[] = []
  if (workshop) {
    // FK order: reminders, odometer readings (Cleanup does these per vehicle), costs, corrections,
    // replacement records leaf-first, originals, then Cleanup does the rest.
    const rem = await svc.from('reminders').delete().eq('workshop_id', workshop)
    if (rem.error) errors.push(`reminders: ${rem.error.message}`)
    const odo = await svc.from('odometer_readings').delete().eq('workshop_id', workshop)
    if (odo.error) errors.push(`odometer readings: ${odo.error.message}`)
    const recs = await svc.from('service_records').select('id, corrects_record_id').eq('workshop_id', workshop)
    const all = (recs.data ?? []) as { id: string; corrects_record_id: string | null }[]
    for (const r of all) {
      const c = await svc.from('service_costs').delete().eq('service_record_id', r.id)
      if (c.error) errors.push(`costs of ${r.id}: ${c.error.message}`)
    }
    const c = await svc.from('service_record_corrections').delete().eq('workshop_id', workshop)
    if (c.error) errors.push(`corrections: ${c.error.message}`)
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
  try {
    await cleanup.run()
  } catch (e) {
    errors.push((e as Error).message)
  }
  if (errors.length) throw new Error(`cleanup problems:\n${errors.join('\n')}`)
})

describe('a correction marks no reminder returned (Requirement 13.12)', () => {
  it('a replacement leaves earlier and same-cycle reminder outcomes unchanged; an ordinary new record still marks them returned', async () => {
    const earlier = await makeRecord(V.reminders, { last_service_date: '2025-01-10', service_type: 'tyre rotation' })
    const corrected = await makeRecord(V.reminders, { last_service_date: '2025-06-01' })
    const rEarlier = await makeReminder(cleanup, workshop, V.reminders, earlier, { outcome: 'not_returned' })
    const rCorrected = await makeReminder(cleanup, workshop, V.reminders, corrected, { outcome: 'pending' })
    const o = await replace(corrected)
    await newId(o)
    assert.equal((await row('reminders', rEarlier)).outcome, 'not_returned')
    assert.equal((await row('reminders', rCorrected)).outcome, 'pending')

    // ordinary new completed record (a real visit, with mileage) still marks them returned
    const odoBefore = await odometerCount(V.reminders)
    const res = await users.owner.client.rpc('record_service', {
      p_workshop_id: workshop, p_vehicle_id: V.reminders, p_service_type: 'oil change',
      p_last_service_date: '2025-09-01', p_last_service_mileage: 61000,
    })
    assert.equal(res.error, null, res.error?.message)
    cleanup.trackServiceRecord(res.data as unknown as string)
    assert.equal((await row('reminders', rEarlier)).outcome, 'returned')
    assert.equal((await row('reminders', rCorrected)).outcome, 'returned')
    assert.equal(await odometerCount(V.reminders), odoBefore + 1, 'an ordinary visit does add a reading')
  })

  it('a withdrawal leaves reminder outcomes unchanged', async () => {
    const earlier = await makeRecord(V.reminders, { last_service_date: '2024-01-10' })
    const target = await makeRecord(V.reminders, { last_service_date: '2024-03-01' })
    const rEarlier = await makeReminder(cleanup, workshop, V.reminders, earlier, { outcome: 'pending' })
    const rTarget = await makeReminder(cleanup, workshop, V.reminders, target, { outcome: 'not_returned' })
    const o = await withdraw(target)
    assert.equal(o.ok, true, JSON.stringify(o))
    assert.equal((await row('reminders', rEarlier)).outcome, 'pending')
    assert.equal((await row('reminders', rTarget)).outcome, 'not_returned')
  })
})

describe('a correction touches no mileage data (Requirement 13.13)', () => {
  const cases: [string, number][] = [
    ['a higher mileage than the vehicle current mileage', 90000],
    ['a lower mileage', 40000],
  ]
  for (const [label, mileage] of cases) {
    it(`a replacement with ${label} adds no odometer reading and leaves the vehicle unchanged`, async () => {
      const id = await makeRecord(V.mileage)
      const vehicleBefore = await row('vehicles', V.mileage)
      const readingsBefore = await odometerCount(V.mileage)
      const o = await replace(id, 'Wrong mileage entered', { p_last_service_mileage: mileage })
      await newId(o)
      const vehicleAfter = await row('vehicles', V.mileage)
      assert.equal(vehicleAfter.current_mileage, 60000)
      assert.equal(vehicleAfter.current_mileage, vehicleBefore.current_mileage)
      assert.equal(vehicleAfter.mileage_updated_at, vehicleBefore.mileage_updated_at)
      assert.equal(await odometerCount(V.mileage), readingsBefore)
    })
  }
  it('a withdrawal adds no odometer reading and leaves the vehicle unchanged', async () => {
    const id = await makeRecord(V.mileage)
    const vehicleBefore = await row('vehicles', V.mileage)
    const readingsBefore = await odometerCount(V.mileage)
    assert.equal((await withdraw(id)).ok, true)
    assert.deepEqual(await row('vehicles', V.mileage), vehicleBefore)
    assert.equal(await odometerCount(V.mileage), readingsBefore)
  })
})

describe('a replaced record is ignored by the Due_Cycle (Requirement 13.6)', () => {
  // The same shape the nightly job feeds to selectDueCycle: rows read from service_records, created_at ''.
  const cycleOf = async (vehicle: string) => selectDueCycle((await recordsOf(vehicle)).sort((a, b) => String(a.id).localeCompare(String(b.id))).map((r) => ({ ...r, created_at: '' }) as never)) as Row | null

  it('the cycle moves to the replacement, then (after a withdrawal) to the next latest non-cancelled record', async () => {
    const older = await makeRecord(V.cycle, { last_service_date: '2025-01-01' })
    const latest = await makeRecord(V.cycle, { last_service_date: '2025-06-01' })
    assert.equal((await cycleOf(V.cycle))?.id, latest)
    const replacementId = await newId(await replace(latest)) // replacement date 2025-07-15
    const afterReplace = await cycleOf(V.cycle)
    assert.equal(afterReplace?.id, replacementId, 'the replacement is the cycle')
    assert.notEqual(afterReplace?.id, latest)
    assert.equal((await row('service_records', latest)).status, 'cancelled')
    // withdraw the replacement: the original is cancelled too, so the next latest non-cancelled record is `older`
    assert.equal((await withdraw(replacementId)).ok, true)
    assert.equal((await cycleOf(V.cycle))?.id, older)
  })

  it('the nightly job step createReminders (local stack) makes its reminder for the replacement, never the replaced record', async () => {
    const older = await makeRecord(V.job, { last_service_date: '2025-05-01', service_interval_days: 365 })
    // Replaced record would be due 2025-09-30; the replacement (15 Jul + 90 days) is due 2025-10-13.
    const latest = await makeRecord(V.job, { last_service_date: '2025-08-01', service_interval_days: 60 })
    const replacementId = await newId(await replace(latest))
    const log = console.log
    console.log = () => {}
    let result: { created: number }
    try {
      result = await createReminders(svc, { workshopIds: [workshop], now: new Date('2025-09-20T10:00:00Z') })
    } finally {
      console.log = log
    }
    const { data, error } = await svc.from('reminders').select('service_record_id').eq('vehicle_id', V.job)
    assert.equal(error, null, error?.message)
    const ids = ((data ?? []) as { service_record_id: string }[]).map((r) => r.service_record_id)
    assert.equal(result.created, 1, 'one reminder created for the vehicle')
    assert.deepEqual(ids, [replacementId])
    assert.ok(!ids.includes(latest) && !ids.includes(older))
  })
})

describe('audit rows of a correction (Requirement 13.14)', () => {
  const reason = 'Zebra-quartz reason text'
  const noValues = (rows: Row[], texts: string[]) => {
    for (const r of rows) {
      for (const [col, val] of Object.entries(r)) {
        for (const t of texts) assert.ok(!String(val).includes(t), `audit column ${col} contains ${JSON.stringify(t)}`)
      }
    }
  }

  it('a replacement writes exactly one correct row for the old record and the usual insert row for the replacement', async () => {
    const id = await makeRecord(V.audit)
    const beforeOld = await audit([id])
    const o = await replace(id, reason)
    const repId = await newId(o)
    const oldNew = added(beforeOld, await audit([id]))
    assert.equal(oldNew.length, 1, `rows for the old record: ${JSON.stringify(oldNew)}`)
    assert.equal(oldNew[0].action, 'correct')
    assert.equal(oldNew[0].entity, 'service_records')
    assert.equal(oldNew[0].entity_id, id)
    assert.equal(oldNew[0].actor, users.owner.id)
    assert.equal(oldNew[0].workshop_id, workshop)
    const rep = await audit([repId])
    assert.equal(rep.length, 1, `rows for the replacement: ${JSON.stringify(rep)}`)
    assert.equal(rep[0].action, 'insert')
    assert.equal(rep[0].actor, users.owner.id)
    assert.equal(rep[0].workshop_id, workshop)
    const texts = [reason, 'oil change', 'brake check', '2025-06-01', '2025-07-15', '50731', '52419']
    noValues([...oldNew, ...rep], texts)
  })

  it('a withdrawal writes exactly one correct row and nothing else', async () => {
    const id = await makeRecord(V.audit)
    const beforeOld = await audit([id])
    assert.equal((await withdraw(id, reason)).ok, true)
    const rows = added(beforeOld, await audit([id]))
    assert.equal(rows.length, 1, JSON.stringify(rows))
    assert.equal(rows[0].action, 'correct')
    assert.equal(rows[0].actor, users.owner.id)
    noValues(rows, [reason, 'oil change', '2025-06-01', '50731'])
  })

  it('a manager is recorded as the actor of their own correction', async () => {
    const id = await makeRecord(V.audit)
    const beforeOld = await audit([id])
    assert.equal((await correct(users.manager.client, id, reason, { p_withdraw: true })).ok, true)
    const rows = added(beforeOld, await audit([id]))
    assert.deepEqual(rows.map((r) => [r.action, r.actor]), [['correct', users.manager.id]])
  })

  it('an ordinary update (private field) still writes one update row, not a correct row', async () => {
    const id = await makeRecord(V.audit)
    const beforeRows = await audit([id])
    const u = await svc.from('service_records').update({ technician: 'Demo Technician Two' }).eq('id', id)
    assert.equal(u.error, null, u.error?.message)
    const rows = added(beforeRows, await audit([id]))
    assert.deepEqual(rows.map((r) => r.action), ['update'])
  })

  it('a refused update writes no audit row', async () => {
    const id = await makeRecord(V.audit)
    const beforeRows = await audit([id])
    const u = await svc.from('service_records').update({ last_service_mileage: 1 }).eq('id', id)
    assertFails(u.error, 'record_locked', 'locked value')
    assert.deepEqual(added(beforeRows, await audit([id])), [])
    // and on a replaced record
    assert.equal((await withdraw(id)).ok, true)
    const afterCorrection = await audit([id])
    const u2 = await svc.from('service_records').update({ technician: 'Nobody' }).eq('id', id)
    assertFails(u2.error, 'record_locked', 'replaced record')
    assert.deepEqual(added(afterCorrection, await audit([id])), [])
  })
})

describe('the link between a replacement and its original (Requirement 12.11)', () => {
  const correction = async (record: string, kind: string) => {
    const r = await svc.from('service_record_corrections').insert({ workshop_id: workshop, record_id: record, kind, corrected_by: 'system', reason: 'Hand written test row' })
    assert.equal(r.error, null, r.error?.message)
  }
  const insertReplacement = (vehicle: string, corrects: string | null, extra: Row = {}) =>
    svc.from('service_records').insert({
      workshop_id: workshop, vehicle_id: vehicle, ...SEED, service_type: 'brake check', corrects_record_id: corrects, ...extra,
    })

  it('no matching correction row fails with correction_link_invalid and inserts nothing', async () => {
    const x = await makeRecord(V.linkA)
    const count = (await recordsOf(V.linkA)).length
    assertFails((await insertReplacement(V.linkA, x)).error, 'correction_link_invalid', 'no correction row')
    assert.equal((await recordsOf(V.linkA)).length, count)
  })

  it('a link to a record of another vehicle fails', async () => {
    const x = await makeRecord(V.linkA)
    await correction(x, 'replaced')
    assertFails((await insertReplacement(V.linkB, x)).error, 'correction_link_invalid', 'other vehicle')
  })

  it('a link whose correction kind is withdrawn fails', async () => {
    const x = await makeRecord(V.linkA)
    await correction(x, 'withdrawn')
    assertFails((await insertReplacement(V.linkA, x)).error, 'correction_link_invalid', 'withdrawn kind')
  })

  for (const status of ['scheduled', 'in_progress', 'cancelled']) {
    it(`a replacement with status ${status} fails`, async () => {
      const x = await makeRecord(V.linkA)
      await correction(x, 'replaced')
      assertFails((await insertReplacement(V.linkA, x, { status })).error, 'correction_link_invalid', status)
    })
  }

  it('a replacement with a null status fails', async () => {
    const x = await makeRecord(V.linkA)
    await correction(x, 'replaced')
    assertFails((await insertReplacement(V.linkA, x, { status: null })).error, 'correction_link_invalid', 'null status')
  })
})

describe('a service_role caller who builds a correction by hand (Requirements 13.5, 13.14)', () => {
  it('succeeds with exactly one correct audit row (actor system), and still cannot change a locked value of another locked record', async () => {
    const original = await makeRecord(V.hand)
    const other = await makeRecord(V.hand, { last_service_date: '2025-02-02', service_type: 'tyre rotation' })
    const auditBefore = await audit([original])

    const c = await svc.from('service_record_corrections').insert({
      workshop_id: workshop, record_id: original, kind: 'replaced', corrected_by: 'system', reason: 'Hand built correction',
    })
    assert.equal(c.error, null, c.error?.message)
    const ins = await svc
      .from('service_records')
      .insert({ workshop_id: workshop, vehicle_id: V.hand, ...SEED, service_type: 'brake check', last_service_date: '2025-07-15', corrects_record_id: original })
      .select('id')
      .single()
    assert.equal(ins.error, null, ins.error?.message)
    cleanup.trackServiceRecord((ins.data as { id: string }).id)
    const up = await svc.from('service_records').update({ status: 'cancelled', replaced_at: new Date().toISOString() }).eq('id', original)
    assert.equal(up.error, null, up.error?.message)

    const rows = added(auditBefore, await audit([original]))
    assert.equal(rows.length, 1, JSON.stringify(rows))
    assert.equal(rows[0].action, 'correct')
    // write_audit_log maps a missing uid or an 'arn:' uid to 'system'. The local stack gives service_role the
    // uid 'local-service-role' (deployed, it is an ARN and becomes 'system'). Either way it is not a user.
    assert.ok(['system', 'local-service-role'].includes(rows[0].actor as string), `actor: ${rows[0].actor}`)
    assert.notEqual(rows[0].actor, users.owner.id)
    assert.equal(rows[0].entity_id, original)
    assert.equal(rows[0].workshop_id, workshop)

    // a different locked record: no locked value can change, nor can it be cancelled without a correction row
    const snapshot = await row('service_records', other)
    const attempts: Row[] = [
      { service_type: 'changed' },
      { last_service_mileage: 1 },
      { last_service_date: '2025-02-03' },
      { status: 'cancelled', replaced_at: new Date().toISOString() },
    ]
    for (const a of attempts) {
      const r = await svc.from('service_records').update(a).eq('id', other)
      assertFails(r.error, 'record_locked', JSON.stringify(a))
    }
    assert.deepEqual(await row('service_records', other), snapshot)
  })
})

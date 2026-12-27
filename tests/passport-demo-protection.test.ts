// Task 4.2 (Service Passport): integration tests for the Demo_Passport protection (migration M3).
// Requirements: 14.11, 14.12, 14.13
// Local stack only. The Demo Workshop and its vehicle are seeded by the reset functions; this file builds its own
// passport fixtures with service_role and puts the database back as it found it. Audit rows are append-only and stay.
//
// Staff-facing message: the UI maps the error token `demo_passport_protected` to "The sample passport can't be
// changed." No UI code exists yet, so this file asserts only the error token.
import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { Cleanup, alwaysLocalQuery, serviceClient, signUpUser, type TestUser } from './helpers.ts'

const DEMO_WORKSHOP = 'd0000000-0000-4000-9000-000000000001'
const DEMO_VEHICLE = 'd3000000-0000-4000-9000-000000000004'
const OTHER_DEMO_VEHICLE = 'd3000000-0000-4000-9000-000000000001'
const DEMO_TOKEN = 'de0de0de0de0de0de0de0de0de0de0de'
const PROTECTED = /demo_passport_protected/

type PassportRow = { vehicle_id: string; workshop_id: string; public_token: string; active: boolean; issued_at: string }

const svc = serviceClient()
const cleanup = new Cleanup()
// Only a manager is used: the Demo Workshop has no owner, and a throwaway owner could not be removed again
// (the last-owner rule), so an owner is deliberately not added.
let manager: TestUser
let originalPassport: PassportRow | null = null
let originalMembers = '0'

function passportCount(vehicle: string): number {
  return Number(alwaysLocalQuery<{ c: string }>(`select count(*)::text c from public.vehicle_passports where vehicle_id = '${vehicle}'`)[0].c)
}
function auditCount(vehicle: string): number {
  return Number(alwaysLocalQuery<{ c: string }>(`select count(*)::text c from public.audit_log where entity = 'vehicle_passports' and entity_id = '${vehicle}'`)[0].c)
}
async function passportOf(vehicle: string): Promise<PassportRow | null> {
  const { data, error } = await svc.from('vehicle_passports').select('*').eq('vehicle_id', vehicle).maybeSingle()
  if (error) throw new Error(`read passport failed: ${error.message}`)
  return (data as PassportRow | null) ?? null
}
/** Make the Demo_Passport fixture: fixed token, active = true (this insert must be allowed). */
async function ensureDemoPassport(): Promise<void> {
  if (await passportOf(DEMO_VEHICLE)) return
  const res = await svc.from('vehicle_passports').insert({ workshop_id: DEMO_WORKSHOP, vehicle_id: DEMO_VEHICLE, public_token: DEMO_TOKEN, active: true })
  if (res.error) throw new Error(`demo passport fixture failed: ${res.error.message}`)
}
async function removePassport(vehicle: string): Promise<void> {
  const res = await svc.from('vehicle_passports').delete().eq('vehicle_id', vehicle)
  if (res.error) throw new Error(`passport delete failed: ${res.error.message}`)
}
async function addDemoMember(user: TestUser, role: 'manager'): Promise<void> {
  const res = await svc.from('workshop_members').insert({ workshop_id: DEMO_WORKSHOP, user_id: user.id, role })
  if (res.error) throw new Error(`demo member setup failed: ${res.error.message}`)
}

before(async () => {
  const w = alwaysLocalQuery<{ w: string; v: string }>(
    `select (select count(*) from public.workshops where id = '${DEMO_WORKSHOP}')::text w, (select count(*) from public.vehicles where id = '${DEMO_VEHICLE}')::text v`,
  )[0]
  assert.equal(w.w, '1', 'the local Demo Workshop must exist (reset_demo_workshop seeds it)')
  assert.equal(w.v, '1', 'the Demo_Passport vehicle must exist')
  originalPassport = await passportOf(DEMO_VEHICLE) // restored exactly in after() if present
  originalMembers = alwaysLocalQuery<{ c: string }>(`select count(*)::text c from public.workshop_members where workshop_id = '${DEMO_WORKSHOP}'`)[0].c
  manager = await signUpUser('demo-manager')
  cleanup.trackUser(manager.id)
  await addDemoMember(manager, 'manager')
  await ensureDemoPassport()
})

after(async () => {
  const errors: string[] = []
  const attempt = async (label: string, fn: () => Promise<unknown>) => { try { await fn() } catch (e) { errors.push(`${label}: ${(e as Error).message}`) } }
  await attempt('other demo passport', () => removePassport(OTHER_DEMO_VEHICLE))
  await attempt('demo passport', () => removePassport(DEMO_VEHICLE))
  if (originalPassport) {
    await attempt('restore original passport', async () => {
      const r = await svc.from('vehicle_passports').insert(originalPassport)
      if (r.error) throw new Error(r.error.message)
    })
  }
  for (const u of [manager]) {
    if (!u) continue
    await attempt('member row', async () => {
      const r = await svc.from('workshop_members').delete().eq('workshop_id', DEMO_WORKSHOP).eq('user_id', u.id)
      if (r.error) throw new Error(r.error.message)
    })
  }
  await attempt('users', () => cleanup.run())
  // The database is left as found.
  const expected = originalPassport ? 1 : 0
  if (passportCount(DEMO_VEHICLE) !== expected) errors.push(`passports of the demo vehicle: expected ${expected}`)
  if (passportCount(OTHER_DEMO_VEHICLE) !== 0) errors.push('passport of the other demo vehicle left behind')
  const members = alwaysLocalQuery<{ c: string }>(`select count(*)::text c from public.workshop_members where workshop_id = '${DEMO_WORKSHOP}'`)[0].c
  if (members !== originalMembers) errors.push(`demo workshop members: ${members}, expected ${originalMembers}`)
  if (errors.length) throw new Error(`cleanup problems:\n${errors.join('\n')}`)
})

describe('protect_demo_passport: definition (Requirements 14.11 to 14.13)', () => {
  it('vehicle_passports has exactly the five expected triggers', () => {
    const names = alwaysLocalQuery<{ tgname: string }>(
      `select tgname from pg_trigger where tgrelid = 'public.vehicle_passports'::regclass and not tgisinternal order by tgname`,
    ).map((r) => r.tgname)
    assert.deepEqual(names, [
      'vehicle_passports_block_workshop_id_change',
      'vehicle_passports_protect_demo',
      'vehicle_passports_write_audit_log',
      'vehicle_passports_write_audit_log_reissue',
      'vehicle_passports_write_audit_log_update',
    ])
  })
  it('the function text reads no setting, session value, current user or role', () => {
    const src = alwaysLocalQuery<{ s: string }>(`select prosrc as s from pg_proc where oid = 'private.protect_demo_passport()'::regprocedure`)[0].s
    assert.match(src, PROTECTED, 'sanity: the source is the right function')
    assert.doesNotMatch(src, /set_config|current_setting|session_user|current_user|my_role|pg_roles|rolname|auth\.|app\./)
  })
  it('the Demo_Passport insert (fixed token, active = true) is allowed', async () => {
    await removePassport(DEMO_VEHICLE)
    assert.equal(passportCount(DEMO_VEHICLE), 0)
    await ensureDemoPassport()
    const row = await passportOf(DEMO_VEHICLE)
    assert.equal(row?.public_token, DEMO_TOKEN)
    assert.equal(row?.active, true)
  })
})

describe('Demo_Passport: re-issue is refused (Requirement 14.11)', () => {
  for (const label of ['manager'] as const) {
    it(`${label} of the demo workshop: demo_passport_protected, token unchanged, no audit row`, async () => {
      await ensureDemoPassport()
      const who = manager
      const before = await passportOf(DEMO_VEHICLE)
      const auditBefore = auditCount(DEMO_VEHICLE)
      const res = await who.client.rpc('reissue_vehicle_passport', { p_vehicle_id: DEMO_VEHICLE })
      assert.ok(res.error, 'expected an error')
      assert.match(res.error?.message ?? '', PROTECTED)
      assert.deepEqual(await passportOf(DEMO_VEHICLE), before)
      assert.equal(auditCount(DEMO_VEHICLE), auditBefore)
    })
  }
})

describe('Demo_Passport: direct updates are refused (Requirement 14.12)', () => {
  const CHANGES: Array<[string, Record<string, unknown>]> = [
    ['public_token', { public_token: 'abababababababababababababababab' }],
    ['active = false', { active: false }],
    ['issued_at', { issued_at: '2030-01-01T00:00:00Z' }],
  ]
  for (const [label, patch] of CHANGES) {
    it(`service_role: changing ${label} fails with demo_passport_protected`, async () => {
      await ensureDemoPassport()
      const before = await passportOf(DEMO_VEHICLE)
      const auditBefore = auditCount(DEMO_VEHICLE)
      const res = await svc.from('vehicle_passports').update(patch).eq('vehicle_id', DEMO_VEHICLE).select('vehicle_id')
      assert.ok(res.error, 'expected an error')
      assert.match(res.error?.message ?? '', PROTECTED)
      assert.deepEqual(await passportOf(DEMO_VEHICLE), before)
      assert.equal(auditCount(DEMO_VEHICLE), auditBefore)
    })
  }
  for (const label of ['manager'] as const) {
    it(`${label} through the Data API: changing active fails with demo_passport_protected`, async () => {
      await ensureDemoPassport()
      const who = manager
      const before = await passportOf(DEMO_VEHICLE)
      const auditBefore = auditCount(DEMO_VEHICLE)
      const res = await who.client.from('vehicle_passports').update({ active: false }).eq('vehicle_id', DEMO_VEHICLE).select('vehicle_id')
      assert.ok(res.error, `expected an error, got ${JSON.stringify(res.data)}`)
      assert.match(res.error?.message ?? '', PROTECTED)
      assert.deepEqual(await passportOf(DEMO_VEHICLE), before)
      assert.equal(auditCount(DEMO_VEHICLE), auditBefore)
    })
  }
})

describe('Demo_Passport: other inserts are refused (Requirement 14.13)', () => {
  it('an insert for the demo vehicle with another token, or with active = false, fails', async () => {
    await removePassport(DEMO_VEHICLE)
    assert.equal(passportCount(DEMO_VEHICLE), 0)
    const auditBefore = auditCount(DEMO_VEHICLE)
    const otherToken = await svc.from('vehicle_passports').insert({ workshop_id: DEMO_WORKSHOP, vehicle_id: DEMO_VEHICLE, public_token: '1234567890abcdef1234567890abcdef', active: true })
    assert.match(otherToken.error?.message ?? '', PROTECTED)
    const inactive = await svc.from('vehicle_passports').insert({ workshop_id: DEMO_WORKSHOP, vehicle_id: DEMO_VEHICLE, public_token: DEMO_TOKEN, active: false })
    assert.match(inactive.error?.message ?? '', PROTECTED)
    const defaultToken = await svc.from('vehicle_passports').insert({ workshop_id: DEMO_WORKSHOP, vehicle_id: DEMO_VEHICLE })
    assert.match(defaultToken.error?.message ?? '', PROTECTED, 'a random default token is refused too')
    assert.equal(passportCount(DEMO_VEHICLE), 0)
    assert.equal(auditCount(DEMO_VEHICLE), auditBefore, 'refused inserts write no audit row')
    await ensureDemoPassport()
  })
})

describe('a different demo vehicle is not protected (Requirement 14.11)', () => {
  for (const label of ['manager'] as const) {
    it(`${label} re-issues the passport of another demo vehicle`, async () => {
      await removePassport(OTHER_DEMO_VEHICLE)
      const made = await svc.from('vehicle_passports').insert({ workshop_id: DEMO_WORKSHOP, vehicle_id: OTHER_DEMO_VEHICLE }).select('public_token').single()
      assert.equal(made.error, null, made.error?.message)
      const oldToken = (made.data as { public_token: string }).public_token
      const who = manager
      const res = await who.client.rpc('reissue_vehicle_passport', { p_vehicle_id: OTHER_DEMO_VEHICLE })
      assert.equal(res.error, null, res.error?.message)
      assert.match(res.data as unknown as string, /^[0-9a-f]{32}$/)
      assert.notEqual(res.data, oldToken)
      assert.equal((await passportOf(OTHER_DEMO_VEHICLE))?.public_token, res.data)
      await removePassport(OTHER_DEMO_VEHICLE)
    })
  }
})

describe('Demo_Reset passes with the Demo_Passport in place (Requirement 14.13)', () => {
  it('reset_demo_workshop() succeeds as service_role and the passport rows are deleted', async () => {
    await ensureDemoPassport()
    const made = await svc.from('vehicle_passports').insert({ workshop_id: DEMO_WORKSHOP, vehicle_id: OTHER_DEMO_VEHICLE })
    assert.equal(made.error, null, made.error?.message)
    const res = await svc.rpc('reset_demo_workshop')
    assert.equal(res.error, null, res.error?.message)
    assert.doesNotMatch(res.error?.message ?? '', PROTECTED)
    assert.equal(passportCount(OTHER_DEMO_VEHICLE), 0, 'the other passport is deleted')
    // After M3 the reset only deletes the Demo_Passport. M5 will re-insert it with the fixed token and active = true,
    // so an existing row must be exactly that one.
    const row = await passportOf(DEMO_VEHICLE)
    if (row) {
      assert.equal(row.public_token, DEMO_TOKEN)
      assert.equal(row.active, true)
    }
    assert.equal(alwaysLocalQuery<{ c: string }>(`select count(*)::text c from public.vehicles where id = '${DEMO_VEHICLE}'`)[0].c, '1', 'the demo vehicle is reseeded')
  })
})

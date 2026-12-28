// Task 6.1 (Service Passport): integration tests for the demo reset (migration M5).
// Requirements: 14.1, 14.2, 14.4 to 14.6, 14.9, 14.10, 14.11
// Local stack only. Order-safe: this file runs the reset itself in its setup and asserts afterwards, so it does not
// depend on what other files left behind. All data is invented. Everything it creates is removed with service_role
// in foreign-key order, and the last act is one more reset so later files see the seeded state.
// Audit rows are append-only and stay.
import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { Cleanup, alwaysLocalQuery, anonClient, serviceClient, signUpUser, type TestUser } from './helpers.ts'
import { intervalProgress } from '../src/lib/passportModel.ts'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import Landing from '../src/components/Landing.tsx'
import { PassportRoute } from '../src/App.tsx'
import { DEMO_PASSPORT_TOKEN } from '../src/demo.ts'
import { passportTokenFromHash, resolveRoute } from '../src/route.ts'

const DEMO_WORKSHOP = 'd0000000-0000-4000-9000-000000000001'
const DEMO_VEHICLE = 'd3000000-0000-4000-9000-000000000004'
const OTHER_VEHICLE = 'd3000000-0000-4000-9000-000000000001' // two completed seeded records
const THIRD_VEHICLE = 'd3000000-0000-4000-9000-000000000002'
const DEMO_TOKEN = 'de0de0de0de0de0de0de0de0de0de0de'
const PROTECTED = /demo_passport_protected/

const svc = serviceClient()
const cleanup = new Cleanup()
let manager: TestUser
let adviser: TestUser
const memberIds: string[] = []

const q = <T = Record<string, string | null>>(sql: string) => alwaysLocalQuery<T>(sql)
const count = (sql: string) => Number(q<{ c: string }>(sql)[0].c)

async function reset() {
  const res = await svc.rpc('reset_demo_workshop')
  assert.equal(res.error, null, res.error?.message)
}
async function addMember(user: TestUser, role: 'manager' | 'service_adviser') {
  const res = await svc.from('workshop_members').insert({ workshop_id: DEMO_WORKSHOP, user_id: user.id, role })
  if (res.error) throw new Error(`demo member setup failed: ${res.error.message}`)
  memberIds.push(user.id)
}
const passportRows = () =>
  q<{ vehicle_id: string; public_token: string; active: string }>(
    `select vehicle_id, public_token, active::text from public.vehicle_passports where workshop_id = '${DEMO_WORKSHOP}' order by vehicle_id`,
  )
function assertDemoPassport() {
  const rows = passportRows()
  assert.equal(rows.length, 1, 'exactly one passport in the Demo Workshop')
  assert.equal(rows[0].vehicle_id, DEMO_VEHICLE)
  assert.equal(rows[0].public_token, DEMO_TOKEN)
  assert.equal(rows[0].active, 'true')
}

before(async () => {
  assert.equal(count(`select count(*)::text c from public.workshops where id = '${DEMO_WORKSHOP}'`), 1, 'the local Demo Workshop must exist')
  await reset() // known starting state, whatever other files did
  manager = await signUpUser('pdemo-manager')
  cleanup.trackUser(manager.id)
  adviser = await signUpUser('pdemo-adviser')
  cleanup.trackUser(adviser.id)
  await addMember(manager, 'manager')
  await addMember(adviser, 'service_adviser')
})

after(async () => {
  const errors: string[] = []
  const attempt = async (label: string, fn: () => Promise<unknown>) => { try { await fn() } catch (e) { errors.push(`${label}: ${(e as Error).message}`) } }
  // The reset removes passports, corrections and replacement records; it keeps members.
  await attempt('final reset', reset)
  for (const id of memberIds) {
    await attempt(`member ${id}`, async () => {
      const r = await svc.from('workshop_members').delete().eq('workshop_id', DEMO_WORKSHOP).eq('user_id', id)
      if (r.error) throw new Error(r.error.message)
    })
  }
  await attempt('users', () => cleanup.run())
  // Nothing of this file remains; the Demo Workshop is freshly reset.
  for (const u of [manager, adviser]) {
    if (!u) continue
    if (count(`select count(*)::text c from public.workshop_members where user_id = '${u.id}'`) !== 0) errors.push(`member row of ${u.email} left behind`)
  }
  if (count(`select count(*)::text c from public.service_record_corrections where workshop_id = '${DEMO_WORKSHOP}'`) !== 0) errors.push('corrections left behind')
  try { assertDemoPassport() } catch (e) { errors.push(`demo passport state: ${(e as Error).message}`) }
  if (errors.length) throw new Error(`cleanup problems:\n${errors.join('\n')}`)
})

describe('reset on a database with a passport, locked records and a same-day correction (Requirements 14.1, 14.4, 14.9)', () => {
  it('succeeds with the protection trigger present, and removes the extra passport, the correction and its replacement', async () => {
    const trig = q<{ n: string }>(`select count(*)::text n from pg_trigger where tgrelid = 'public.vehicle_passports'::regclass and tgname = 'vehicle_passports_protect_demo'`)
    assert.equal(trig[0].n, '1', 'the protection trigger is present')

    // The Demo_Passport exists after the setup reset. Add a throwaway passport on two other demo vehicles.
    const made = await svc.from('vehicle_passports').insert([
      { workshop_id: DEMO_WORKSHOP, vehicle_id: OTHER_VEHICLE },
      { workshop_id: DEMO_WORKSHOP, vehicle_id: THIRD_VEHICLE },
    ])
    assert.equal(made.error, null, made.error?.message)
    assert.equal(passportRows().length, 3)

    // Its records are now locked: a locked field cannot be changed directly.
    const recs = q<{ id: string }>(`select id from public.service_records where vehicle_id = '${OTHER_VEHICLE}' and status = 'completed' order by last_service_date desc`)
    assert.ok(recs.length >= 1)
    const locked = await svc.from('service_records').update({ service_type: 'Changed' }).eq('id', recs[0].id)
    assert.match(locked.error?.message ?? '', /record_locked/)

    // A same-day correction by a throwaway manager of the demo workshop.
    const fix = await manager.client.rpc('correct_service_record', {
      p_record_id: recs[0].id, p_reason: 'Wrong mileage entered', p_withdraw: false,
      p_service_type: 'Oil and filter change', p_last_service_date: '2026-12-01', p_last_service_mileage: 58100,
      p_service_interval_days: 90, p_mileage_interval: 5000,
    })
    assert.equal(fix.error, null, fix.error?.message)
    assert.equal(count(`select count(*)::text c from public.service_record_corrections where workshop_id = '${DEMO_WORKSHOP}'`), 1)
    assert.equal(count(`select count(*)::text c from public.service_records where workshop_id = '${DEMO_WORKSHOP}' and replaced_at is not null`), 1)
    const replacementId = fix.data as unknown as string

    await reset()

    assertDemoPassport() // the other two passports are gone
    for (const v of [OTHER_VEHICLE, THIRD_VEHICLE]) {
      assert.equal(count(`select count(*)::text c from public.vehicle_passports where vehicle_id = '${v}'`), 0)
    }
    assert.equal(count(`select count(*)::text c from public.service_record_corrections where workshop_id = '${DEMO_WORKSHOP}'`), 0, 'no correction row survives')
    assert.equal(count(`select count(*)::text c from public.service_records where id = '${replacementId}'`), 0, 'the replacement record is gone')
    assert.equal(count(`select count(*)::text c from public.service_records where workshop_id = '${DEMO_WORKSHOP}' and (replaced_at is not null or corrects_record_id is not null or status <> 'completed')`), 0, 'no corrected record survives')
  })

  it('the records equal the seeded set: 22 completed service records, 3 for the demo vehicle', () => {
    assert.equal(count(`select count(*)::text c from public.service_records where workshop_id = '${DEMO_WORKSHOP}'`), 22)
    assert.equal(count(`select count(*)::text c from public.service_records where vehicle_id = '${DEMO_VEHICLE}' and status = 'completed'`), 3)
    assert.equal(count(`select count(*)::text c from public.service_records where vehicle_id = '${OTHER_VEHICLE}' and status = 'completed'`), 2)
  })
})

describe('the Demo_Passport after two resets (Requirements 14.1, 14.2, 14.5)', () => {
  it('has the fixed token, is active, and is the only passport, both times', async () => {
    await reset()
    assertDemoPassport()
    await reset()
    assertDemoPassport()
    const row = q<{ w: string }>(`select workshop_id::text w from public.vehicle_passports where vehicle_id = '${DEMO_VEHICLE}'`)[0]
    assert.equal(row.w, DEMO_WORKSHOP)
  })

  it('belongs to a vehicle with make "Orbit" and a plate starting DEM', () => {
    const v = q<{ make: string; plate_normalised: string }>(`select make, plate_normalised from public.vehicles where id = '${DEMO_VEHICLE}'`)[0]
    assert.equal(v.make, 'Orbit')
    assert.ok(v.plate_normalised.startsWith('DEM'), v.plate_normalised)
  })

  it('has at least three completed records of three service types, one with a due date and a due mileage, and a mid-range interval bar', () => {
    const recs = q<{ service_type: string; d: string; nd: string | null; nm: string | null; i: string | null }>(
      `select service_type, last_service_date::text d, next_due_date::text nd, next_due_mileage::text nm, service_interval_days::text i
       from public.service_records where vehicle_id = '${DEMO_VEHICLE}' and status = 'completed' order by last_service_date desc`,
    )
    assert.ok(recs.length >= 3, `records: ${recs.length}`)
    assert.ok(new Set(recs.map((r) => r.service_type)).size >= 3, 'at least three service types')
    assert.ok(recs.some((r) => r.nd && r.nm), 'one record has both a due date and a due mileage')
    const latest = recs[0]
    const progress = intervalProgress(latest.d, latest.i === null ? null : Number(latest.i), new Date())
    assert.ok(progress, 'a bar can be drawn')
    assert.ok(progress.pct >= 10 && progress.pct <= 90, `interval bar is ${progress.pct}%`)
  })
})

describe('strict body_type after the reset (Requirement 14.6)', () => {
  it('every Saloon, SUV, Pickup and Hatchback has the matching body_type, and every Bus has null', async () => {
    await reset()
    const expected: Record<string, string | null> = { Saloon: 'saloon', SUV: 'suv', 'Crossover Two': 'suv', Pickup: 'pickup', Hatchback: 'hatchback', Bus: null }
    const cars = q<{ model: string; body_type: string | null }>(`select model, body_type from public.vehicles where workshop_id = '${DEMO_WORKSHOP}'`)
    assert.equal(cars.length, 15)
    for (const car of cars) {
      assert.ok(car.model in expected, `unexpected demo model ${car.model}`)
      assert.equal(car.body_type, expected[car.model], `${car.model} has body_type ${car.body_type}`)
    }
    for (const model of Object.keys(expected)) assert.ok(cars.some((c) => c.model === model), `no demo ${model}`)
  })
})

describe('the public demo passport (Requirement 14.4)', () => {
  it('get_vehicle_passport(demo token) as anon returns the SUV with three records, newest first', async () => {
    const res = await anonClient().rpc('get_vehicle_passport', { p_token: DEMO_TOKEN })
    assert.equal(res.error, null, res.error?.message)
    const rows = res.data as unknown as Array<Record<string, string | number | null>>
    assert.equal(rows.length, 3)
    for (const r of rows) {
      assert.equal(r.make, 'Orbit')
      assert.equal(r.model, 'Crossover Two')
      assert.equal(r.body_type, 'suv')
      assert.equal(r.masked_plate, '*****4BB')
      assert.ok(r.next_due_date && r.next_due_mileage, 'each record has a due date and a due mileage')
    }
    const dates = rows.map((r) => String(r.service_date))
    assert.deepEqual(dates, [...dates].sort().reverse())
    assert.equal(new Set(rows.map((r) => r.service_type)).size, 3)
  })
})

describe('the Demo_Passport cannot be re-issued (Requirements 14.9, 14.10)', () => {
  it('a service adviser (the Demo_User role) is refused and the token is unchanged', async () => {
    await reset()
    const res = await adviser.client.rpc('reissue_vehicle_passport', { p_vehicle_id: DEMO_VEHICLE })
    assert.ok(res.error, 'expected an error')
    assert.match(res.error?.message ?? '', /not_allowed|permission/)
    assertDemoPassport()
  })

  it('a manager is refused with demo_passport_protected and the token is unchanged', async () => {
    const res = await manager.client.rpc('reissue_vehicle_passport', { p_vehicle_id: DEMO_VEHICLE })
    assert.ok(res.error, 'expected an error')
    assert.match(res.error?.message ?? '', PROTECTED)
    assertDemoPassport()
  })

  it('the seeded Demo_User is a service adviser, not an owner or manager', () => {
    const roles = q<{ role: string }>(
      `select role from public.workshop_members where workshop_id = '${DEMO_WORKSHOP}' and role = 'service_adviser' and user_id <> all (array['${adviser.id}'])`,
    )
    assert.ok(roles.length >= 1, 'the Demo_User membership is a service_adviser')
  })
})

describe('the reset text has no bypass (Requirement 14.14)', () => {
  it('has no disable trigger, session_replication_role, current_user or session_user, and only app.confirming_reply set_config calls', () => {
    const src = q<{ s: string }>(`select prosrc as s from pg_proc where oid = 'public.reset_demo_workshop()'::regprocedure`)[0].s
    assert.match(src, /vehicle_passports/, 'sanity: the source is the right function')
    assert.doesNotMatch(src, /disable\s+trigger/i)
    assert.doesNotMatch(src, /session_replication_role/i)
    assert.doesNotMatch(src, /current_user/i)
    assert.doesNotMatch(src, /session_user/i)
    const settings = [...src.matchAll(/set_config\s*\(\s*'([^']+)'/gi)].map((m) => m[1])
    assert.ok(settings.length >= 1)
    for (const s of settings) assert.equal(s, 'app.confirming_reply')
  })

  it('is executable by service_role only', () => {
    const r = q<{ a: string; u: string; s: string }>(
      `select has_function_privilege('anon', oid, 'execute')::text a, has_function_privilege('authenticated', oid, 'execute')::text u, has_function_privilege('service_role', oid, 'execute')::text s
       from pg_proc where oid = 'public.reset_demo_workshop()'::regprocedure`,
    )[0]
    assert.deepEqual(r, { a: 'false', u: 'false', s: 'true' })
  })
})

// ---------------------------------------------------------------------------------------------
// UI wiring (13.1). Needs no network and no local stack: server-render only (effects do not run).
// Requirements: 14.3, 14.7, 14.8, 16.12
// ---------------------------------------------------------------------------------------------
describe('UI wiring (13.1)', () => {
  const BANNER = 'Demo: fictional data, resets every night.'
  const OTHER_TOKEN = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
  it('the landing link opens the Demo_Token route, which resolves to the passport page with that token', () => {
    const html = renderToStaticMarkup(createElement(Landing))
    const href = html.match(/<a class="landing-btn landing-btn--outline" href="([^"]+)">Scan a sample passport<\/a>/)![1]
    assert.equal(href, `#/passport/${DEMO_PASSPORT_TOKEN}`)
    assert.equal(resolveRoute(href), 'passport')
    assert.equal(passportTokenFromHash(href), DEMO_PASSPORT_TOKEN)
  })
  it('the sample passport (Demo_Token) shows the demo banner above the page', () => {
    const html = renderToStaticMarkup(createElement(PassportRoute, { token: DEMO_PASSPORT_TOKEN }))
    assert.equal((html.match(/class="demo-banner"/g) ?? []).length, 1)
    assert.ok(html.includes(BANNER))
    assert.ok(html.indexOf(BANNER) < html.indexOf('class="passport"'))
    assert.ok(html.includes('Loading passport'), 'the page itself renders inside the wrapper')
  })
  it('any other token shows the page without the banner', () => {
    const html = renderToStaticMarkup(createElement(PassportRoute, { token: OTHER_TOKEN }))
    assert.ok(!html.includes(BANNER))
    assert.ok(!html.includes('demo-banner'))
    assert.ok(html.includes('Loading passport'))
  })
  it('App sends both passport routes to PassportRoute, public and outside the sign-in guard', () => {
    const src = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8')
    assert.match(src, /route === 'passport-sample'\) return <PassportRoute token=\{DEMO_PASSPORT_TOKEN\} \/>/)
    assert.match(src, /route === 'passport'\) return <PassportRoute token=\{passportTokenFromHash\(hash\)/)
    assert.match(src, /token === DEMO_PASSPORT_TOKEN && <DemoBanner \/>/)
    assert.match(src, /key=\{token\}/)
  })
  it('the old "coming soon" placeholder text exists nowhere in src/', () => {
    const hits: string[] = []
    const walk = (dir: string) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const p = join(dir, e.name)
        if (e.isDirectory()) walk(p)
        else if (/\.(tsx?|css|html|json|md)$/.test(e.name) && /coming soon/i.test(readFileSync(p, 'utf8'))) hits.push(p)
      }
    }
    walk(new URL('../src', import.meta.url).pathname)
    assert.deepEqual(hits, [])
  })
})

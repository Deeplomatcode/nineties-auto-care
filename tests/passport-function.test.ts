// Task 5.1 (Service Passport): integration tests for get_vehicle_passport (migration M4).
// Requirements: 2.2, 4.2, 5.1, 5.6 to 5.9, 6.6, 7.3, 8.1 to 8.8, 13.17. Properties 2, 3, 4, 5, 6, 9.
// Local stack only. All data is invented and removed at the end (audit_log rows are append-only and stay).
import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fc from 'fast-check'
import {
  Cleanup, alwaysLocalQuery, anonClient, makeCustomer, makeWorkshop, serviceClient, signUpUser, type TestUser,
} from './helpers.ts'
import { maskPlate } from '../src/lib/passportLinks.ts'

const svc = serviceClient()
const anon = anonClient()
const cleanup = new Cleanup()
const users = {} as Record<'owner' | 'other', TestUser>
let workshop: string
let otherWorkshop: string
let customer: string
let plateSeq = 61

const WORKSHOP_PHONE = '+2348000000061'
const CUSTOMER_PHONE = '+2348000000062'
const CUSTOMER_WHATSAPP = '+2348000000063'
const COLUMNS = [
  'workshop_name', 'workshop_whatsapp', 'make', 'model', 'year', 'fuel_type', 'body_type', 'masked_plate',
  'last_updated', 'record_reference', 'service_date', 'service_type', 'service_mileage', 'next_due_date',
  'next_due_mileage', 'service_interval_days', 'corrected_on',
]
const RECORD_COLUMNS = [
  'record_reference', 'service_date', 'service_type', 'service_mileage', 'next_due_date', 'next_due_mileage',
  'service_interval_days', 'corrected_on',
]
// The public tables at M3 plus service_record_corrections (M2). M4 must add none.
const EXPECTED_TABLES = [
  'ai_usage', 'audit_log', 'consents', 'customer_replies', 'customers', 'odometer_readings', 'reminders',
  'service_costs', 'service_record_corrections', 'service_records', 'vehicle_passports', 'vehicles',
  'workshop_members', 'workshops',
]

type Row = Record<string, unknown>
type PRow = {
  workshop_name: string | null; workshop_whatsapp: string | null; make: string | null; model: string | null
  year: number | null; fuel_type: string | null; body_type: string | null; masked_plate: string | null
  last_updated: string | null; record_reference: string | null; service_date: string | null
  service_type: string | null; service_mileage: number | null; next_due_date: string | null
  next_due_mileage: number | null; service_interval_days: number | null; corrected_on: string | null
}
type Rec = { id: string; last_service_date: string; service_type: string; last_service_mileage: number; next_due_date: string; next_due_mileage: number; service_interval_days: number; status: string }

const SEED = {
  last_service_date: '2025-06-01', last_service_mileage: 50000, service_interval_days: 180,
  mileage_interval: 5000, service_type: 'oil change', status: 'completed',
}

const lagosDate = (ms: number) => new Date(ms + 3_600_000).toISOString().slice(0, 10)
const lagosToday = () => lagosDate(Date.now())
// Same rule as the function: upper(left(md5(id::text), 8)) (D48).
const ref = (id: string) => createHash('md5').update(id).digest('hex').slice(0, 8).toUpperCase()
const dateOf = (day: number) => new Date(Date.UTC(2023, 0, 1) + day * 86_400_000).toISOString().slice(0, 10)
const nextPlate = () => `DEM${String(plateSeq++).padStart(3, '0')}AA`

async function call(token: string, client = anon): Promise<PRow[]> {
  const res = await client.rpc('get_vehicle_passport', { p_token: token })
  if (res.error) throw new Error(`get_vehicle_passport failed: ${res.error.message}`)
  return (res.data ?? []) as PRow[]
}
const must = <T>(r: { data: T | null; error: { message: string } | null }, what: string): T => {
  if (r.error) throw new Error(`${what} failed: ${r.error.message}`)
  return r.data as T
}

type VSpec = Partial<{ plate: string | null; make: string; model: string; year: number; vin: string; fuel_type: string; body_type: string; customer: string }>
/** Vehicles by service_role (fast). One call. */
async function mkVehicles(specs: VSpec[]): Promise<string[]> {
  const rows = specs.map((s) => ({
    workshop_id: workshop, customer_id: s.customer ?? customer, make: s.make ?? 'Demo', model: s.model ?? 'Saloon',
    plate_normalised: s.plate === undefined ? nextPlate() : s.plate,
    ...(s.year !== undefined ? { year: s.year } : { year: 2015 }), fuel_type: s.fuel_type ?? 'petrol', body_type: s.body_type ?? 'saloon',
    ...(s.vin !== undefined ? { vin: s.vin } : {}),
  }))
  const data = must(await svc.from('vehicles').insert(rows).select('id'), 'vehicle insert') as { id: string }[]
  return data.map((d) => d.id)
}
/** Passports by service_role, optional issued_at. Returns tokens in input order. */
async function mkPassports(items: Array<{ vehicle: string; issued_at?: string; active?: boolean }>): Promise<string[]> {
  const rows = items.map((i) => ({ workshop_id: workshop, vehicle_id: i.vehicle, active: i.active !== false, ...(i.issued_at ? { issued_at: i.issued_at } : {}) }))
  const data = must(await svc.from('vehicle_passports').insert(rows).select('vehicle_id, public_token'), 'passport insert') as { vehicle_id: string; public_token: string }[]
  return items.map((i) => data.find((d) => d.vehicle_id === i.vehicle)!.public_token)
}
async function mkRecords(vehicle: string, items: Row[]): Promise<Rec[]> {
  if (items.length === 0) return []
  const rows = items.map((x) => ({ workshop_id: workshop, vehicle_id: vehicle, ...SEED, ...x }))
  return must(await svc.from('service_records').insert(rows).select('id, last_service_date, service_type, last_service_mileage, next_due_date, next_due_mileage, service_interval_days, status'), 'record insert') as Rec[]
}
async function correct(args: Row): Promise<string | null> {
  const res = await users.owner.client.rpc('correct_service_record', args)
  if (res.error) throw new Error(`correct_service_record failed: ${res.error.message}`)
  return (res.data as unknown as string | null) ?? null
}
const REPLACE = (id: string, over: Row = {}) => ({
  p_record_id: id, p_reason: 'Wrong details entered', p_service_type: 'brake check', p_last_service_date: '2025-07-15',
  p_last_service_mileage: 52000, p_service_interval_days: 90, p_mileage_interval: 7500, ...over,
})

/** Removes the given vehicles with everything under them, then the given customers. */
async function purge(vehicleIds: string[], customerIds: string[] = []) {
  const errs: string[] = []
  const del = async (label: string, p: PromiseLike<{ error: { message: string } | null }>) => {
    const r = await p
    if (r.error) errs.push(`${label}: ${r.error.message}`)
  }
  if (vehicleIds.length) {
    const recs = ((await svc.from('service_records').select('id').in('vehicle_id', vehicleIds)).data ?? []) as { id: string }[]
    const ids = recs.map((r) => r.id)
    const rem = ((await svc.from('reminders').select('id').in('vehicle_id', vehicleIds)).data ?? []) as { id: string }[]
    if (rem.length) {
      await del('replies', svc.from('customer_replies').delete().in('reminder_id', rem.map((r) => r.id)))
      await del('reminders', svc.from('reminders').delete().in('id', rem.map((r) => r.id)))
    }
    if (ids.length) {
      await del('costs', svc.from('service_costs').delete().in('service_record_id', ids))
      await del('corrections', svc.from('service_record_corrections').delete().in('record_id', ids))
      await del('records', svc.from('service_records').delete().in('id', ids)) // one statement: replacement chains are safe
    }
    await del('passports', svc.from('vehicle_passports').delete().in('vehicle_id', vehicleIds))
    await del('odometer', svc.from('odometer_readings').delete().in('vehicle_id', vehicleIds))
    await del('vehicles', svc.from('vehicles').delete().in('id', vehicleIds))
  }
  if (customerIds.length) {
    await del('consents', svc.from('consents').delete().in('customer_id', customerIds))
    await del('customers', svc.from('customers').delete().in('id', customerIds))
  }
  if (errs.length) throw new Error(`purge problems: ${errs.join('; ')}`)
}

/** Runs body with a list the body fills with created vehicle ids; always purges them. */
async function withVehicles<T>(body: (track: (ids: string[]) => string[]) => Promise<T>, customerIds: string[] = []): Promise<T> {
  const made: string[] = []
  try {
    return await body((ids) => { made.push(...ids); return ids })
  } finally {
    await purge(made, customerIds)
  }
}

before(async () => {
  users.owner = await signUpUser('func-owner')
  users.other = await signUpUser('func-other')
  cleanup.trackUser(users.owner.id)
  cleanup.trackUser(users.other.id)
  workshop = await makeWorkshop(users.owner, cleanup, 'Passport Function Test Workshop')
  otherWorkshop = await makeWorkshop(users.other, cleanup, 'Passport Function Test Other Workshop')
  must(await svc.from('workshops').update({ whatsapp_number: WORKSHOP_PHONE }).eq('id', workshop), 'workshop phone')
  customer = await makeCustomer(users.owner, cleanup, workshop, {
    full_name: 'Test Customer Function', phone_e164: CUSTOMER_PHONE, whatsapp_e164: CUSTOMER_WHATSAPP, email: 'test-function@example.com',
  })
})

after(async () => {
  const errs: string[] = []
  const ws = [workshop, otherWorkshop].filter(Boolean)
  if (ws.length) {
    // Children first (FK order), by workshop. One statement for records so replacement chains delete safely.
    for (const t of ['customer_replies', 'reminders', 'service_costs', 'service_record_corrections', 'service_records', 'vehicle_passports', 'odometer_readings', 'vehicles', 'consents', 'customers']) {
      const r = await svc.from(t).delete().in('workshop_id', ws)
      if (r.error) errs.push(`${t}: ${r.error.message}`)
    }
  }
  try { await cleanup.run() } catch (e) { errs.push((e as Error).message) }
  if (ws.length) {
    const inList = ws.map((i) => `'${i}'`).join(',')
    for (const t of ['workshops', 'vehicles', 'service_records', 'vehicle_passports', 'customers', 'service_record_corrections']) {
      const col = t === 'workshops' ? 'id' : 'workshop_id'
      const left = alwaysLocalQuery<{ c: string }>(`select count(*)::text as c from public.${t} where ${col} in (${inList})`)[0].c
      if (left !== '0') errs.push(`${left} ${t} row(s) of the test workshops remain`)
    }
  }
  assert.deepEqual(errs, [], 'cleanup must leave nothing behind')
})

describe('function shape and grants (Requirements 8.1 to 8.3, 8.6)', () => {
  it('returns exactly the 17 columns in order, and is a stable security definer with an empty search_path', () => {
    const [f] = alwaysLocalQuery<{ names: string; res: string; secdef: boolean | string; vol: string; cfg: string }>(
      `select array_to_string(proargnames, ',') as names, pg_get_function_result(oid) as res, prosecdef as secdef, provolatile as vol, coalesce(array_to_string(proconfig, ';'), '') as cfg from pg_proc where oid = 'public.get_vehicle_passport(text)'::regprocedure`,
    )
    assert.equal(f.names, ['p_token', ...COLUMNS].join(','))
    assert.ok(f.res.startsWith('TABLE('))
    assert.ok([true, 't', 'true'].includes(f.secdef as never), 'security definer')
    assert.equal(f.vol, 's', 'stable')
    assert.match(f.cfg, /search_path=("")?$/, f.cfg)
  })
  it('a call returns those 17 keys in that order', async () => {
    await withVehicles(async (track) => {
      const [v] = track(await mkVehicles([{}]))
      const [t] = await mkPassports([{ vehicle: v }])
      const rows = await call(t)
      assert.equal(rows.length, 1)
      assert.deepEqual(Object.keys(rows[0]), COLUMNS)
    })
  })
  it('anon can execute this function and no other function in public or private', () => {
    const rows = alwaysLocalQuery<{ f: string }>(
      `select n.nspname || '.' || p.proname as f from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'private') and has_function_privilege('anon', p.oid, 'EXECUTE') order by 1`,
    )
    assert.deepEqual(rows.map((r) => r.f), ['public.get_vehicle_passport'])
  })
  it('anon holds no table or column privilege on any public relation', () => {
    const viaCatalog = alwaysLocalQuery<{ n: string }>(
      `select c.relname as n from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname = 'public' and c.relkind in ('r','v','m','p','f') and (has_table_privilege('anon', c.oid, 'select,insert,update,delete,truncate,references,trigger') or has_any_column_privilege('anon', c.oid, 'select,insert,update,references')) order by 1`,
    )
    assert.deepEqual(viaCatalog, [])
    const tables = alwaysLocalQuery<{ n: string }>(`select table_name as n from information_schema.table_privileges where grantee = 'anon' and table_schema = 'public'`)
    const cols = alwaysLocalQuery<{ n: string }>(`select table_name as n from information_schema.column_privileges where grantee = 'anon' and table_schema = 'public'`)
    assert.deepEqual(tables, [])
    assert.deepEqual(cols, [])
  })
  it('anon cannot read any public table through the Data API either', async () => {
    for (const t of ['vehicle_passports', 'vehicles', 'workshops', 'service_records', 'service_record_corrections', 'customers']) {
      const res = await anon.from(t).select('*').limit(1)
      assert.ok(res.error || (res.data ?? []).length === 0, `anon read of ${t}`)
    }
  })
  it('authenticated can call it', async () => {
    await withVehicles(async (track) => {
      const [v] = track(await mkVehicles([{}]))
      const [t] = await mkPassports([{ vehicle: v }])
      const rows = await call(t, users.owner.client)
      assert.equal(rows.length, 1)
      assert.equal(rows[0].workshop_name, 'Passport Function Test Workshop')
    })
  })
  it('no new table serves the public page: the public tables are exactly the expected set', () => {
    const tables = alwaysLocalQuery<{ n: string }>(`select table_name as n from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by 1`)
    assert.deepEqual(tables.map((t) => t.n), [...EXPECTED_TABLES].sort())
    const other = alwaysLocalQuery<{ n: string }>(`select c.relname as n from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname = 'public' and c.relkind in ('v','m')`)
    // current_consents is a view from Spec 1 (before the passport work); M4 adds no other view.
    assert.deepEqual(other.map((o) => o.n), ['current_consents'], 'no new view or materialised view')
  })
})

describe('what the function returns (Requirements 4.2, 5.1, 5.6 to 5.9, 6.6, 7.3, 8.4, 8.5, 8.8, 13.17)', () => {
  it('a valid passport with no records returns one row: null record columns, non-null vehicle columns', async () => {
    await withVehicles(async (track) => {
      const [v] = track(await mkVehicles([{ plate: 'DEM061AA', make: 'Demo', model: 'Saloon', year: 2014, fuel_type: 'petrol', body_type: 'saloon' }]))
      const [t] = await mkPassports([{ vehicle: v }])
      const rows = await call(t)
      assert.equal(rows.length, 1)
      const r = rows[0]
      for (const c of RECORD_COLUMNS) assert.equal((r as Row)[c], null, `${c} is null`)
      for (const c of COLUMNS.filter((c) => !RECORD_COLUMNS.includes(c))) assert.notEqual((r as Row)[c], null, `${c} is not null`)
      assert.equal(r.masked_plate, '*****1AA')
    })
  })

  it('the workshop number is the workshop\'s, never the customer\'s', async () => {
    await withVehicles(async (track) => {
      const [v] = track(await mkVehicles([{}]))
      const [t] = await mkPassports([{ vehicle: v }])
      await mkRecords(v, [{}])
      const rows = await call(t)
      assert.ok(rows.length >= 1)
      for (const r of rows) {
        assert.equal(r.workshop_whatsapp, WORKSHOP_PHONE)
        assert.ok(!JSON.stringify(r).includes(CUSTOMER_PHONE.slice(1)))
        assert.ok(!JSON.stringify(r).includes(CUSTOMER_WHATSAPP.slice(1)))
      }
    })
  })

  it('masks all but the last three characters', async () => {
    await withVehicles(async (track) => {
      const [v] = track(await mkVehicles([{ plate: 'LND123AB' }]))
      const [t] = await mkPassports([{ vehicle: v }])
      assert.equal((await call(t))[0].masked_plate, '*****3AB')
      for (const [plate, want] of [['AB', 'AB'], ['ABC', 'ABC'], ['ABCD', '*BCD'], ['', ''], [null, null]] as const) {
        must(await svc.from('vehicles').update({ plate_normalised: plate }).eq('id', v), 'plate update')
        assert.equal((await call(t))[0].masked_plate, want, `plate ${String(plate)}`)
      }
    })
  })

  it('record_reference is 8 uppercase hex characters equal to upper(left(md5(id::text), 8)), and the other record columns match the record', async () => {
    await withVehicles(async (track) => {
      const [v] = track(await mkVehicles([{}]))
      const [t] = await mkPassports([{ vehicle: v }])
      const [rec] = await mkRecords(v, [{}])
      const rows = await call(t)
      assert.equal(rows.length, 1)
      assert.match(rows[0].record_reference!, /^[0-9A-F]{8}$/)
      assert.equal(rows[0].record_reference, ref(rec.id))
      assert.equal(rows[0].service_date, rec.last_service_date)
      assert.equal(rows[0].service_type, rec.service_type)
      assert.equal(rows[0].service_mileage, rec.last_service_mileage)
      assert.equal(rows[0].next_due_date, rec.next_due_date)
      assert.equal(rows[0].next_due_mileage, rec.next_due_mileage)
      assert.equal(rows[0].service_interval_days, rec.service_interval_days)
      assert.equal(rows[0].corrected_on, null)
    })
  })

  it('records come newest service date first', async () => {
    await withVehicles(async (track) => {
      const [v] = track(await mkVehicles([{}]))
      const [t] = await mkPassports([{ vehicle: v }])
      await mkRecords(v, [
        { last_service_date: '2025-03-01', service_type: 'a' }, { last_service_date: '2025-09-01', service_type: 'b' },
        { last_service_date: '2024-12-31', service_type: 'c' }, { last_service_date: '2025-06-15', service_type: 'd' },
      ])
      const rows = await call(t)
      assert.deepEqual(rows.map((r) => r.service_date), ['2025-09-01', '2025-06-15', '2025-03-01', '2024-12-31'])
    })
  })

  it('replaced and withdrawn records are not returned; the replacement is, with corrected_on (Lagos date of the correction)', async () => {
    await withVehicles(async (track) => {
      const [v] = track(await mkVehicles([{}]))
      const [t] = await mkPassports([{ vehicle: v }])
      const [a, b, c] = await mkRecords(v, [{ service_type: 'to replace' }, { service_type: 'to withdraw' }, { service_type: 'untouched', last_service_date: '2025-01-10' }])
      const replacement = await correct(REPLACE(a.id))
      await correct({ p_record_id: b.id, p_reason: 'Entered by mistake', p_withdraw: true })
      assert.ok(replacement)
      // 23:30 UTC is already the next day in Lagos.
      must(await svc.from('service_record_corrections').update({ corrected_at: '2024-03-05T23:30:00Z' }).eq('record_id', a.id), 'set corrected_at')
      const rows = await call(t)
      const refs = rows.map((r) => r.record_reference)
      assert.deepEqual([...refs].sort(), [ref(replacement), ref(c.id)].sort())
      assert.ok(!refs.includes(ref(a.id)) && !refs.includes(ref(b.id)))
      const rep = rows.find((r) => r.record_reference === ref(replacement))!
      assert.equal(rep.corrected_on, '2024-03-06')
      assert.equal(rep.service_type, 'brake check')
      assert.equal(rows.find((r) => r.record_reference === ref(c.id))!.corrected_on, null)
    })
  })

  it('records that are not completed are not returned', async () => {
    await withVehicles(async (track) => {
      const [v] = track(await mkVehicles([{}]))
      const [t] = await mkPassports([{ vehicle: v }])
      const [ok] = await mkRecords(v, [{ service_type: 'done' }, { service_type: 's', status: 'scheduled' }, { service_type: 'p', status: 'in_progress' }, { service_type: 'x', status: 'cancelled' }])
      const rows = await call(t)
      assert.deepEqual(rows.map((r) => r.service_type), ['done'])
      assert.equal(rows[0].record_reference, ref(ok.id))
    })
  })

  it('record references differ for every record of one vehicle, even when the id prefixes are the same (D48)', async () => {
    await withVehicles(async (track) => {
      const [v] = track(await mkVehicles([{}]))
      const [t] = await mkPassports([{ vehicle: v }])
      // Fixed ids that share their first 8 characters, like the demo records (d4000000-...).
      const ids = ['d4000000-0000-4000-9000-0000000fe001', 'd4000000-0000-4000-9000-0000000fe002', 'd4000000-0000-4000-9000-0000000fe003']
      await mkRecords(v, ids.map((id, i) => ({ id, last_service_date: dateOf(10 + i), service_type: `type ${i}` })))
      const refs = (await call(t)).map((r) => r.record_reference)
      assert.equal(refs.length, 3)
      assert.equal(new Set(refs).size, 3, `references: ${refs.join(', ')}`)
      assert.deepEqual([...refs].sort(), ids.map(ref).sort())
    })
  })
  it('an inactive passport and malformed tokens return zero rows and no error', async () => {
    await withVehicles(async (track) => {
      const [v] = track(await mkVehicles([{}]))
      const [t] = await mkPassports([{ vehicle: v, active: false }])
      for (const bad of [t, 'x', '', t.toUpperCase(), `${t}0`, t.slice(1), "' or true --", `${t}\n`]) {
        const res = await anon.rpc('get_vehicle_passport', { p_token: bad })
        assert.equal(res.error, null, `no error for ${JSON.stringify(bad)}`)
        assert.deepEqual(res.data ?? [], [])
      }
    })
  })
})

describe('last_updated moves (Requirement 7.3)', () => {
  it('on create, on a new record, on a correction, and on a re-issue', async () => {
    await withVehicles(async (track) => {
      const [v, v2] = track(await mkVehicles([{}, {}]))
      const [t, t2] = await mkPassports([{ vehicle: v }, { vehicle: v2 }])
      const todayBefore = lagosToday()
      // On create: issued_at is the time of creation (now).
      const created = (await call(t))[0].last_updated
      assert.ok([todayBefore, lagosToday()].includes(created!), `created: ${created}`)
      // Control the clock: issue time late in the evening UTC is already the next Lagos day.
      must(await svc.from('vehicle_passports').update({ issued_at: '2024-01-10T23:30:00Z' }).eq('vehicle_id', v), 'issued_at')
      assert.equal((await call(t))[0].last_updated, '2024-01-11')
      // A record recorded later moves it (recorded_at set at insert time, since the lock freezes it afterwards).
      await mkRecords(v, [{ recorded_at: '2024-02-01T10:00:00Z', service_type: 'old visit' }])
      assert.equal((await call(t))[0].last_updated, '2024-02-01')
      // A record whose original was later withdrawn does not count; the correction time does.
      const [w] = await mkRecords(v, [{ recorded_at: '2024-02-15T10:00:00Z', service_type: 'to withdraw' }])
      assert.equal((await call(t)).length, 2)
      await correct({ p_record_id: w.id, p_reason: 'Entered by mistake', p_withdraw: true })
      const afterCorrection = (await call(t))[0].last_updated
      assert.ok([todayBefore, lagosToday()].includes(afterCorrection!), `correction moves it to now: ${afterCorrection}`)
      must(await svc.from('service_record_corrections').update({ corrected_at: '2024-03-05T08:00:00Z' }).eq('record_id', w.id), 'corrected_at')
      assert.equal((await call(t))[0].last_updated, '2024-03-05')
      // A new record through record_service (recorded_at = now) moves it to today.
      const rs = await users.owner.client.rpc('record_service', { p_workshop_id: workshop, p_vehicle_id: v, p_service_type: 'oil change', p_last_service_date: '2025-09-01', p_last_service_mileage: 61000 })
      assert.equal(rs.error, null, rs.error?.message)
      const afterRecord = (await call(t))[0].last_updated
      assert.ok([todayBefore, lagosToday()].includes(afterRecord!), `record moves it to now: ${afterRecord}`)
      // Re-issue: a second vehicle whose passport is old moves to today.
      must(await svc.from('vehicle_passports').update({ issued_at: '2024-01-10T12:00:00Z' }).eq('vehicle_id', v2), 'issued_at 2')
      assert.equal((await call(t2))[0].last_updated, '2024-01-10')
      const re = await users.owner.client.rpc('reissue_vehicle_passport', { p_vehicle_id: v2 })
      assert.equal(re.error, null, re.error?.message)
      const afterReissue = (await call(re.data as unknown as string))[0].last_updated
      assert.ok([todayBefore, lagosToday()].includes(afterReissue!), `re-issue moves it to now: ${afterReissue}`)
    })
  })
})

// ---------------------------------------------------------------- Properties

const alnum = fc.stringMatching(/^[a-z0-9]{0,12}$/)
let uniq = 0

describe('Property 2', () => {
  it('Feature: service-passport, Property 2: Passport output never contains Never_Public_Data', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.record({
          name: alnum, email: alnum, address: alnum, vin: alnum, tech: alnum, notes: alnum, part1: alnum, part2: alnum,
          invoice: alnum, reason: alnum, labour: fc.integer({ min: 0, max: 999_999 }), total: fc.integer({ min: 0, max: 999_999 }),
          plate: fc.stringMatching(/^[A-Z0-9]{4,10}$/), phoneTail: fc.stringMatching(/^[0-9]{9}$/),
        }),
        async (g) => {
          const p = `zq${++uniq}`
          const phone = `+990${g.phoneTail}`
          const custRow = must(await svc.from('customers').insert({
            workshop_id: workshop, full_name: `${p}name ${g.name}`, phone_e164: phone, whatsapp_e164: phone,
            email: `${p}${g.email}@example.com`, address: `${p}address ${g.address}`, notes: `${p}cnotes ${g.notes}`,
          }).select('id').single(), 'customer insert') as { id: string }
          await withVehicles(async (track) => {
            const [v] = track(await mkVehicles([{ plate: g.plate, vin: `${p}vin${g.vin}`, customer: custRow.id }]))
            const [t] = await mkPassports([{ vehicle: v }])
            const priv = { technician: `${p}tech ${g.tech}`, notes: `${p}notes ${g.notes}`, parts_used: [`${p}part ${g.part1}`, `${p}part ${g.part2}`] }
            const [r1, r2] = await mkRecords(v, [{ ...priv, service_type: 'oil change' }, { ...priv, service_type: 'tyre check', last_service_date: '2025-02-02' }])
            const cost = { labour: 9_000_000 + g.labour, total: 9_000_000 + g.total, invoice: `${p}inv${g.invoice}` }
            for (const r of [r1, r2]) {
              must(await svc.from('service_costs').insert({ workshop_id: workshop, service_record_id: r.id, labour_cost: cost.labour, total_cost: cost.total, invoice_reference: cost.invoice }), 'cost insert')
            }
            const reason = `${p}reason ${g.reason}`
            const replacement = await correct(REPLACE(r2.id, { p_reason: reason }))
            const rows = await call(t)
            assert.equal(rows.length, 2, 'the page has two records, so the check is not vacuous')
            assert.ok(rows.some((r) => r.record_reference === ref(replacement!)))
            const blob = JSON.stringify(rows).toLowerCase()
            const needles = [
              `${p}name ${g.name}`, phone, phone.slice(1), `${p}${g.email}@example.com`, `${p}address ${g.address}`, `${p}cnotes ${g.notes}`,
              `${p}vin${g.vin}`, priv.technician, priv.notes, priv.parts_used[0], priv.parts_used[1], cost.invoice, String(cost.labour), String(cost.total),
              reason, v, workshop, custRow.id, r1.id, r2.id, t,
            ]
            for (const n of needles) {
              assert.ok(n.length >= 4)
              assert.ok(!blob.includes(n.toLowerCase()), `output contains ${n}`)
            }
            for (const row of rows) {
              for (const val of Object.values(row)) assert.notEqual(val, g.plate, 'the full plate is never returned')
              assert.notEqual(row.masked_plate, g.plate)
              assert.equal(row.masked_plate, maskPlate(g.plate))
            }
          }, [custRow.id])
        },
      ),
      { numRuns: 100 },
    )
  })
})

describe('Property 3', () => {
  it('Feature: service-passport, Property 3: Masked plate', async () => {
    await withVehicles(async (track) => {
      const [v] = track(await mkVehicles([{}]))
      const [t] = await mkPassports([{ vehicle: v }])
      await fc.assert(
        fc.asyncProperty(fc.option(fc.stringMatching(/^[A-Z0-9]{0,12}$/), { nil: null, freq: 8 }), async (plate) => {
          must(await svc.from('vehicles').update({ plate_normalised: plate }).eq('id', v), 'plate update')
          const rows = await call(t)
          assert.equal(rows.length, 1)
          const got = rows[0].masked_plate
          if (plate === null) return assert.equal(got, null)
          assert.equal(got, maskPlate(plate))
          if (plate.length > 3) {
            assert.notEqual(got, plate)
            assert.equal(got, '*'.repeat(plate.length - 3) + plate.slice(-3))
          } else assert.equal(got, plate)
        }),
        { numRuns: 100 },
      )
    })
  })
})

describe('Property 4', () => {
  it('Feature: service-passport, Property 4: Every invalid token gives the same empty result', async () => {
    await withVehicles(async (track) => {
      const [vActive, vInactive, vReissued] = track(await mkVehicles([{}, {}, {}]))
      const [active, inactive, oldBefore] = await mkPassports([{ vehicle: vActive }, { vehicle: vInactive, active: false }, { vehicle: vReissued }])
      await mkRecords(vActive, [{}])
      const re = await users.owner.client.rpc('reissue_vehicle_passport', { p_vehicle_id: vReissued })
      assert.equal(re.error, null, re.error?.message)
      const fresh = re.data as unknown as string
      assert.equal((await call(active)).length, 1, 'sanity: the active token works')
      assert.equal((await call(fresh)).length, 1, 'sanity: the fresh token works')
      const isValidShape = (s: string) => /^[0-9a-f]{32}$/.test(s)
      const hex32 = fc.stringMatching(/^[0-9a-f]{32}$/).filter((s) => s !== active && s !== fresh)
      const wrongLength = fc.oneof(fc.stringMatching(/^[0-9a-f]{0,31}$/), fc.stringMatching(/^[0-9a-f]{33,40}$/))
      const upper = fc.constantFrom(active.toUpperCase(), fresh.toUpperCase(), active.slice(1), active.slice(0, 31), `${active}0`, `${active}a`, `${active}\n`, ` ${active}`, `${active} `, `${active.slice(0, 31)}g`, `${active.slice(0, 31)}-`)
      const sqlish = fc.constantFrom("' or '1'='1", "'; drop table vehicles; --", '%', '_', '%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%%', '" or ""="', '\\', 'null', '0'.repeat(32).replace(/0/g, '_'))
      const nonHex = fc.stringMatching(/^[g-z]{32}$/)
      const any = fc.string({ maxLength: 50 }).filter((s) => !isValidShape(s))
      const token = fc.oneof(
        hex32, fc.constant(inactive), fc.constant(oldBefore), wrongLength, upper, sqlish, nonHex, any, fc.constant(''),
      ).filter((s) => s !== active && s !== fresh)
      let reference: string | undefined
      await fc.assert(
        fc.asyncProperty(token, async (tok) => {
          const res = await anon.rpc('get_vehicle_passport', { p_token: tok })
          assert.equal(res.error, null, `no error for ${JSON.stringify(tok)}`)
          const shape = JSON.stringify({ data: res.data ?? [], error: res.error })
          reference ??= shape
          assert.equal(shape, reference, 'identical to every other invalid result')
          assert.deepEqual(res.data ?? [], [])
        }),
        { numRuns: 100 },
      )
    })
  })
})

describe('Property 5', () => {
  it('Feature: service-passport, Property 5: A token returns only its own vehicle', async () => {
    const spec = fc.record({ make: alnum, model: alnum, plate: fc.stringMatching(/^[A-Z0-9]{4,9}$/), n: fc.integer({ min: 0, max: 3 }), days: fc.array(fc.integer({ min: 0, max: 1500 }), { minLength: 3, maxLength: 3 }) })
    await fc.assert(
      fc.asyncProperty(spec, spec, async (a, b) => {
        await withVehicles(async (track) => {
          const [va, vb] = track(await mkVehicles([
            { make: `Ma${a.make}`, model: `Mo${a.model}`, plate: a.plate }, { make: `Mb${b.make}`, model: `Mo${b.model}`, plate: b.plate },
          ]))
          const [ta, tb] = await mkPassports([{ vehicle: va }, { vehicle: vb }])
          const ra = await mkRecords(va, a.days.slice(0, a.n).map((d, i) => ({ last_service_date: dateOf(d), service_type: `a${i}` })))
          const rb = await mkRecords(vb, b.days.slice(0, b.n).map((d, i) => ({ last_service_date: dateOf(d), service_type: `b${i}` })))
          for (const [tok, own, recs, other] of [[ta, a, ra, rb], [tb, b, rb, ra]] as const) {
            const rows = await call(tok)
            assert.ok(rows.length >= 1)
            for (const r of rows) {
              assert.equal(r.make, `M${tok === ta ? 'a' : 'b'}${own.make}`)
              assert.equal(r.model, `Mo${own.model}`)
              assert.equal(r.masked_plate, maskPlate(own.plate))
            }
            const got = rows.map((r) => r.record_reference).filter((x) => x !== null).sort()
            assert.deepEqual(got, recs.map((r) => ref(r.id)).sort())
            for (const o of other) assert.ok(!got.includes(ref(o.id)))
          }
        })
      }),
      { numRuns: 100 },
    )
  })
})

describe('Property 6', () => {
  it('Feature: service-passport, Property 6: Only completed, current records, newest first', async () => {
    const rec = fc.record({
      status: fc.constantFrom('completed', 'completed', 'completed', 'scheduled', 'in_progress', 'cancelled'),
      day: fc.integer({ min: 0, max: 1500 }), newDay: fc.integer({ min: 0, max: 1500 }),
      kind: fc.constantFrom('none', 'replace', 'withdraw', 'replace_then_withdraw'),
    })
    await fc.assert(
      fc.asyncProperty(fc.array(rec, { minLength: 0, maxLength: 7 }), async (list) => {
        await withVehicles(async (track) => {
          const [v] = track(await mkVehicles([{}]))
          const [t] = await mkPassports([{ vehicle: v }])
          const made = await mkRecords(v, list.map((r, i) => ({ status: r.status, last_service_date: dateOf(r.day), service_type: `t${i}` })))
          const expected: Array<{ ref: string; date: string }> = []
          for (const [i, r] of list.entries()) {
            const row = made.find((m) => m.service_type === `t${i}`)!
            if (r.status !== 'completed') continue
            if (r.kind === 'none') expected.push({ ref: ref(row.id), date: dateOf(r.day) })
            else if (r.kind === 'withdraw') await correct({ p_record_id: row.id, p_reason: 'Entered by mistake', p_withdraw: true })
            else {
              const rep = await correct(REPLACE(row.id, { p_service_type: `r${i}`, p_last_service_date: dateOf(r.newDay) }))
              if (r.kind === 'replace') expected.push({ ref: ref(rep!), date: dateOf(r.newDay) })
              else await correct({ p_record_id: rep!, p_reason: 'Entered by mistake', p_withdraw: true })
            }
          }
          const rows = await call(t)
          const got = rows.filter((r) => r.record_reference !== null)
          assert.deepEqual(got.map((r) => r.record_reference).sort(), expected.map((e) => e.ref).sort())
          const dates = got.map((r) => r.service_date!)
          for (let i = 1; i < dates.length; i++) assert.ok(dates[i - 1] >= dates[i], `newest first: ${dates.join(',')}`)
          assert.deepEqual(dates, expected.map((e) => e.date).sort().reverse())
          if (expected.length === 0) assert.equal(rows.length, 1, 'a passport with no current records still returns one row')
        })
      }),
      { numRuns: 100 },
    )
  })
})

describe('Property 9', () => {
  it('Feature: service-passport, Property 9: Last updated is the latest date', async () => {
    const lo = Date.UTC(2020, 0, 1) / 1000
    const hi = Date.UTC(2036, 0, 1) / 1000
    // Mix of arbitrary instants and instants within an hour of Lagos midnight (23:00 UTC).
    const time = fc.oneof(
      fc.integer({ min: lo, max: hi }).map((s) => s * 1000),
      fc.tuple(fc.integer({ min: 0, max: 5000 }), fc.integer({ min: 22 * 60 + 30, max: 23 * 60 + 30 })).map(([d, m]) => Date.UTC(2020, 0, 1) + d * 86_400_000 + m * 60_000),
    )
    const iso = (ms: number) => new Date(ms).toISOString()
    await fc.assert(
      fc.asyncProperty(
        fc.record({
          issued: time, current: fc.array(time, { maxLength: 3 }), decoys: fc.array(time, { maxLength: 2 }),
          withdrawn: fc.array(fc.record({ rec: time, corr: time }), { maxLength: 2 }),
        }),
        async (g) => {
          await withVehicles(async (track) => {
            const [v] = track(await mkVehicles([{}]))
            const [t] = await mkPassports([{ vehicle: v, issued_at: iso(g.issued) }])
            const made = await mkRecords(v, [
              ...g.current.map((ms, i) => ({ recorded_at: iso(ms), service_type: `c${i}` })),
              ...g.decoys.map((ms, i) => ({ recorded_at: iso(ms), service_type: `d${i}`, status: i % 2 ? 'scheduled' : 'cancelled' })),
              ...g.withdrawn.map((w, i) => ({ recorded_at: iso(w.rec), service_type: `w${i}` })),
            ])
            for (const [i, w] of g.withdrawn.entries()) {
              const row = made.find((m) => m.service_type === `w${i}`)!
              await correct({ p_record_id: row.id, p_reason: 'Entered by mistake', p_withdraw: true })
              must(await svc.from('service_record_corrections').update({ corrected_at: iso(w.corr) }).eq('record_id', row.id), 'corrected_at')
            }
            const latest = Math.max(g.issued, ...g.current, ...g.withdrawn.map((w) => w.corr))
            const rows = await call(t)
            assert.ok(rows.length >= 1)
            for (const r of rows) assert.equal(r.last_updated, lagosDate(latest), `latest ${iso(latest)}`)
            assert.equal(rows.filter((r) => r.record_reference !== null).length, g.current.length)
          })
        },
      ),
      { numRuns: 100 },
    )
  })
})

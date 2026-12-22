// reply-capture-ai task 20.1: the reply data layer (src/replies.ts) and the Pit Wall reads that
// carry replies and voided readings. Most checks use small fake clients, so a failure can be made
// to happen on purpose; the last group runs the same code against the local stack.
import { readFileSync } from 'node:fs'
import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { buildPitWall, type PitWallInput, type ReplyRow } from '../src/lib/pitWall.ts'
import { mileageAccuracy } from '../src/lib/workshopHealth.ts'
import { getLatestMileage } from '../src/serviceRecords.ts'
import { loadPitWall, PIT_WALL_READS, type PitWallClient } from '../src/pitWall.ts'
import {
  AI_CAP_REACHED, AI_UNAVAILABLE, AI_UNREACHABLE, ALREADY_SORTED, CALL_DONE_FAILED, CAPTURE_FAILED, CONFIRM_FAILED,
  captureReply, confirmReply, EMPTY_REPLY, markCallDone, MILEAGE_NOT_SAVED, mileageOutcome, NOT_ALLOWED, REPLY_NOT_FOUND,
  SIGNED_OUT, sortReply, TOO_LONG_REPLY,
} from '../src/replies.ts'
import {
  Cleanup, makeCustomer, makeReminder, makeServiceRecord, makeVehicle, makeWorkshop, serviceClient, signUpUser, type TestUser,
} from './helpers.ts'

const DAY = 86_400_000
const NOW = new Date('2026-12-15T10:00:00Z')
const ago = (d: number) => new Date(NOW.getTime() - d * DAY).toISOString()
const RAW = 'PGRST301 duplicate key value violates unique constraint at db.internal:5432 (secret-token-123)'

// ---- fakes ----
const authWith = (token: string | null) => ({
  auth: { getSession: async () => ({ data: { session: token ? { access_token: token } : null } }) },
}) as never
const jsonResponse = (status: number, body: unknown) => ({ status, json: async () => body }) as unknown as Response
const fetchReturning = (status: number, body: unknown): typeof fetch => (async () => jsonResponse(status, body)) as unknown as typeof fetch
const rpcReturning = (data: unknown, error: { message: string } | null = null) => ({ rpc: async () => ({ data, error }) }) as never

/** A client that fails the test if anything is asked of it. */
function untouchable(): { client: never; calls: () => number } {
  let n = 0
  const trip = () => { n++; throw new Error('must not be called') }
  const client = { from: trip, rpc: trip, auth: { getSession: trip } }
  return { client: client as never, calls: () => n }
}

const noRawText = (text: string) => {
  for (const banned of ['PGRST', 'duplicate key', 'secret-token', '5432', 'Error:', ' at ', 'stack', 'undefined', '[object']) {
    assert.equal(text.includes(banned), false, `"${text}" must not contain ${banned}`)
  }
}

describe('captureReply', () => {
  it('stores the text unchanged and returns the new id', async () => {
    let inserted: unknown
    const client = {
      from: () => ({ insert: (row: unknown) => { inserted = row; return { select: () => ({ single: async () => ({ data: { id: 'r-1' }, error: null }) }) } } }),
    } as never
    const res = await captureReply(client, 'service_adviser', { workshopId: 'w', reminderId: 'rem', text: '  Oga, 148k now  ', method: 'paste' })
    assert.deepEqual(res, { ok: true, replyId: 'r-1' })
    assert.deepEqual(inserted, { workshop_id: 'w', reminder_id: 'rem', reply_text: '  Oga, 148k now  ', capture_method: 'paste' })
  })

  it('refuses empty and over-long text with the specified sentences and makes no request', async () => {
    const t = untouchable()
    assert.deepEqual(await captureReply(t.client, 'owner', { workshopId: 'w', reminderId: 'r', text: '   ', method: 'paste' }), { ok: false, message: EMPTY_REPLY })
    assert.deepEqual(await captureReply(t.client, 'owner', { workshopId: 'w', reminderId: 'r', text: 'a'.repeat(1001), method: 'paste' }), { ok: false, message: TOO_LONG_REPLY })
    assert.equal(t.calls(), 0)
  })

  it('turns a database error or a thrown error into one friendly sentence', async () => {
    const failing = { from: () => ({ insert: () => ({ select: () => ({ single: async () => ({ data: null, error: { message: RAW } }) }) }) }) } as never
    const throwing = { from: () => { throw new Error(RAW) } } as never
    for (const client of [failing, throwing]) {
      const res = await captureReply(client, 'manager', { workshopId: 'w', reminderId: 'r', text: 'hello', method: 'share' })
      assert.deepEqual(res, { ok: false, message: CAPTURE_FAILED })
    }
  })
})

describe('sortReply: every status maps to a friendly message', () => {
  const sorted = { category: 'book', confidence: 0.9, key_words: ['come'], mileage_km: 148000 }
  const run = (status: number, body: unknown) => sortReply(authWith('tok'), 'owner', 'reply-1', { fetchFn: fetchReturning(status, body) })

  it('200 sorted returns the result', async () => {
    assert.deepEqual(await run(200, { status: 'sorted', result: sorted }), { kind: 'sorted', result: sorted })
  })
  it('200 cap_reached, 200 unavailable, 500, 401, 404 and 409', async () => {
    assert.deepEqual(await run(200, { status: 'cap_reached' }), { kind: 'cap_reached', message: AI_CAP_REACHED })
    assert.deepEqual(await run(200, { status: 'unavailable' }), { kind: 'unavailable', message: AI_UNAVAILABLE })
    assert.deepEqual(await run(500, { code: 'ai_not_configured' }), { kind: 'unavailable', message: AI_UNAVAILABLE })
    assert.deepEqual(await run(401, { code: 'not_signed_in' }), { kind: 'signed_out', message: SIGNED_OUT })
    assert.deepEqual(await run(404, { code: 'reply_not_found' }), { kind: 'not_found', message: REPLY_NOT_FOUND })
    assert.deepEqual(await run(409, { code: 'already_sorted' }), { kind: 'already_sorted', message: ALREADY_SORTED })
  })
  it('an unknown status, a network failure and an unreadable body say the AI could not be reached or read', async () => {
    assert.deepEqual(await run(502, 'Bad gateway'), { kind: 'unavailable', message: AI_UNREACHABLE })
    const down = (async () => { throw new Error(RAW) }) as unknown as typeof fetch
    assert.deepEqual(await sortReply(authWith('tok'), 'owner', 'r', { fetchFn: down }), { kind: 'unavailable', message: AI_UNREACHABLE })
    const notJson = (async () => ({ status: 200, json: async () => { throw new Error(RAW) } })) as unknown as typeof fetch
    assert.deepEqual(await sortReply(authWith('tok'), 'owner', 'r', { fetchFn: notJson }), { kind: 'unavailable', message: AI_UNAVAILABLE })
  })
  it('a sorted body with a malformed result is treated as unavailable', async () => {
    for (const result of [null, { category: 'refund', confidence: 0.9, key_words: [], mileage_km: null }, { category: 'book', confidence: 3, key_words: [], mileage_km: null }, { category: 'book', confidence: 0.5, key_words: [1], mileage_km: null }]) {
      assert.deepEqual(await run(200, { status: 'sorted', result }), { kind: 'unavailable', message: AI_UNAVAILABLE })
    }
  })
  it('no outcome message holds raw error text, and a server body never leaks into one', async () => {
    const bodies: [number, unknown][] = [[200, { status: 'unavailable', message: RAW }], [500, { code: RAW }], [404, { error: RAW }], [409, RAW], [401, { stack: RAW }], [503, RAW]]
    for (const [status, body] of bodies) {
      const out = await run(status, body)
      if (out.kind !== 'sorted') noRawText(out.message)
    }
  })
  it('sends only the reply id, with the user token as a bearer, to the sorting route', async () => {
    let seen: { url: string; init: RequestInit } | undefined
    const spy = (async (url: string, init: RequestInit) => { seen = { url, init }; return jsonResponse(200, { status: 'cap_reached' }) }) as unknown as typeof fetch
    await sortReply(authWith('user-token'), 'service_adviser', 'reply-9', { fetchFn: spy })
    assert.equal(seen?.url, '/api/replies/sort')
    assert.equal(seen?.init.method, 'POST')
    assert.equal((seen?.init.headers as Record<string, string>).authorization, 'Bearer user-token')
    assert.deepEqual(JSON.parse(seen?.init.body as string), { reply_id: 'reply-9' })
  })
  it('with no session it asks nothing of the server', async () => {
    let called = false
    const spy = (async () => { called = true; return jsonResponse(200, {}) }) as unknown as typeof fetch
    assert.deepEqual(await sortReply(authWith(null), 'owner', 'r', { fetchFn: spy }), { kind: 'signed_out', message: SIGNED_OUT })
    assert.equal(called, false)
  })
})

describe('confirmReply: maps the database result and errors', () => {
  it('no mileage asked: mileage none', async () => {
    assert.deepEqual(await confirmReply(rpcReturning({ mileage: 'none', previous_reading_km: null }), 'owner', 'r', 'other', null), { ok: true, mileage: { kind: 'none' } })
  })
  it('saved: "Mileage saved: 48,000 km."', async () => {
    const res = await confirmReply(rpcReturning({ mileage: 'saved', previous_reading_km: null }), 'owner', 'r', 'book', 48000)
    assert.deepEqual(res, { ok: true, mileage: { kind: 'saved', km: 48000, message: 'Mileage saved: 48,000 km.' } })
  })
  it('refused: lower than previous names the last reading; the decision note is attached', () => {
    const out = mileageOutcome({ mileage: 'refused:reading_lower_than_previous', previous_reading_km: 52400 }, 40000)
    assert.equal(out.kind, 'refused')
    if (out.kind === 'refused') {
      assert.equal(out.message, 'This mileage is lower than the last reading of 52,400 km. Check the figure, or ask an owner or manager to correct the earlier reading.')
      assert.equal(out.note, MILEAGE_NOT_SAVED)
    }
  })
  it('refused: rate and range codes use the reading wording', () => {
    const rate = mileageOutcome({ mileage: 'refused:reading_rate_implausible', previous_reading_km: 10000 }, 900000)
    const range = mileageOutcome({ mileage: 'refused:reading_out_of_range', previous_reading_km: null }, 2000000)
    assert.match((rate as { message: string }).message, /more than 1,000 km a day above the last reading of 10,000 km/)
    assert.match((range as { message: string }).message, /whole number from 0 to 1,500,000 km/)
  })
  it('an unknown or malformed mileage result still says only the mileage was not saved', () => {
    for (const data of [{ mileage: 'refused:something_new' }, { mileage: 7 }, null, 'not json']) {
      const out = mileageOutcome(data, 50000)
      assert.equal(out.kind, 'refused')
      noRawText((out as { message: string }).message)
    }
  })
  it('already confirmed, missing reply and any other failure become friendly sentences', async () => {
    const r = (message: string) => confirmReply(rpcReturning(null, { message }), 'owner', 'r', 'book', null)
    assert.deepEqual(await r('reply_already_confirmed'), { ok: false, reason: 'already_sorted', message: ALREADY_SORTED })
    assert.deepEqual(await r('reply_not_found'), { ok: false, reason: 'not_found', message: REPLY_NOT_FOUND })
    assert.deepEqual(await r(RAW), { ok: false, reason: 'failed', message: CONFIRM_FAILED })
    const throwing = { rpc: async () => { throw new Error(RAW) } } as never
    assert.deepEqual(await confirmReply(throwing, 'owner', 'r', 'book', null), { ok: false, reason: 'failed', message: CONFIRM_FAILED })
  })
  it('calls the confirm_reply function with the three named arguments', async () => {
    let seen: unknown[] = []
    const client = { rpc: async (...args: unknown[]) => { seen = args; return { data: { mileage: 'none', previous_reading_km: null }, error: null } } } as never
    await confirmReply(client, 'manager', 'reply-3', 'stop', 123)
    assert.deepEqual(seen, ['confirm_reply', { p_reply_id: 'reply-3', p_final_category: 'stop', p_mileage_km: 123 }])
  })
})

describe('markCallDone', () => {
  it('clears the flag on one reply', async () => {
    let patch: unknown
    const client = { from: () => ({ update: (v: unknown) => { patch = v; return { eq: () => ({ select: async () => ({ data: [{ id: 'r' }], error: null }) }) } } }) } as never
    assert.deepEqual(await markCallDone(client, 'owner', 'r'), { ok: true })
    assert.deepEqual(patch, { needs_callback: false })
  })
  it('an error or no matching row is one friendly sentence', async () => {
    const mk = (data: unknown, error: unknown) => ({ from: () => ({ update: () => ({ eq: () => ({ select: async () => ({ data, error }) }) }) }) }) as never
    assert.deepEqual(await markCallDone(mk(null, { message: RAW }), 'owner', 'r'), { ok: false, message: CALL_DONE_FAILED })
    assert.deepEqual(await markCallDone(mk([], null), 'owner', 'r'), { ok: false, message: CALL_DONE_FAILED })
  })
})

describe('a mechanic never reaches replies', () => {
  it('every reply function returns "not allowed" with no request for a mechanic or no role', async () => {
    for (const role of ['mechanic', null] as const) {
      const t = untouchable()
      assert.deepEqual(await captureReply(t.client, role, { workshopId: 'w', reminderId: 'r', text: 'hi', method: 'paste' }), { ok: false, message: NOT_ALLOWED })
      const sorted = await sortReply(t.client, role, 'r')
      assert.equal(sorted.kind, 'not_allowed')
      const confirmed = await confirmReply(t.client, role, 'r', 'book', null)
      assert.equal(confirmed.ok, false)
      assert.deepEqual(await markCallDone(t.client, role, 'r'), { ok: false, message: NOT_ALLOWED })
      assert.equal(t.calls(), 0)
    }
  })
  it('loadPitWall asks for no table at all for a mechanic, so replies are never requested', async () => {
    const t = untouchable()
    assert.deepEqual(await loadPitWall(t.client as unknown as PitWallClient, 'w', 'mechanic'), { kind: 'not_allowed' })
    assert.equal(t.calls(), 0)
  })
  it('the mechanic source file never names customer_replies', () => {
    const src = readFileSync(new URL('../src/mechanicView.ts', import.meta.url), 'utf8')
    assert.equal(src.includes('customer_replies'), false)
  })
})

describe('voided readings change nothing downstream', () => {
  const base = (): PitWallInput => ({
    reminders: [{ id: 'rem', vehicle_id: 'v', service_record_id: 'sr', trigger: 'mileage', lead_days: 7, due_on: null, status: 'queued', outcome: 'pending', sent_at: null, channel: null, booked_for: null, created_at: ago(5) }],
    serviceRecords: [{ id: 'sr', vehicle_id: 'v', status: 'completed', last_service_date: ago(60).slice(0, 10), next_due_date: null, next_due_mileage: 53000, service_type: 'Service' }],
    vehicles: [{ id: 'v', customer_id: 'c', model: 'Saloon', plate_normalised: 'DEMOAA', vehicle_use: 'private', km_per_day: 40, current_mileage: 50000 }],
    customers: [{ id: 'c', full_name: 'Test Customer', whatsapp_e164: '+2348000000160' }],
    consents: [{ customer_id: 'c', channel: 'whatsapp', status: 'given' }],
    readings: [{ vehicle_id: 'v', reading_km: 50000, read_at: ago(10), error_pct: 2 }],
    replyReminderIds: [],
  })

  it('a later voided reading leaves every figure of the row as it was', () => {
    const clean = buildPitWall(base(), NOW)
    const withVoided = base()
    withVoided.readings.push({ vehicle_id: 'v', reading_km: 90000, read_at: ago(1), error_pct: 80, voided_at: ago(0) })
    assert.deepEqual(buildPitWall(withVoided, NOW), clean)
    // Without the void flag the same reading would change the row, so the check above is meaningful.
    const unvoided = base()
    unvoided.readings.push({ vehicle_id: 'v', reading_km: 90000, read_at: ago(1), error_pct: 80 })
    assert.notEqual(buildPitWall(unvoided, NOW)[0].mileageKm, clean[0].mileageKm)
  })

  it('the accuracy figure ignores the error of a voided reading', () => {
    const rows = [1, 2, 3].map((e, i) => ({ read_at: ago(i + 1), error_pct: e }))
    const clean = mileageAccuracy(rows, NOW)
    const withVoided = mileageAccuracy([...rows, { read_at: ago(1), error_pct: 400, voided_at: ago(0) }], NOW)
    assert.deepEqual(withVoided, clean)
  })

  it('loadPitWall hands on only active readings, and reads voided_at to know which', async () => {
    assert.match(PIT_WALL_READS.odometer_readings, /\bvoided_at\b/)
    const tables: Record<string, Record<string, unknown>[]> = {
      reminders: [], service_records: [], vehicles: [], customers: [], current_consents: [], customer_replies: [],
      odometer_readings: [
        { id: '1', vehicle_id: 'v', reading_km: 1000, read_at: ago(5), error_pct: null, voided_at: null },
        { id: '2', vehicle_id: 'v', reading_km: 9999, read_at: ago(1), error_pct: 50, voided_at: ago(0) },
      ],
    }
    const client = { from: (t: string) => {
      const q: Record<string, unknown> = {}
      q.select = () => q; q.eq = () => q; q.order = () => q
      q.range = async () => ({ data: tables[t], error: null })
      return q
    } } as unknown as PitWallClient
    const res = await loadPitWall(client, 'w', 'owner')
    assert.equal(res.kind, 'ok')
    if (res.kind === 'ok') assert.deepEqual(res.input.readings.map((r) => r.reading_km), [1000])
  })

  it('getLatestMileage skips a voided reading and falls back when none is active', async () => {
    const mk = (rows: unknown[]) => ({ from: () => {
      const q: Record<string, unknown> = {}
      q.select = () => q; q.eq = () => q
      q.order = async () => ({ data: rows, error: null })
      return q
    } }) as never
    const rows = [
      { reading_km: 9999, read_at: ago(0), voided_at: ago(0) },
      { reading_km: 5000, read_at: ago(3), voided_at: null },
    ]
    assert.equal(await getLatestMileage(mk(rows), 'v', 1), 5000)
    assert.equal(await getLatestMileage(mk([rows[0]]), 'v', 1234), 1234)
  })
})

describe('Queue_Row reply facts', () => {
  const reply = (over: Partial<ReplyRow>): ReplyRow => ({
    id: 'a', reminder_id: 'rem', reply_text: 'ok', created_at: ago(2), ai_category: null, ai_confidence: null, ai_key_words: null,
    ai_extracted_mileage: null, ai_model: null, final_category: null, needs_callback: false, ...over,
  })
  const input = (replies: ReplyRow[]): PitWallInput => ({
    reminders: [{ id: 'rem', vehicle_id: 'v', service_record_id: 'sr', trigger: 'date', lead_days: 7, due_on: ago(1).slice(0, 10), status: 'replied', outcome: 'pending', sent_at: ago(4), channel: 'whatsapp', booked_for: null, created_at: ago(5) }],
    serviceRecords: [{ id: 'sr', vehicle_id: 'v', status: 'completed', last_service_date: ago(90).slice(0, 10), next_due_date: ago(1).slice(0, 10), next_due_mileage: null, service_type: 'Service' }],
    vehicles: [{ id: 'v', customer_id: 'c', model: 'Saloon', plate_normalised: 'DEMOAA', vehicle_use: 'private', km_per_day: 40, current_mileage: null }],
    customers: [{ id: 'c', full_name: 'Test Customer', whatsapp_e164: '+2348000000161' }],
    consents: [], readings: [], replyReminderIds: replies.map((r) => r.reminder_id), replies,
  })

  it('a row with no reply has no newest reply and neither tag', () => {
    const [row] = buildPitWall(input([]), NOW)
    assert.equal(row.newestReply, null)
    assert.equal(row.needsCall, false)
    assert.equal(row.callbackReplyId, null)
    assert.equal(row.wantsAnotherDay, false)
  })
  it('the newest reply wins; "Wants another day" follows its confirmed category', () => {
    const [row] = buildPitWall(input([
      reply({ id: 'old', created_at: ago(3), final_category: 'book' }),
      reply({ id: 'new', created_at: ago(1), final_category: 'reschedule' }),
    ]), NOW)
    assert.equal(row.newestReply?.id, 'new')
    assert.equal(row.wantsAnotherDay, true)
  })
  it('an unconfirmed reschedule suggestion is not "Wants another day"', () => {
    const [row] = buildPitWall(input([reply({ ai_category: 'reschedule', ai_confidence: 0.9 })]), NOW)
    assert.equal(row.wantsAnotherDay, false)
  })
  it('"Needs a call" stays on when an older reply is flagged, and Call done targets the newest flagged reply', () => {
    const [row] = buildPitWall(input([
      reply({ id: 'flagged', created_at: ago(3), needs_callback: true }),
      reply({ id: 'later', created_at: ago(1), final_category: 'other' }),
    ]), NOW)
    assert.equal(row.newestReply?.id, 'later')
    assert.equal(row.needsCall, true)
    assert.equal(row.callbackReplyId, 'flagged')
  })
})

describe('against the local stack', () => {
  const cleanup = new Cleanup()
  const svc = serviceClient()
  let owner: TestUser
  let mechanic: TestUser
  let workshop: string
  let vehicle: string
  let reminder: string

  before(async () => {
    owner = await signUpUser('replies-data-owner')
    cleanup.trackUser(owner.id)
    mechanic = await signUpUser('replies-data-mechanic')
    cleanup.trackUser(mechanic.id)
    workshop = await makeWorkshop(owner, cleanup, 'Replies Data Test Workshop')
    const m = await svc.from('workshop_members').insert({ workshop_id: workshop, user_id: mechanic.id, role: 'mechanic' })
    assert.equal(m.error, null, m.error?.message)
    const customer = await makeCustomer(owner, cleanup, workshop, { full_name: 'Test Replier', whatsapp_e164: '+2348000000162' })
    const c = await svc.from('consents').insert({
      workshop_id: workshop, customer_id: customer, channel: 'whatsapp', purpose: 'service_reminders', status: 'given', captured_by: 'system', source: 'test-replies-data',
    })
    assert.equal(c.error, null, c.error?.message)
    vehicle = await makeVehicle(owner, cleanup, workshop, customer, { make: 'Demo', model: 'Saloon', plate_normalised: 'DEMREP' })
    const due = new Date(Date.now() + 3_600_000 - 10 * DAY).toISOString().slice(0, 10)
    const record = await makeServiceRecord(owner, cleanup, workshop, vehicle, { status: 'completed', last_service_date: due, service_interval_days: 90 })
    reminder = await makeReminder(cleanup, workshop, vehicle, record, { trigger: 'date', due_on: due, lead_days: 0, status: 'sent', channel: 'whatsapp', sent_at: new Date(Date.now() - 2 * DAY).toISOString() })
  })
  after(async () => { await cleanup.run() })

  const rowNow = async () => {
    const res = await loadPitWall(owner.client as PitWallClient, workshop, 'owner')
    assert.equal(res.kind, 'ok')
    return buildPitWall((res as Extract<typeof res, { kind: 'ok' }>).input, new Date()).find((r) => r.vehicleId === vehicle)
  }

  it('capture, read back on the row, confirm as reschedule, and the row says "Wants another day"', async () => {
    const stored = await captureReply(owner.client as never, 'owner', { workshopId: workshop, reminderId: reminder, text: 'Please can we move it to next week', method: 'paste' })
    assert.equal(stored.ok, true)
    const id = (stored as { replyId: string }).replyId
    let row = await rowNow()
    assert.equal(row?.newestReply?.id, id)
    assert.equal(row?.newestReply?.reply_text, 'Please can we move it to next week')
    assert.equal(row?.wantsAnotherDay, false)
    const done = await confirmReply(owner.client as never, 'owner', id, 'reschedule', null)
    assert.deepEqual(done, { ok: true, mileage: { kind: 'none' } })
    row = await rowNow()
    assert.equal(row?.wantsAnotherDay, true)
    assert.deepEqual(await confirmReply(owner.client as never, 'owner', id, 'book', null), { ok: false, reason: 'already_sorted', message: ALREADY_SORTED })
  })

  it('unhappy sets "Needs a call"; Call done clears it', async () => {
    const stored = await captureReply(owner.client as never, 'service_adviser', { workshopId: workshop, reminderId: reminder, text: 'I am not happy at all', method: 'paste' })
    const id = (stored as { replyId: string }).replyId
    assert.equal((await confirmReply(owner.client as never, 'owner', id, 'unhappy', null)).ok, true)
    let row = await rowNow()
    assert.equal(row?.needsCall, true)
    assert.equal(row?.callbackReplyId, id)
    assert.deepEqual(await markCallDone(owner.client as never, 'owner', id), { ok: true })
    row = await rowNow()
    assert.equal(row?.needsCall, false)
  })

  it('a refused mileage keeps the decision and gives the friendly message with the last reading', async () => {
    const r = await svc.from('odometer_readings').insert({ workshop_id: workshop, vehicle_id: vehicle, reading_km: 50000, source: 'staff', read_at: new Date(Date.now() - 20 * DAY).toISOString() })
    assert.equal(r.error, null, r.error?.message)
    const stored = await captureReply(owner.client as never, 'owner', { workshopId: workshop, reminderId: reminder, text: 'Car is at 40k', method: 'paste' })
    const id = (stored as { replyId: string }).replyId
    const res = await confirmReply(owner.client as never, 'owner', id, 'other', 40000)
    assert.equal(res.ok, true)
    if (res.ok && res.mileage.kind === 'refused') {
      assert.equal(res.mileage.code, 'reading_lower_than_previous')
      assert.match(res.mileage.message, /lower than the last reading of 50,000 km/)
    } else assert.fail('expected a refused mileage')
    const saved = await svc.from('customer_replies').select('final_category').eq('id', id).single()
    assert.equal((saved.data as { final_category: string }).final_category, 'other')
  })

  it('a voided latest reading does not move the row\'s mileage', async () => {
    const before = (await rowNow())?.mileageKm
    const bad = await svc.from('odometer_readings').insert({ workshop_id: workshop, vehicle_id: vehicle, reading_km: 50500, source: 'staff', read_at: new Date().toISOString() }).select('id').single()
    assert.equal(bad.error, null, bad.error?.message)
    assert.notEqual((await rowNow())?.mileageKm, before)
    const v = await owner.client.from('odometer_readings').update({ voided_at: new Date().toISOString(), voided_by: owner.id, void_reason: 'wrong figure' }).eq('id', (bad.data as { id: string }).id).select('id')
    assert.equal(v.error, null, v.error?.message)
    assert.equal((await rowNow())?.mileageKm, before)
  })

  it('a mechanic reads no replies with the Pit Wall\'s own reply query', async () => {
    const { data } = await (mechanic.client as PitWallClient).from('customer_replies').select(PIT_WALL_READS.customer_replies).eq('workshop_id', workshop)
    assert.equal((data ?? []).length, 0)
  })
})

// Task 10.1 (Spec 4b): integration tests for migration 2 (ai_usage, claim_ai_call, record_ai_result).
// Requirements: 3.8, 7.7, 9.1, 10.3, 10.4, 10.7, 10.12
import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  Cleanup, localQuery, makeCustomer, makeCustomerReply, makeReminder, makeServiceRecord, makeVehicle, makeWorkshop,
  serviceClient, signUpUser, type TestUser,
} from './helpers.ts'
import { lagosDay } from '../src/lib/aiCap.ts'

const svc = serviceClient()
const cleanup = new Cleanup()
let owner: TestUser
let mechanic: TestUser
let other: TestUser
let workshop: string
let otherWorkshop: string
let vehicle: string

async function newReply(extra: Record<string, unknown> = {}): Promise<string> {
  const rec = await makeServiceRecord(owner, cleanup, workshop, vehicle)
  const rem = await makeReminder(cleanup, workshop, vehicle, rec, { lead_days: 30, status: 'sent' })
  if (Object.keys(extra).length === 0) return makeCustomerReply(owner, cleanup, workshop, rem)
  // Pre-set fields (staff cannot) are written by service_role on insert.
  const ins = await svc
    .from('customer_replies')
    .insert({ workshop_id: workshop, reminder_id: rem, reply_text: 'Fictional reply', ...extra })
    .select('id')
    .single()
  assert.equal(ins.error, null, ins.error?.message)
  const id = (ins.data as { id: string }).id
  cleanup.trackCustomerReply(id)
  return id
}

async function replyRow(id: string) {
  const { data, error } = await svc.from('customer_replies').select('*').eq('id', id).single()
  assert.equal(error, null, error?.message)
  return data as Record<string, unknown>
}

const result = (id: string, over: Record<string, unknown> = {}) => ({
  p_reply_id: id, p_category: 'book', p_confidence: 0.9, p_key_words: ['book', 'tomorrow'],
  p_mileage: 48000, p_model: 'eu.amazon.nova-lite-v1:0', p_prompt_version: 'v1', p_latency_ms: 420, ...over,
})

before(async () => {
  owner = await signUpUser('owner-aiu')
  mechanic = await signUpUser('mechanic-aiu')
  other = await signUpUser('other-aiu')
  for (const u of [owner, mechanic, other]) cleanup.trackUser(u.id)
  workshop = await makeWorkshop(owner, cleanup)
  otherWorkshop = await makeWorkshop(other, cleanup)
  const { error } = await svc.from('workshop_members').insert({ workshop_id: workshop, user_id: mechanic.id, role: 'mechanic' })
  if (error) throw new Error(`membership setup failed: ${error.message}`)
  const customer = await makeCustomer(owner, cleanup, workshop)
  vehicle = await makeVehicle(owner, cleanup, workshop, customer)
})

after(async () => {
  // ai_usage has a foreign key to workshops, so its rows go before the workshops do.
  for (const id of [workshop, otherWorkshop]) if (id) await svc.from('ai_usage').delete().eq('workshop_id', id)
  await cleanup.run()
})

describe('migration 2: staff have no access', () => {
  it('staff (owner, mechanic, other workshop) cannot read or write ai_usage', async () => {
    await svc.rpc('claim_ai_call', { p_workshop_id: workshop, p_cap: 5 })
    for (const [who, client] of [['owner', owner.client], ['mechanic', mechanic.client], ['other', other.client]] as const) {
      const sel = await client.from('ai_usage').select('*')
      assert.ok(sel.error || (sel.data ?? []).length === 0, `${who} must not read ai_usage`)
      const ins = await client.from('ai_usage').insert({ workshop_id: workshop, ai_day: '2030-01-01', calls: 0 })
      assert.ok(ins.error, `${who} must not insert into ai_usage`)
      const upd = await client.from('ai_usage').update({ calls: 0 }).eq('workshop_id', workshop).select('*')
      assert.ok(upd.error || (upd.data ?? []).length === 0, `${who} must not update ai_usage`)
      const del = await client.from('ai_usage').delete().eq('workshop_id', workshop).select('*')
      assert.ok(del.error || (del.data ?? []).length === 0, `${who} must not delete from ai_usage`)
    }
    const rows = localQuery<{ calls: string }>(`select calls from public.ai_usage where workshop_id = '${workshop}'`)
    assert.ok(rows.length >= 1, 'the service_role claim must have been recorded')
  })

  it('staff cannot execute claim_ai_call or record_ai_result', async () => {
    const id = await newReply()
    for (const [who, client] of [['owner', owner.client], ['mechanic', mechanic.client], ['other', other.client]] as const) {
      const a = await client.rpc('claim_ai_call', { p_workshop_id: workshop, p_cap: 5 })
      assert.ok(a.error, `${who} must not execute claim_ai_call`)
      const b = await client.rpc('record_ai_result', result(id))
      assert.ok(b.error, `${who} must not execute record_ai_result`)
    }
    assert.equal((await replyRow(id)).ai_model, null)
  })
})

describe('migration 2: claim_ai_call', () => {
  it('allows exactly `cap` calls out of many parallel calls', async () => {
    const ws = await makeWorkshop(owner, cleanup)
    const cap = 7
    const outcomes = await Promise.all(
      Array.from({ length: 25 }, () => svc.rpc('claim_ai_call', { p_workshop_id: ws, p_cap: cap })),
    )
    for (const o of outcomes) assert.equal(o.error, null, o.error?.message)
    const granted = outcomes.filter((o) => o.data === true).length
    assert.equal(granted, cap)
    const rows = localQuery<{ calls: string }>(`select calls from public.ai_usage where workshop_id = '${ws}'`)
    assert.equal(rows.length, 1)
    assert.equal(Number(rows[0].calls), cap)
    await svc.from('ai_usage').delete().eq('workshop_id', ws)
  })

  it('refuses a missing or non-positive cap and writes nothing', async () => {
    const ws = await makeWorkshop(owner, cleanup)
    for (const cap of [0, -3, null]) {
      const r = await svc.rpc('claim_ai_call', { p_workshop_id: ws, p_cap: cap })
      assert.equal(r.error, null, r.error?.message)
      assert.equal(r.data, false)
    }
    assert.equal(localQuery(`select 1 from public.ai_usage where workshop_id = '${ws}'`).length, 0)
  })

  it("keeps each workshop's count separate", async () => {
    const a = await makeWorkshop(owner, cleanup)
    const b = await makeWorkshop(other, cleanup)
    for (let i = 0; i < 3; i++) assert.equal((await svc.rpc('claim_ai_call', { p_workshop_id: a, p_cap: 3 })).data, true)
    assert.equal((await svc.rpc('claim_ai_call', { p_workshop_id: a, p_cap: 3 })).data, false)
    assert.equal((await svc.rpc('claim_ai_call', { p_workshop_id: b, p_cap: 3 })).data, true)
    const rows = localQuery<{ workshop_id: string; calls: string }>(
      `select workshop_id, calls from public.ai_usage where workshop_id in ('${a}','${b}')`,
    )
    assert.equal(Number(rows.find((r) => r.workshop_id === a)!.calls), 3)
    assert.equal(Number(rows.find((r) => r.workshop_id === b)!.calls), 1)
    for (const id of [a, b]) await svc.from('ai_usage').delete().eq('workshop_id', id)
  })

  it("stores the database's Lagos day, which equals lagosDay(now)", async () => {
    const ws = await makeWorkshop(owner, cleanup)
    const before = lagosDay(new Date())
    assert.equal((await svc.rpc('claim_ai_call', { p_workshop_id: ws, p_cap: 2 })).data, true)
    const after = lagosDay(new Date())
    const rows = localQuery<{ ai_day: string }>(`select ai_day::text as ai_day from public.ai_usage where workshop_id = '${ws}'`)
    assert.equal(rows.length, 1)
    assert.ok([before, after].includes(rows[0].ai_day), `${rows[0].ai_day} vs ${before}/${after}`)
    const dbNow = localQuery<{ d: string }>(`select ((now() at time zone 'Africa/Lagos')::date)::text as d`)[0].d
    assert.ok([before, after].includes(dbNow))
    await svc.from('ai_usage').delete().eq('workshop_id', ws)
  })
})

describe('migration 2: record_ai_result', () => {
  it('writes the AI fields once and refuses a second write', async () => {
    const id = await newReply()
    const first = await svc.rpc('record_ai_result', result(id))
    assert.equal(first.error, null, first.error?.message)
    assert.equal(first.data, true)
    const row = await replyRow(id)
    assert.equal(row.ai_category, 'book')
    assert.equal(Number(row.ai_confidence), 0.9)
    assert.deepEqual(row.ai_key_words, ['book', 'tomorrow'])
    assert.equal(row.ai_extracted_mileage, 48000)
    assert.equal(row.ai_model, 'eu.amazon.nova-lite-v1:0')
    assert.equal(row.ai_prompt_version, 'v1')
    assert.equal(row.ai_latency_ms, 420)
    assert.equal(row.needs_callback, false)
    assert.equal(row.final_category, null, 'record_ai_result must not touch final_category')

    const second = await svc.rpc('record_ai_result', result(id, { p_category: 'stop', p_model: 'other-model' }))
    assert.equal(second.error, null, second.error?.message)
    assert.equal(second.data, false)
    const again = await replyRow(id)
    assert.equal(again.ai_category, 'book')
    assert.equal(again.ai_model, 'eu.amazon.nova-lite-v1:0')
  })

  it('refuses a confirmed reply and leaves it unchanged', async () => {
    const id = await newReply({ final_category: 'other' })
    const r = await svc.rpc('record_ai_result', result(id))
    assert.equal(r.error, null, r.error?.message)
    assert.equal(r.data, false)
    const row = await replyRow(id)
    assert.equal(row.ai_model, null)
    assert.equal(row.final_category, 'other')
  })

  it('returns false for an unknown reply', async () => {
    const r = await svc.rpc('record_ai_result', result('00000000-0000-4000-8000-00000000dead'))
    assert.equal(r.error, null, r.error?.message)
    assert.equal(r.data, false)
  })

  it('sets the call-back flag for unhappy at any confidence, and not for other categories', async () => {
    for (const confidence of [0.05, 0.5, 0.99]) {
      const id = await newReply()
      assert.equal((await svc.rpc('record_ai_result', result(id, { p_category: 'unhappy', p_confidence: confidence }))).data, true)
      const row = await replyRow(id)
      assert.equal(row.needs_callback, true, `confidence ${confidence}`)
      assert.equal(row.final_category, null)
    }
    const id = await newReply()
    await svc.rpc('record_ai_result', result(id, { p_category: 'reschedule' }))
    assert.equal((await replyRow(id)).needs_callback, false)
  })

  it('keeps a call-back flag already set when the AI says something else', async () => {
    const id = await newReply({ needs_callback: true })
    assert.equal((await svc.rpc('record_ai_result', result(id, { p_category: 'book' }))).data, true)
    assert.equal((await replyRow(id)).needs_callback, true)
  })

  it('refuses more than 5 key words and writes nothing; accepts exactly 5 or none', async () => {
    const id = await newReply()
    const bad = await svc.rpc('record_ai_result', result(id, { p_key_words: ['a', 'b', 'c', 'd', 'e', 'f'] }))
    assert.ok(bad.error)
    assert.match(bad.error!.message, /too_many_key_words/)
    assert.equal((await replyRow(id)).ai_model, null)
    const five = await svc.rpc('record_ai_result', result(id, { p_key_words: ['a', 'b', 'c', 'd', 'e'] }))
    assert.equal(five.data, true)
    const id2 = await newReply()
    assert.equal((await svc.rpc('record_ai_result', result(id2, { p_key_words: [] }))).data, true)
  })

  it('does not change the reminder status, the reply text or the workshop', async () => {
    const id = await newReply()
    const before = await replyRow(id)
    await svc.rpc('record_ai_result', result(id))
    const after = await replyRow(id)
    for (const k of ['reply_text', 'workshop_id', 'reminder_id', 'capture_method', 'created_at', 'captured_by', 'reviewed_by', 'reviewed_at']) {
      assert.deepEqual(after[k], before[k], k)
    }
  })
})

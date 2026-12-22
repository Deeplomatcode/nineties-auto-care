// Task 13.1 (Spec 4b, Requirement 14): the Demo_Workshop's sample replies after reset_demo_workshop().
// These tests reset the local Demo Workshop (that is the function's job), so they run locally only.
import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { aiAgreement, aiAgreementText } from '../src/lib/aiAgreement.ts'
import { maskPhoneLike } from '../src/lib/maskPhoneLike.ts'
import { buildPitWall, countByStatus, cycleOutcomes } from '../src/lib/pitWall.ts'
import { returnRate, returnRateText } from '../src/lib/workshopHealth.ts'
import { loadPitWall, type PitWallClient } from '../src/pitWall.ts'
import { serviceClient, TEST_ENV } from './helpers.ts'

const DEMO = 'd0000000-0000-4000-9000-000000000001'
const OTHER_OWNED = 'd0000000-0000-4000-9000-0000000000f1'
const CATEGORIES = ['book', 'reschedule', 'unhappy', 'stop', 'other']
const rid = (n: number) => `d8000000-0000-4000-9000-${String(n).padStart(12, '0')}`
const rem = (n: number) => `d7000000-0000-4000-9000-${String(n).padStart(12, '0')}`
// Language of each sample (fixed ids): English 3, 5, 6; Pidgin 1, 7; mixed 2, 4.
const ENGLISH = [3, 5, 6].map(rid)
const PIDGIN = [1, 7].map(rid)
const MIXED = [2, 4].map(rid)
const opts = { skip: TEST_ENV !== 'local' ? 'runs against the local stack only' : false }
const svc = serviceClient()

// Digests of lower-case car brand and model words (kept as digests so no brand name is in any file).
const BRAND_DIGESTS = new Set([
  '337b8d2c1e132acd','8417659f46b5b43b','36b53ead480d4176','917ebb3396b2ff2e','3bc175e9ce56d1fc',
  '27df9ed9a477af0f','b2808c947ea04c19','44e8dd36c54ce8a4','ac85892205b92e8c','37268bb002000746',
  'aa59343f9ebb354f','eac42ad34c8f70c7','c40677cf313fa90d','9a046660abc6d16a','b51026e4444f98ec',
  'd222a18d6474d081','4d13e1dbe7ab3f90','40fc6718a81fe76c','bccae4ce7be65100','573abb3ca06e6abb',
  '9e48bad6e31c1282','d254fa846ea7252e','b0c5f417a5a9c8af','7358bd4ec877e1b6','2b584134ddc9c672',
  'a4a04fefd9830943','b0fbddb4123cbb23','e714b7d37de7c070','9c15e816069946fb','09b7b4bebb61f328',
  '1c319d594acddfd6','fa5bf879acb91bd6','43385991f0be5fed','784109ed21a6f7c6','96e3955426b1ce0c',
  'd5e34819841c4c11','b5bced848634723f','1a49bfba8f876f00','f081f7b8d4310e67','e462aa653afd9459',
  '9c4569379694d6a1','5d2c13d6f9fa4211','c5626fc850ed2e70','f25bbea0b95de916','c1ddb780f9790c61',
  'ef09bdc0ac973fc4','d1c7c99c6e2e7b31','c29a6b3cbecfdfe1','621e6ec0e9c4796a','35bab8adf7600be1',
  '3ae83660f6760022','b4ef49fb50c0c07d','bea359bea8f7d88e','300cb2d7a5270ddf','f651106d90008d40',
  '83d02340f5160638','d89ad4f9d306dc5f',
])
const digest = (w: string) => createHash('sha256').update(w).digest('hex').slice(0, 16)

interface Reply {
  id: string; reminder_id: string; reply_text: string; ai_category: string | null; ai_confidence: number | null
  ai_key_words: string[] | null; ai_extracted_mileage: number | null; ai_model: string | null
  ai_prompt_version: string | null; ai_latency_ms: number | null; final_category: string | null
  reviewed_by: string | null; needs_callback: boolean
}
async function replies(): Promise<Reply[]> {
  const { data, error } = await svc.from('customer_replies').select('*').eq('workshop_id', DEMO).order('id')
  assert.equal(error, null, error?.message)
  return (data ?? []) as unknown as Reply[]
}
async function reset() {
  const r = await svc.rpc('reset_demo_workshop')
  assert.equal(r.error, null, r.error?.message)
}
async function count(table: string, col: string, value: string) {
  const { data, error } = await svc.from(table).select('*').eq(col, value)
  assert.equal(error, null, error?.message)
  return (data ?? []).length
}

describe('reset_demo_workshop(): sample replies', opts, () => {
  before(async () => { await reset() })
  after(async () => { await reset() })

  it('seeds 7 replies on the right reminders, none on the "No response" row', async () => {
    const rows = await replies()
    assert.equal(rows.length, 7)
    assert.deepEqual(rows.map((r) => r.id), [1, 2, 3, 4, 5, 6, 7].map(rid))
    assert.deepEqual([...new Set(rows.map((r) => r.reminder_id))].sort(), [4, 6, 9, 10, 11, 12].map(rem))
    assert.ok(!rows.some((r) => r.reminder_id === rem(13)), 'the "No response" reminder has no reply')
  })

  it('covers all five Categories and English, Pidgin and mixed text', async () => {
    const rows = await replies()
    assert.deepEqual([...new Set(rows.map((r) => r.ai_category))].sort(), [...CATEGORIES].sort())
    assert.deepEqual([...new Set(rows.map((r) => r.final_category ?? r.ai_category))].sort(), [...CATEGORIES].sort())
    const ids = new Set(rows.map((r) => r.id))
    for (const group of [ENGLISH, PIDGIN, MIXED]) assert.ok(group.every((id) => ids.has(id)))
    assert.equal(ENGLISH.length + PIDGIN.length + MIXED.length, 7)
  })

  it('has 3 confirmed and 4 not confirmed, and staff changed the AI Category on one', async () => {
    const rows = await replies()
    const confirmed = rows.filter((r) => r.final_category !== null)
    assert.equal(confirmed.length, 3)
    assert.equal(rows.length - confirmed.length, 4)
    assert.ok(confirmed.every((r) => r.reviewed_by === 'system'))
    const changed = confirmed.filter((r) => r.final_category !== r.ai_category)
    assert.equal(changed.length, 1)
    assert.equal(changed[0]?.id, rid(7))
    assert.ok(rows.filter((r) => r.final_category === null).every((r) => r.reviewed_by === null))
  })

  it('holds stored AI fields, so no model call is needed', async () => {
    for (const r of await replies()) {
      assert.equal(r.ai_model, 'sample-seed', r.id)
      assert.equal(r.ai_prompt_version, 'sample', r.id)
      assert.ok(r.ai_category && r.ai_confidence !== null, r.id)
      assert.ok((r.ai_key_words?.length ?? 0) >= 1 && (r.ai_key_words?.length ?? 0) <= 5, r.id)
    }
    const rows = await replies()
    assert.equal(rows.find((r) => r.id === rid(1))?.needs_callback, true, 'the unhappy sample needs a call')
    assert.equal(rows.find((r) => r.id === rid(2))?.ai_extracted_mileage, 167000)
    assert.equal(rows.find((r) => r.id === rid(3))?.ai_extracted_mileage, 289400)
    assert.ok(Number(rows.find((r) => r.id === rid(7))?.ai_confidence) < 0.6, 'one is "AI isn\'t sure"')
  })

  it('"AI agreed with staff" shows 67%', async () => {
    assert.equal(aiAgreementText(aiAgreement(await replies())), '67% \u2014 2 of 3 replies')
  })

  it('holds no brand name, email or phone-like text', async () => {
    for (const r of await replies()) {
      assert.equal(maskPhoneLike(r.reply_text), r.reply_text, `${r.id} has phone-like text`)
      assert.doesNotMatch(r.reply_text, /\S+@\S+|\+234|\b0\d{9,}\b/, r.id)
      for (const word of r.reply_text.toLowerCase().match(/[a-z0-9]+/g) ?? []) {
        assert.ok(!BRAND_DIGESTS.has(digest(word)), `${r.id} holds a car brand word`)
      }
    }
  })

  it('leaves the Pit Wall counts and the Return rate as they were before replies', async () => {
    const now = new Date()
    const loaded = await loadPitWall(svc as unknown as PitWallClient, DEMO, 'owner')
    assert.equal(loaded.kind, 'ok')
    if (loaded.kind !== 'ok') return
    const rows = buildPitWall(loaded.input, now)
    assert.deepEqual(countByStatus(rows), { overdue: 0, due_soon: 0, contacted: 1, booked: 1, lost: 2, needsAction: 0 })
    assert.equal(returnRateText(returnRate(cycleOutcomes(loaded.input, now))), '82% \u2014 9 of 11 came back for a service')
    assert.deepEqual(
      rows.map((r) => [r.status, r.lostKind]).sort(),
      [['booked', null], ['contacted', null], ['lost', 'marked'], ['lost', 'no_response']],
    )
  })
})

describe('reset_demo_workshop(): clean-up of reply-related data', opts, () => {
  after(async () => { await reset() })

  it('succeeds with replies, ai_usage rows, a voided reading and a stop withdrawal present, and undoes them', async () => {
    await reset()
    // ai_usage rows on the Demo Workshop.
    let r = await svc.from('ai_usage').insert({ workshop_id: DEMO, ai_day: '2026-01-01', calls: 3 })
    assert.equal(r.error, null, r.error?.message)
    // A voided reading (a fictional correction).
    const v = await svc.from('odometer_readings')
      .update({ voided_by: 'system', void_reason: 'Test void' })
      .eq('id', 'd5000000-0000-4000-9000-000000000026')
    assert.equal(v.error, null, v.error?.message)
    // A stop made in the demo: a withdrawn consent appended for the customer of reminder 10.
    const customer = 'd1000000-0000-4000-9000-000000000010'
    const c = await svc.from('consents').insert({
      workshop_id: DEMO, customer_id: customer, channel: 'whatsapp', purpose: 'service_reminders',
      status: 'withdrawn', captured_by: 'system', source: 'reply_stop',
    })
    assert.equal(c.error, null, c.error?.message)
    // Another workshop owned by the Demo_User, with its own ai_usage row.
    const user = await svc.from('workshop_members').select('user_id').eq('workshop_id', DEMO)
    const demoUser = ((user.data ?? []) as { user_id: string }[])[0]?.user_id
    assert.ok(demoUser, 'the Demo_User should be a member of the Demo Workshop')
    r = await svc.from('workshops').insert({ id: OTHER_OWNED, name: 'Extra Demo Workshop', city: 'Lagos', country_code: 'NG' })
    assert.equal(r.error, null, r.error?.message)
    r = await svc.from('workshop_members').insert({ workshop_id: OTHER_OWNED, user_id: demoUser, role: 'owner' })
    assert.equal(r.error, null, r.error?.message)
    r = await svc.from('ai_usage').insert({ workshop_id: OTHER_OWNED, ai_day: '2026-01-01', calls: 1 })
    assert.equal(r.error, null, r.error?.message)

    await reset()

    assert.equal(await count('ai_usage', 'workshop_id', DEMO), 0)
    assert.equal(await count('ai_usage', 'workshop_id', OTHER_OWNED), 0)
    assert.equal(await count('workshops', 'id', OTHER_OWNED), 0, 'the extra owned workshop is removed')
    const reading = await svc.from('odometer_readings').select('voided_at').eq('id', 'd5000000-0000-4000-9000-000000000026').single()
    assert.equal((reading.data as { voided_at: string | null }).voided_at, null, 'the voided reading is restored')
    const status = await svc.from('current_consents').select('status').eq('workshop_id', DEMO).eq('customer_id', customer)
      .eq('channel', 'whatsapp').eq('purpose', 'service_reminders')
    assert.deepEqual(((status.data ?? []) as { status: string }[]).map((s) => s.status), ['given'], 'the stop is undone')
    assert.equal((await replies()).length, 7)
  })

  it('is repeatable: a second reset leaves exactly 7 replies', async () => {
    await reset()
    await reset()
    assert.equal((await replies()).length, 7)
  })
})

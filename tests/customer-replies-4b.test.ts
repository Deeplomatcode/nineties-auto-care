// Task 9.1 (Spec 4b): integration tests for migration 1 (customer replies, AI fields).
// Requirements: 3.1-3.13, 15.1, 15.2
import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  Cleanup, localQuery, makeCustomer, makeCustomerReply, makeReminder, makeServiceRecord, makeVehicle, makeWorkshop,
  serviceClient, signUpUser, type TestUser,
} from './helpers.ts'

const svc = serviceClient()
const cleanup = new Cleanup()
let owner: TestUser
let adviser: TestUser
let mechanic: TestUser
let other: TestUser
let workshop: string
let otherWorkshop: string
let vehicle: string

async function reminderWith(status: string): Promise<string> {
  // Each reminder needs its own (service_record, lead_days), so make a fresh record each time.
  const rec = await makeServiceRecord(owner, cleanup, workshop, vehicle)
  return makeReminder(cleanup, workshop, vehicle, rec, { lead_days: 30, status })
}
async function replyRow(id: string) {
  const { data, error } = await svc.from('customer_replies').select('*').eq('id', id).single()
  assert.equal(error, null, error?.message)
  return data as Record<string, unknown>
}
async function reminderStatus(id: string) {
  const { data } = await svc.from('reminders').select('status').eq('id', id).single()
  return (data as { status: string }).status
}

before(async () => {
  owner = await signUpUser('owner4b')
  adviser = await signUpUser('adviser4b')
  mechanic = await signUpUser('mechanic4b')
  other = await signUpUser('other4b')
  for (const u of [owner, adviser, mechanic, other]) cleanup.trackUser(u.id)
  workshop = await makeWorkshop(owner, cleanup)
  otherWorkshop = await makeWorkshop(other, cleanup)
  for (const [u, role] of [[adviser, 'service_adviser'], [mechanic, 'mechanic']] as const) {
    const { error } = await svc.from('workshop_members').insert({ workshop_id: workshop, user_id: u.id, role })
    if (error) throw new Error(`membership setup failed: ${error.message}`)
  }
  const customer = await makeCustomer(owner, cleanup, workshop)
  vehicle = await makeVehicle(owner, cleanup, workshop, customer)
})
after(async () => {
  await cleanup.run()
})

describe('migration 1: capture insert', () => {
  it('staff can insert the four capture fields; the database fills created_at and captured_by', async () => {
    const rem = await reminderWith('queued')
    for (const [user, method] of [[owner, 'paste'], [adviser, 'share']] as const) {
      const res = await user.client
        .from('customer_replies')
        .insert({ workshop_id: workshop, reminder_id: rem, reply_text: 'Fictional reply', capture_method: method })
        .select('id')
        .single()
      assert.equal(res.error, null, res.error?.message)
      const id = (res.data as { id: string }).id
      cleanup.trackCustomerReply(id)
      const row = await replyRow(id)
      assert.equal(row.capture_method, method)
      assert.equal(row.captured_by, user.id)
      assert.ok(row.created_at)
      assert.equal(row.ai_category, null)
      assert.equal(row.final_category, null)
    }
  })

  it('staff cannot insert AI fields, decision fields or the call-back flag', async () => {
    const rem = await reminderWith('queued')
    const forbidden: Record<string, unknown>[] = [
      { ai_category: 'book' }, { ai_confidence: 0.9 }, { ai_key_words: ['book'] }, { ai_extracted_mileage: 5000 },
      { ai_model: 'x' }, { ai_prompt_version: 'v1' }, { ai_latency_ms: 10 }, { ai_reason: 'x' },
      { final_category: 'book' }, { reviewed_by: owner.id }, { reviewed_at: new Date().toISOString() },
      { needs_callback: true }, { captured_by: other.id }, { created_at: '2000-01-01T00:00:00Z' },
    ]
    for (const extra of forbidden) {
      const res = await owner.client
        .from('customer_replies')
        .insert({ workshop_id: workshop, reminder_id: rem, reply_text: 'x', ...extra })
        .select('id')
      if (res.data) for (const r of res.data as { id: string }[]) cleanup.trackCustomerReply(r.id)
      assert.ok(res.error, `insert with ${Object.keys(extra)[0]} must be refused`)
    }
  })
})

describe('migration 1: staff updates', () => {
  let rem: string
  let id: string
  before(async () => {
    rem = await reminderWith('queued')
    id = await makeCustomerReply(owner, cleanup, workshop, rem, { reply_text: 'Original words', capture_method: 'paste' })
  })

  it('staff cannot edit reply_text, capture_method or any AI field', async () => {
    const attempts: Record<string, unknown>[] = [
      { reply_text: 'Changed' }, { capture_method: 'share' }, { ai_category: 'book' }, { ai_confidence: 0.5 },
      { ai_key_words: ['x'] }, { ai_extracted_mileage: 100 }, { ai_model: 'm' }, { ai_prompt_version: 'v1' },
      { ai_latency_ms: 5 }, { ai_reason: 'r' }, { captured_by: other.id }, { created_at: '2000-01-01T00:00:00Z' },
    ]
    for (const patch of attempts) {
      const res = await adviser.client.from('customer_replies').update(patch).eq('id', id).select('id')
      assert.ok(res.error, `update of ${Object.keys(patch)[0]} must be refused`)
    }
    const row = await replyRow(id)
    assert.equal(row.reply_text, 'Original words')
    assert.equal(row.capture_method, 'paste')
    assert.equal(row.ai_category, null)
    assert.equal(row.ai_model, null)
  })

  it('staff can write needs_callback, reviewed_by (own id) and reviewed_at', async () => {
    const res = await adviser.client
      .from('customer_replies')
      .update({ needs_callback: true, reviewed_by: adviser.id, reviewed_at: new Date().toISOString() })
      .eq('id', id)
      .select('needs_callback, reviewed_by')
      .single()
    assert.equal(res.error, null, res.error?.message)
    assert.deepEqual(res.data, { needs_callback: true, reviewed_by: adviser.id })
  })

  it('reviewed_by must equal the caller', async () => {
    const res = await owner.client.from('customer_replies').update({ reviewed_by: other.id }).eq('id', id).select('id')
    assert.ok(res.error, 'reviewed_by of another user must be refused')
    assert.notEqual((await replyRow(id)).reviewed_by, other.id)
  })

  it('a direct update of final_category is refused for staff and for service_role (confirm-only rule)', async () => {
    const fresh = await makeCustomerReply(owner, cleanup, workshop, rem)
    for (const [who, client] of [['owner', owner.client], ['adviser', adviser.client], ['service_role', svc]] as const) {
      const res = await client.from('customer_replies').update({ final_category: 'book' }).eq('id', fresh).select('id')
      assert.ok(res.error, `${who}: direct final_category update must be refused`)
      assert.match(res.error!.message, /final_category_confirm_only|category/i, who)
    }
    assert.equal((await replyRow(fresh)).final_category, null)
  })

  it('the trigger function checks the app.confirming_reply flag and the confirmed-lock', () => {
    const rows = localQuery<{ src: string }>(
      `select pg_get_functiondef('private.check_reply_update'::regproc) as src`,
    )
    assert.match(rows[0].src, /app\.confirming_reply/)
    assert.match(rows[0].src, /reply_already_confirmed/)
  })

  it('a confirmed final_category cannot change (lock), checked on a row confirmed by the database owner role', async () => {
    // Write the confirmed row directly with service_role on insert (the update trigger does not run on insert).
    const ins = await svc
      .from('customer_replies')
      .insert({ workshop_id: workshop, reminder_id: rem, reply_text: 'Confirmed', final_category: 'other' })
      .select('id')
      .single()
    assert.equal(ins.error, null, ins.error?.message)
    const cid = (ins.data as { id: string }).id
    cleanup.trackCustomerReply(cid)
    for (const [who, client] of [['owner', owner.client], ['service_role', svc]] as const) {
      const res = await client.from('customer_replies').update({ final_category: 'book' }).eq('id', cid).select('id')
      assert.ok(res.error, `${who}: changing a confirmed category must be refused`)
    }
    assert.equal((await replyRow(cid)).final_category, 'other')
  })

  it('a reply cannot move to another reminder or workshop', async () => {
    const rem2 = await reminderWith('queued')
    const a = await owner.client.from('customer_replies').update({ reminder_id: rem2 }).eq('id', id).select('id')
    assert.ok(a.error, 'reminder_id change must be refused')
    const b = await owner.client.from('customer_replies').update({ workshop_id: otherWorkshop }).eq('id', id).select('id')
    assert.ok(b.error, 'workshop_id change must be refused')
    const c = await svc.from('customer_replies').update({ workshop_id: otherWorkshop }).eq('id', id).select('id')
    assert.ok(c.error, 'workshop_id change must be refused even for service_role')
    const row = await replyRow(id)
    assert.equal(row.reminder_id, rem)
    assert.equal(row.workshop_id, workshop)
  })
})

describe('migration 1: reminder status on capture', () => {
  for (const [from, to] of [
    ['sent', 'replied'], ['delivered', 'replied'], ['booked', 'booked'], ['opted_out', 'opted_out'], ['queued', 'queued'],
  ] as const) {
    it(`a ${from} reminder becomes ${to}`, async () => {
      const rem = await reminderWith(from)
      await makeCustomerReply(owner, cleanup, workshop, rem)
      assert.equal(await reminderStatus(rem), to)
    })
  }
})

describe('migration 1: audit rows hold identifiers only', () => {
  it('insert and update each write one audit row without the reply text', async () => {
    const secret = 'Secret-words-4b-audit'
    const rem = await reminderWith('queued')
    const id = await makeCustomerReply(owner, cleanup, workshop, rem, { reply_text: secret })
    const upd = await owner.client.from('customer_replies').update({ needs_callback: true }).eq('id', id)
    assert.equal(upd.error, null, upd.error?.message)
    const res = await owner.client.from('audit_log').select('*').eq('entity', 'customer_replies').eq('entity_id', id)
    assert.equal(res.error, null, res.error?.message)
    const rows = res.data as Record<string, unknown>[]
    assert.deepEqual(rows.map((r) => r.action).sort(), ['insert', 'update'])
    for (const r of rows) {
      assert.deepEqual(Object.keys(r).sort(), ['action', 'actor', 'at', 'entity', 'entity_id', 'id', 'workshop_id'])
      assert.equal(r.workshop_id, workshop)
      assert.equal(r.actor, owner.id)
      assert.ok(!JSON.stringify(r).includes(secret))
    }
  })
})

describe('migration 1: who can see and change replies', () => {
  let rem: string
  let id: string
  before(async () => {
    rem = await reminderWith('queued')
    id = await makeCustomerReply(owner, cleanup, workshop, rem)
  })

  it('a mechanic sees no reply, cannot insert and cannot update', async () => {
    const sel = await mechanic.client.from('customer_replies').select('id').eq('workshop_id', workshop)
    assert.deepEqual(sel.data ?? [], [])
    const ins = await mechanic.client
      .from('customer_replies')
      .insert({ workshop_id: workshop, reminder_id: rem, reply_text: 'x' })
      .select('id')
    if (ins.data) for (const r of ins.data as { id: string }[]) cleanup.trackCustomerReply(r.id)
    assert.ok(ins.error, 'mechanic insert must be refused')
    const upd = await mechanic.client.from('customer_replies').update({ needs_callback: true }).eq('id', id).select('id')
    assert.deepEqual(upd.data ?? [], [])
    assert.equal((await replyRow(id)).needs_callback, false)
  })

  it("another workshop's staff sees nothing, cannot insert against this reminder and cannot update", async () => {
    const sel = await other.client.from('customer_replies').select('id').eq('id', id)
    assert.deepEqual(sel.data ?? [], [])
    const ins = await other.client
      .from('customer_replies')
      .insert({ workshop_id: workshop, reminder_id: rem, reply_text: 'x' })
      .select('id')
    if (ins.data) for (const r of ins.data as { id: string }[]) cleanup.trackCustomerReply(r.id)
    assert.ok(ins.error, 'cross-workshop insert must be refused')
    const upd = await other.client.from('customer_replies').update({ needs_callback: true }).eq('id', id).select('id')
    assert.deepEqual(upd.data ?? [], [])
    assert.equal((await replyRow(id)).needs_callback, false)
  })

  it('no role can delete a reply', async () => {
    const del = await owner.client.from('customer_replies').delete().eq('id', id).select('id')
    assert.ok(del.error || (del.data ?? []).length === 0, 'delete must not remove the row')
    assert.ok(await replyRow(id))
  })
})

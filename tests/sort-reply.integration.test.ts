// Task 16.2 (Spec 4b): the sorting flow against the Local_Stack, with the local test model.
// Real backend, real row-level security, real claim_ai_call and record_ai_result. No Bedrock call.
// Needs the Local_Stack running with the demo data from the last reset.
// Requirements: 10.8, 10.9, 10.10, 14.9
import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  BACKEND_URL, Cleanup, PUBLISHABLE_KEY, anonClient, localQuery, makeCustomer, makeCustomerReply, makeReminder, makeServiceRecord,
  makeVehicle, makeWorkshop, serviceClient, signUpUser, type Client, type TestUser,
} from './helpers.ts'
import { sortReply, type DbClient, type SortDeps } from '../server/sortReply.ts'
import { createUserClientFactory } from '../server/clients.ts'
import { createFakeModel } from '../server/fakeModel.ts'
import { DEMO_WORKSHOP_ID } from '../src/lib/aiCap.ts'

const MODEL_ID = 'eu.amazon.nova-lite-v1:0'
const DEMO_BOOKED_REMINDER = 'd7000000-0000-4000-9000-000000000011'
const svc = serviceClient()
const cleanup = new Cleanup()
const userClient = createUserClientFactory(BACKEND_URL, PUBLISHABLE_KEY)

let owner: TestUser
let mechanic: TestUser
let outsider: TestUser
let workshop: string
let otherWorkshop: string
let vehicle: string

function counted() {
  const fake = createFakeModel()
  const state = { calls: 0 }
  return { state, model: ((input, signal) => { state.calls++; return fake(input, signal) }) as SortDeps['model'] }
}

function depsWith(model: SortDeps['model'], extra: Partial<SortDeps> = {}): { deps: SortDeps; logs: string[] } {
  const logs: string[] = []
  return {
    logs,
    deps: {
      userClient,
      adminClient: svc as unknown as DbClient,
      model,
      now: () => performance.now(),
      modelId: MODEL_ID,
      log: (l) => logs.push(l),
      ...extra,
    },
  }
}

async function tokenOf(client: Client): Promise<string> {
  const { data } = await client.auth.getSession()
  const token = (data?.session as { access_token?: string } | null | undefined)?.access_token
  assert.ok(token, 'the test user must have a session token')
  return token
}

const ask = async (deps: SortDeps, replyId: string, token: string | undefined) =>
  sortReply(deps, { authorization: token === undefined ? undefined : `Bearer ${token}`, body: { reply_id: replyId } })

async function newReply(text: string): Promise<string> {
  const rec = await makeServiceRecord(owner, cleanup, workshop, vehicle)
  const rem = await makeReminder(cleanup, workshop, vehicle, rec, { lead_days: 30, status: 'sent' })
  return makeCustomerReply(owner, cleanup, workshop, rem, { reply_text: text })
}

async function replyRow(id: string) {
  const { data, error } = await svc.from('customer_replies').select('*').eq('id', id).single()
  assert.equal(error, null, error?.message)
  return data as Record<string, unknown>
}

function usage(workshopId: string): number {
  const rows = localQuery<{ calls: string }>(
    `select calls from public.ai_usage where workshop_id = '${workshopId}' and ai_day = (now() at time zone 'Africa/Lagos')::date`,
  )
  return rows.length === 0 ? 0 : Number(rows[0].calls)
}

before(async () => {
  owner = await signUpUser('owner-sort')
  mechanic = await signUpUser('mechanic-sort')
  outsider = await signUpUser('outsider-sort')
  for (const u of [owner, mechanic, outsider]) cleanup.trackUser(u.id)
  workshop = await makeWorkshop(owner, cleanup)
  otherWorkshop = await makeWorkshop(outsider, cleanup)
  const { error } = await svc.from('workshop_members').insert({ workshop_id: workshop, user_id: mechanic.id, role: 'mechanic' })
  if (error) throw new Error(`membership setup failed: ${error.message}`)
  const customer = await makeCustomer(owner, cleanup, workshop)
  vehicle = await makeVehicle(owner, cleanup, workshop, customer)
})

after(async () => {
  for (const id of [workshop, otherWorkshop]) if (id) await svc.from('ai_usage').delete().eq('workshop_id', id)
  await cleanup.run()
})

describe('sorting a reply on the Local_Stack', () => {
  it('sorts and stores the result with the local test model', async () => {
    const id = await newReply('Please book me for Saturday. Car dey 52,300 km.')
    const { deps, logs } = depsWith(counted().model)
    const before = usage(workshop)
    const out = await ask(deps, id, await tokenOf(owner.client))
    assert.equal(out.http, 200)
    const body = out.body as { status: string; result: { category: string; mileage_km: number | null } }
    assert.equal(body.status, 'sorted')
    assert.equal(body.result.category, 'book')
    assert.equal(body.result.mileage_km, 52300)

    const row = await replyRow(id)
    assert.equal(row.ai_category, 'book')
    assert.equal(row.ai_extracted_mileage, 52300)
    assert.equal(row.ai_model, MODEL_ID)
    assert.equal(row.ai_prompt_version, 'v1')
    assert.equal(typeof row.ai_latency_ms, 'number')
    assert.equal(row.final_category, null, 'the AI never decides')
    assert.equal(usage(workshop), before + 1)

    assert.equal(logs.length, 1)
    assert.ok(!logs[0].includes('Saturday'))
  })

  it('refuses to sort the same reply twice and does not call the model again', async () => {
    const id = await newReply('Thanks for the reminder.')
    const first = counted()
    const token = await tokenOf(owner.client)
    assert.equal((await ask(depsWith(first.model).deps, id, token)).http, 200)
    const used = usage(workshop)
    const second = counted()
    const out = await ask(depsWith(second.model).deps, id, token)
    assert.deepEqual(out, { http: 409, body: { code: 'already_sorted' } })
    assert.equal(second.state.calls, 0)
    assert.equal(usage(workshop), used)
  })

  it('a cap lowered by server configuration returns cap_reached, keeps the reply, and makes no model call', async () => {
    const ws = await makeWorkshop(owner, cleanup)
    const cust = await makeCustomer(owner, cleanup, ws)
    const veh = await makeVehicle(owner, cleanup, ws, cust)
    const reply = async (text: string) => {
      const rec = await makeServiceRecord(owner, cleanup, ws, veh)
      const rem = await makeReminder(cleanup, ws, veh, rec, { lead_days: 30, status: 'sent' })
      return makeCustomerReply(owner, cleanup, ws, rem, { reply_text: text })
    }
    const token = await tokenOf(owner.client)
    const m = counted()
    const { deps } = depsWith(m.model, { capOverride: 1 })

    const a = await reply('Book me for Monday please.')
    assert.equal(((await ask(deps, a, token)).body as { status: string }).status, 'sorted')
    assert.equal(m.state.calls, 1)

    const b = await reply('Abeg book me for Tuesday.')
    const out = await ask(deps, b, token)
    assert.deepEqual(out, { http: 200, body: { status: 'cap_reached' } })
    assert.equal(m.state.calls, 1, 'no model call once the cap is used up')

    const stored = await replyRow(b)
    assert.equal(stored.reply_text, 'Abeg book me for Tuesday.', 'the reply is stored')
    assert.equal(stored.ai_model, null)
    assert.equal(stored.final_category, null)
    assert.equal(usage(ws), 1, 'a refused call is not counted')
    await svc.from('ai_usage').delete().eq('workshop_id', ws)
  })

  it('counts a call whose answer fails validation, and stores no AI fields', async () => {
    const id = await newReply('Book me for Friday.')
    const before = usage(workshop)
    const bad: SortDeps['model'] = async () => 'sure, I can help with that'
    const out = await ask(depsWith(bad).deps, id, await tokenOf(owner.client))
    assert.deepEqual(out, { http: 200, body: { status: 'unavailable' } })
    assert.equal(usage(workshop), before + 1)
    assert.equal((await replyRow(id)).ai_model, null)
  })

  it('a mechanic and a user of another workshop get 404, and nothing is counted or called', async () => {
    const id = await newReply('Please book me for Saturday.')
    const before = usage(workshop)
    for (const who of [mechanic, outsider]) {
      const m = counted()
      const out = await ask(depsWith(m.model).deps, id, await tokenOf(who.client))
      assert.deepEqual(out, { http: 404, body: { code: 'reply_not_found' } })
      assert.equal(m.state.calls, 0)
    }
    assert.equal(usage(workshop), before)
    assert.equal((await replyRow(id)).ai_model, null)
  })

  it('a missing, malformed or rejected token gets 401', async () => {
    const id = await newReply('Please book me for Saturday.')
    const m = counted()
    const { deps } = depsWith(m.model)
    assert.equal((await ask(deps, id, undefined)).http, 401)
    assert.equal((await ask(deps, id, 'garbage.token.here')).http, 401)
    assert.equal((await ask(deps, id, 'not-a-jwt')).http, 401)
    assert.equal(m.state.calls, 0)
  })

  it('refuses a profile that is not an EU Nova profile before claiming', async () => {
    const id = await newReply('Please book me for Saturday.')
    const before = usage(workshop)
    const m = counted()
    const out = await ask(depsWith(m.model, { modelId: 'global.amazon.nova-2-lite-v1:0' }).deps, id, await tokenOf(owner.client))
    assert.deepEqual(out, { http: 500, body: { code: 'ai_not_configured' } })
    assert.equal(m.state.calls, 0)
    assert.equal(usage(workshop), before)
  })
})

describe('the Demo_Workshop session', () => {
  it('can sort within its cap of 40, using the real cap and no override', async () => {
    const email = 'demo@example.com'
    const password = readFileSync(new URL('../.secrets/demo-password', import.meta.url), 'utf8')
    const client = anonClient()
    const inn = await client.auth.signIn.email({ email, password })
    assert.equal(inn.error, null, inn.error?.message)

    // The reminder is Booked, so a stored reply does not change its status.
    const ins = await client
      .from('customer_replies')
      .insert({ workshop_id: DEMO_WORKSHOP_ID, reminder_id: DEMO_BOOKED_REMINDER, reply_text: 'Good morning. Please can we move my booking to next week?' })
      .select('id')
      .single()
    assert.equal(ins.error, null, ins.error?.message)
    const replyId = (ins.data as { id: string }).id

    const calls = (): number | null => {
      const rows = localQuery<{ calls: string }>(
        `select calls from public.ai_usage where workshop_id = '${DEMO_WORKSHOP_ID}' and ai_day = (now() at time zone 'Africa/Lagos')::date`,
      )
      return rows.length === 0 ? null : Number(rows[0].calls)
    }
    const before = calls()
    try {
      const m = counted()
      const claims: Record<string, unknown>[] = []
      const admin = {
        from: () => { throw new Error('the admin client must only call functions') },
        rpc: (fn: string, args: Record<string, unknown>) => {
          if (fn === 'claim_ai_call') claims.push(args)
          return (svc as unknown as DbClient).rpc(fn, args)
        },
      } as DbClient
      const { deps } = depsWith(m.model, { adminClient: admin })
      const token = await tokenOf(client)
      const out = await ask(deps, replyId, token)
      assert.equal(out.http, 200)
      const body = out.body as { status: string; result: { category: string } }
      assert.equal(body.status, 'sorted')
      assert.equal(body.result.category, 'reschedule')
      assert.deepEqual(claims, [{ p_workshop_id: DEMO_WORKSHOP_ID, p_cap: 40 }])
      assert.equal(calls(), (before ?? 0) + 1)
      assert.equal(m.state.calls, 1)
    } finally {
      // Put the demo data back as it was: remove this reply and restore the day's count.
      await svc.from('customer_replies').delete().eq('id', replyId)
      const day = localQuery<{ d: string }>(`select ((now() at time zone 'Africa/Lagos')::date)::text as d`)[0].d
      const today = svc.from('ai_usage')
      if (before === null) await today.delete().eq('workshop_id', DEMO_WORKSHOP_ID).eq('ai_day', day)
      else await svc.from('ai_usage').update({ calls: before }).eq('workshop_id', DEMO_WORKSHOP_ID).eq('ai_day', day)
      await client.auth.signOut()
    }
  })
})

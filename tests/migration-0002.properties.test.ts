// Tasks 3.2 - 3.5: property tests for migration 0002, using fast-check (numRuns: 100 each).
import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import fc from 'fast-check'
import { Cleanup, makeCustomer, makeWorkshop, serviceClient, signUpUser, type TestUser } from './helpers.ts'

const NUM_RUNS = Number(process.env.PBT_NUM_RUNS ?? 100)
const svc = serviceClient()
const cleanup = new Cleanup()
const users: Record<string, TestUser> = {}
let ownerWorkshop: string
let otherWorkshop: string

before(async () => {
  for (const label of ['owner', 'other']) {
    users[label] = await signUpUser(label)
    cleanup.trackUser(users[label].id)
  }
  ownerWorkshop = await makeWorkshop(users.owner, cleanup)
  otherWorkshop = await makeWorkshop(users.other, cleanup)
})
after(async () => {
  await cleanup.run()
})

// --- Property 4 -------------------------------------------------------------
describe('Property 4: E.164 phone validation', () => {
  const E164 = /^\+[1-9]\d{7,14}$/
  const digit = fc.constantFrom(...'0123456789'.split(''))
  const validArb = fc
    .tuple(fc.constantFrom(...'123456789'.split('')), fc.string({ unit: digit, minLength: 7, maxLength: 14 }))
    .map(([a, b]) => `+${a}${b}`)
  const noisy = fc.string({ unit: fc.constantFrom(...'+0123456789a -\n'.split('')), maxLength: 18 })
  const phoneArb = fc.oneof(validArb, noisy, noisy.map((s) => `+${s}`), validArb.map((s) => s + '\n'), validArb.map((s) => s.slice(0, 8)))

  it('phone_e164 and whatsapp_e164 accept a string iff it matches ^\\+[1-9]\\d{7,14}$', async () => {
    // **Validates: Requirements 3.3**
    await fc.assert(
      fc.asyncProperty(phoneArb, fc.constantFrom('phone_e164', 'whatsapp_e164'), async (value, column) => {
        const res = await users.owner.client
          .from('customers')
          .insert({ workshop_id: ownerWorkshop, full_name: 'Prop Customer', [column]: value })
          .select('id')
          .single()
        if (res.data) cleanup.trackCustomer((res.data as { id: string }).id)
        if (E164.test(value)) assert.equal(res.error, null, `${JSON.stringify(value)} in ${column} should be accepted`)
        else assert.ok(res.error, `${JSON.stringify(value)} in ${column} should be rejected`)
      }),
      { numRuns: NUM_RUNS },
    )
  })
})

// --- Property 13 ------------------------------------------------------------
describe('Property 13: consent captured_by equality', () => {
  it('authenticated insert accepted only when captured_by equals own id or is omitted; service_role accepts any value', async () => {
    // **Validates: Requirements 9.6**
    const owner = users.owner
    const customer = await makeCustomer(owner, cleanup, ownerWorkshop)
    const arbitraryText = fc.string({ minLength: 1, maxLength: 20, unit: 'grapheme-ascii' })
    const callerArb = fc.oneof(
      fc.constant({ kind: 'own' as const }),
      fc.constant({ kind: 'omitted' as const }),
      fc.constant({ kind: 'other-user' as const }),
      fc.uuid().map((v) => ({ kind: 'different' as const, value: v })),
      arbitraryText.map((v) => ({ kind: 'different' as const, value: v })),
    )
    await fc.assert(
      fc.asyncProperty(callerArb, arbitraryText, async (c, svcValue) => {
        const base = { workshop_id: ownerWorkshop, customer_id: customer, channel: 'whatsapp', purpose: 'service_reminders', status: 'given' }
        const row: Record<string, unknown> = { ...base }
        let shouldPass = false
        if (c.kind === 'own') { row.captured_by = owner.id; shouldPass = true }
        else if (c.kind === 'omitted') { shouldPass = true }
        else if (c.kind === 'other-user') row.captured_by = users.other.id
        else { row.captured_by = c.value; shouldPass = c.value === owner.id }
        const res = await owner.client.from('consents').insert(row).select('captured_by')
        if (shouldPass) {
          assert.equal(res.error, null, `${c.kind} should be accepted: ${res.error?.message}`)
          assert.equal((res.data as { captured_by: string }[])[0].captured_by, owner.id)
        } else {
          assert.ok(res.error, `${JSON.stringify(row.captured_by)} should be rejected`)
        }
        const viaSvc = await svc.from('consents').insert({ ...base, captured_by: svcValue })
        assert.equal(viaSvc.error, null, `service_role insert should be accepted: ${viaSvc.error?.message}`)
      }),
      { numRuns: NUM_RUNS },
    )
  })
})

// --- Property 14 ------------------------------------------------------------
describe('Property 14: latest-wins current_consents', () => {
  const channels = ['whatsapp', 'sms'] as const
  const purposes = ['service_reminders', 'marketing'] as const
  // Small timestamp pool so duplicates (ties) are common.
  const tsArb = fc.integer({ min: 0, max: 4 }).map((d) => new Date(Date.UTC(2026, 0, 1 + d)).toISOString())
  const rowArb = fc.record({
    channel: fc.constantFrom(...channels),
    purpose: fc.constantFrom(...purposes),
    status: fc.constantFrom('given', 'withdrawn'),
    captured_at: tsArb,
  })

  it('returns exactly one row per (customer, channel, purpose): max captured_at, ties broken by greatest seq', async () => {
    // **Validates: Requirements 9.3, 9.4, 9.5**
    const owner = users.owner
    await fc.assert(
      fc.asyncProperty(fc.array(rowArb, { minLength: 1, maxLength: 10 }), async (rows) => {
        const customer = await makeCustomer(owner, cleanup, ownerWorkshop)
        const ins = await svc
          .from('consents')
          .insert(rows.map((r) => ({ ...r, workshop_id: ownerWorkshop, customer_id: customer, captured_by: 'system' })))
        assert.equal(ins.error, null, ins.error?.message)
        const all = (await svc.from('consents').select('*').eq('customer_id', customer)).data as Record<string, any>[]
        const cur = (await owner.client.from('current_consents').select('*').eq('customer_id', customer)).data as Record<string, any>[]
        const triples = new Set(all.map((r) => `${r.channel}|${r.purpose}`))
        assert.equal(cur.length, triples.size)
        for (const t of triples) {
          const group = all.filter((r) => `${r.channel}|${r.purpose}` === t)
          const expected = group.reduce((best, r) => {
            const a = Date.parse(r.captured_at), b = Date.parse(best.captured_at)
            return a > b || (a === b && Number(r.seq) > Number(best.seq)) ? r : best
          })
          const got = cur.filter((r) => `${r.channel}|${r.purpose}` === t)
          assert.equal(got.length, 1, `exactly one row for ${t}`)
          assert.equal(got[0].id, expected.id)
        }
      }),
      { numRuns: NUM_RUNS },
    )
  })
})

// --- Property 2 (customers, consents) ---------------------------------------
describe('Property 2: no workshop_id reassignment on customers and consents', () => {
  it('moving a row to another workshop is rejected for every caller, including service_role', async () => {
    // **Validates: Requirements 2.5**
    const owner = users.owner
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom('customers', 'consents'),
        fc.constantFrom('member-of-both', 'member-of-source-only', 'service-role'),
        async (table, scenario) => {
          const source = await makeWorkshop(owner, cleanup)
          // Destination: also owned by the caller (belongs to both) or by someone else.
          const dest = scenario === 'member-of-both' ? await makeWorkshop(owner, cleanup) : otherWorkshop
          const customer = await makeCustomer(owner, cleanup, source)
          let rowId = customer
          if (table === 'consents') {
            const { data, error } = await svc
              .from('consents')
              .insert({ workshop_id: source, customer_id: customer, channel: 'sms', purpose: 'marketing', status: 'given', captured_by: 'system' })
              .select('id')
              .single()
            assert.equal(error, null)
            rowId = (data as { id: string }).id
          }
          const client = scenario === 'service-role' ? svc : owner.client
          const res = await client.from(table).update({ workshop_id: dest }).eq('id', rowId).select()
          assert.ok(res.error || (res.data?.length ?? 0) === 0, 'reassignment must not go through')
          if (scenario === 'service-role') assert.match(res.error?.message ?? '', /workshop_id cannot be changed/)
          const now = (await svc.from(table).select('workshop_id').eq('id', rowId)).data as { workshop_id: string }[]
          assert.equal(now.length, 1)
          assert.equal(now[0].workshop_id, source)
        },
      ),
      { numRuns: NUM_RUNS },
    )
  })
})


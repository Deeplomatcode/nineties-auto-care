// Tasks 6.2 - 6.7: property tests for migration 0005 (and Property 5 across all migrations),
// using fast-check (numRuns: 100 each).
import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import fc from 'fast-check'
import {
  Cleanup, makeCustomer, makeCustomerReply, makeReminder, makeServiceRecord, makeVehicle, makeWorkshop, serviceClient,
  signUpUser, type TestUser,
} from './helpers.ts'

const NUM_RUNS = Number(process.env.PBT_NUM_RUNS ?? 100)
const svc = serviceClient()
const cleanup = new Cleanup()
const users: Record<string, TestUser> = {}
let ownerWorkshop: string
let otherWorkshop: string
let customer: string
let vehicle: string
let baseRecord: string
let baseReminder: string

const ROLES = ['manager', 'service_adviser', 'mechanic'] as const

before(async () => {
  for (const label of ['owner', 'other', 'extra', ...ROLES]) {
    users[label] = await signUpUser(label)
    cleanup.trackUser(users[label].id)
  }
  ownerWorkshop = await makeWorkshop(users.owner, cleanup)
  otherWorkshop = await makeWorkshop(users.other, cleanup)
  for (const role of ROLES) {
    const { error } = await svc.from('workshop_members').insert({ workshop_id: ownerWorkshop, user_id: users[role].id, role })
    if (error) throw new Error(`membership setup failed: ${error.message}`)
  }
  customer = await makeCustomer(users.owner, cleanup, ownerWorkshop)
  // Spec 4a (M2): moving a reminder to 'sent' needs the customer's WhatsApp consent to be given,
  // so Property 12's customer gives it once here.
  const consent = await svc.from('consents').insert({
    workshop_id: ownerWorkshop, customer_id: customer, channel: 'whatsapp', purpose: 'service_reminders',
    status: 'given', captured_by: 'system', source: 'test-property-12',
  })
  assert.equal(consent.error, null, consent.error?.message)
  vehicle = await makeVehicle(users.owner, cleanup, ownerWorkshop, customer)
  baseRecord = await makeServiceRecord(users.owner, cleanup, ownerWorkshop, vehicle)
  baseReminder = await makeReminder(cleanup, ownerWorkshop, vehicle, baseRecord, { lead_days: 30 })
})
after(async () => {
  await cleanup.run()
})

/** Inserts a reminder via service_role and tracks it if it was created. */
async function insertReminder(extra: Record<string, unknown>, workshop = ownerWorkshop, veh = vehicle, rec = baseRecord) {
  const res = await svc
    .from('reminders')
    .insert({ workshop_id: workshop, vehicle_id: veh, service_record_id: rec, trigger: 'date', due_on: '2030-01-01', ...extra })
    .select('id')
  if (res.data) for (const r of res.data as { id: string }[]) cleanup.trackReminder(r.id)
  return res
}

// AI fields can no longer be written by a signed-in user (Spec 4b migration 1), so the AI
// confidence check constraint is exercised through service_role.
async function insertReply(extra: Record<string, unknown>) {
  const res = await svc
    .from('customer_replies')
    .insert({ workshop_id: ownerWorkshop, reminder_id: baseReminder, ...extra })
    .select('id')
  if (res.data) for (const r of res.data as { id: string }[]) cleanup.trackCustomerReply(r.id)
  return res
}

const LEAD_DAYS = [30, 14, 7, 0]

// --- Property 20 ------------------------------------------------------------
describe('Property 20: one reminder per service_record + lead_days', () => {
  it('a second reminder for the same (service_record, lead_days) is rejected', async () => {
    // **Validates: Requirements 12.1**
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(...LEAD_DAYS),
        fc.constantFrom('date', 'mileage'),
        async (leadDays, secondTrigger) => {
          const rec = await makeServiceRecord(users.owner, cleanup, ownerWorkshop, vehicle)
          const first = await makeReminder(cleanup, ownerWorkshop, vehicle, rec, { lead_days: leadDays })
          const second = await insertReminder({ lead_days: leadDays, trigger: secondTrigger, due_on: '2031-05-05' }, ownerWorkshop, vehicle, rec)
          assert.ok(second.error, 'second reminder must be rejected')
          const rows = (await svc.from('reminders').select('id').eq('service_record_id', rec).eq('lead_days', leadDays)).data as { id: string }[]
          assert.deepEqual(rows.map((r) => r.id), [first])
        },
      ),
      { numRuns: NUM_RUNS },
    )
  })
})

// --- Property 21 ------------------------------------------------------------
describe('Property 21: lead-days set membership', () => {
  it('a service_role insert accepts lead_days iff it is in {30, 14, 7, 0}', async () => {
    // **Validates: Requirements 12.2**
    const arb = fc.oneof(
      fc.constantFrom(...LEAD_DAYS),
      fc.integer({ min: -100, max: 100 }),
      fc.integer({ min: -2147483648, max: 2147483647 }),
    )
    await fc.assert(
      fc.asyncProperty(arb, async (n) => {
        const rec = await makeServiceRecord(users.owner, cleanup, ownerWorkshop, vehicle)
        const res = await insertReminder({ lead_days: n }, ownerWorkshop, vehicle, rec)
        if (LEAD_DAYS.includes(n)) assert.equal(res.error, null, `${n} should be accepted: ${res.error?.message}`)
        else assert.ok(res.error, `${n} should be rejected`)
      }),
      { numRuns: NUM_RUNS },
    )
  })
})

// --- Property 22 ------------------------------------------------------------
describe('Property 22: AI confidence range validation', () => {
  it('ai_confidence accepts a number iff 0 <= x <= 1', async () => {
    // **Validates: Requirements 12.6**
    const arb = fc.oneof(
      fc.double({ min: 0, max: 1, noNaN: true }),
      fc.double({ min: -5, max: 5, noNaN: true, noDefaultInfinity: true }),
      fc.constantFrom(0, 1, -0.5, 1.5, 0.5, 1.0000001, -0.0000001),
    )
    await fc.assert(
      fc.asyncProperty(arb, async (x) => {
        const res = await insertReply({ ai_confidence: x })
        if (x >= 0 && x <= 1) assert.equal(res.error, null, `${x} should be accepted: ${res.error?.message}`)
        else assert.ok(res.error, `${x} should be rejected`)
      }),
      { numRuns: NUM_RUNS },
    )
  })
})

// --- Property 5 -------------------------------------------------------------
interface EnumColumn {
  name: string
  allowed: string[]
  /** Inserts one row with the value (via service_role, so only the check constraint is under test). */
  insert: (value: string) => Promise<{ error: { message: string } | null }>
}

/** Insert via service_role, track created rows for cleanup. */
async function viaSvc(table: string, row: Record<string, unknown>, track?: (id: string) => void) {
  const res = await svc.from(table).insert(row).select()
  if (res.data && track) for (const r of res.data as { id: string }[]) track(r.id)
  return res as { error: { message: string } | null }
}

const enumColumns: EnumColumn[] = [
  {
    name: 'workshop_members.role',
    allowed: ['owner', 'manager', 'service_adviser', 'mechanic'],
    insert: async (role) => {
      const res = await viaSvc('workshop_members', { workshop_id: ownerWorkshop, user_id: users.extra.id, role })
      // Remove an accepted membership at once so the next attempt can reuse the same user.
      if (!res.error) await svc.from('workshop_members').delete().eq('workshop_id', ownerWorkshop).eq('user_id', users.extra.id)
      return res
    },
  },
  {
    name: 'consents.purpose',
    allowed: ['service_reminders', 'marketing'],
    insert: (purpose) =>
      viaSvc('consents', { workshop_id: ownerWorkshop, customer_id: customer, channel: 'whatsapp', purpose, status: 'given', captured_by: users.owner.id }),
  },
  {
    name: 'consents.status',
    allowed: ['given', 'withdrawn'],
    insert: (status) =>
      viaSvc('consents', { workshop_id: ownerWorkshop, customer_id: customer, channel: 'whatsapp', purpose: 'marketing', status, captured_by: users.owner.id }),
  },
  {
    name: 'vehicles.vehicle_use',
    allowed: ['private', 'ride_hailing', 'fleet', 'commercial'],
    insert: (vehicle_use) =>
      viaSvc('vehicles', { workshop_id: ownerWorkshop, customer_id: customer, make: 'Toyota', vehicle_use }, (id) => cleanup.trackVehicle(id)),
  },
  {
    name: 'vehicles.km_per_day_source',
    allowed: ['own_history', 'workshop_average', 'default'],
    insert: (km_per_day_source) =>
      viaSvc('vehicles', { workshop_id: ownerWorkshop, customer_id: customer, make: 'Toyota', km_per_day_source }, (id) => cleanup.trackVehicle(id)),
  },
  {
    name: 'odometer_readings.source',
    allowed: ['service_visit', 'customer_reply', 'staff'],
    insert: (source) =>
      viaSvc('odometer_readings', { workshop_id: ownerWorkshop, vehicle_id: vehicle, reading_km: 1, confirmed_by: users.owner.id, source }),
  },
  {
    name: 'service_records.status',
    allowed: ['scheduled', 'in_progress', 'completed', 'cancelled'],
    insert: (status) =>
      viaSvc('service_records', { workshop_id: ownerWorkshop, vehicle_id: vehicle, status }, (id) => cleanup.trackServiceRecord(id)),
  },
  {
    name: 'reminders.trigger',
    allowed: ['date', 'mileage'],
    insert: async (trigger) => {
      const rec = await makeServiceRecord(users.owner, cleanup, ownerWorkshop, vehicle)
      return insertReminder({ lead_days: 7, trigger }, ownerWorkshop, vehicle, rec)
    },
  },
  {
    name: 'reminders.status',
    allowed: ['queued', 'sent', 'delivered', 'failed', 'replied', 'booked', 'opted_out'],
    insert: async (status) => {
      const rec = await makeServiceRecord(users.owner, cleanup, ownerWorkshop, vehicle)
      return insertReminder({ lead_days: 7, status }, ownerWorkshop, vehicle, rec)
    },
  },
  {
    name: 'reminders.outcome',
    allowed: ['returned', 'not_returned', 'pending'],
    insert: async (outcome) => {
      const rec = await makeServiceRecord(users.owner, cleanup, ownerWorkshop, vehicle)
      return insertReminder({ lead_days: 7, outcome }, ownerWorkshop, vehicle, rec)
    },
  },
  {
    name: 'customer_replies.capture_method',
    allowed: ['share', 'paste'],
    insert: (capture_method) =>
      viaSvc('customer_replies', { workshop_id: ownerWorkshop, reminder_id: baseReminder, capture_method }, (id) => cleanup.trackCustomerReply(id)),
  },
  {
    name: 'customer_replies.ai_category',
    allowed: ['book', 'reschedule', 'unhappy', 'stop', 'other'],
    insert: (ai_category) =>
      viaSvc('customer_replies', { workshop_id: ownerWorkshop, reminder_id: baseReminder, ai_category }, (id) => cleanup.trackCustomerReply(id)),
  },
]

describe('Property 5: enum membership validation', () => {
  it('every enum column accepts a string iff it is in the column\'s fixed set', async () => {
    // **Validates: Requirements 3.4**
    const valueFor = (col: EnumColumn) =>
      fc.oneof(
        fc.constantFrom(...col.allowed),
        fc.string({ maxLength: 20 }),
        // Near-misses: wrong case, padding, truncation.
        fc.constantFrom(...col.allowed).chain((v) =>
          fc.constantFrom(v.toUpperCase(), ` ${v}`, `${v} `, v.slice(0, -1), `${v}x`, ''),
        ),
      )
    const arb = fc.constantFrom(...enumColumns).chain((col) => fc.tuple(fc.constant(col), valueFor(col)))
    // Guarantees every column sees each of its allowed values and one invalid value at least once,
    // on top of the 100 random runs.
    const examples = enumColumns.flatMap((col) =>
      [...col.allowed, '__invalid__'].map((v) => [[col, v]] as [[EnumColumn, string]]),
    )
    await fc.assert(
      fc.asyncProperty(arb, async ([col, value]) => {
        const res = await col.insert(value)
        if (col.allowed.includes(value)) assert.equal(res.error, null, `${col.name}: '${value}' should be accepted: ${res.error?.message}`)
        else assert.ok(res.error, `${col.name}: '${value}' should be rejected`)
      }),
      { numRuns: NUM_RUNS, examples },
    )
  })
})

// --- Property 12 ------------------------------------------------------------
describe('Property 12: reminders update scope', () => {
  it('only status, outcome, sent_at, channel, booked_for can be updated, alone or combined', async () => {
    // **Validates: Requirements 12.1, 12.9**
    const allowedPatch = {
      status: fc.constantFrom('queued', 'sent', 'delivered', 'failed', 'replied', 'booked', 'opted_out'),
      outcome: fc.constantFrom('returned', 'not_returned', 'pending'),
      sent_at: fc.date({ min: new Date('2020-01-01'), max: new Date('2040-01-01'), noInvalidDate: true }).map((d) => d.toISOString()),
      channel: fc.constantFrom('whatsapp', 'sms'),
      booked_for: fc.date({ min: new Date('2020-01-01'), max: new Date('2040-01-01'), noInvalidDate: true }).map((d) => d.toISOString()),
    }
    const forbiddenPatch = {
      vehicle_id: fc.constant('other-vehicle'),
      service_record_id: fc.constant('other-record'),
      trigger: fc.constantFrom('date', 'mileage'),
      lead_days: fc.constantFrom(...LEAD_DAYS),
      due_on: fc.constantFrom('2031-01-01', '2032-02-02'),
      workshop_id: fc.constant('other-workshop'),
      created_at: fc.constantFrom('2020-01-01T00:00:00Z', '2035-01-01T00:00:00Z'),
    }
    const allowedKeys = Object.keys(allowedPatch) as (keyof typeof allowedPatch)[]
    const forbiddenKeys = Object.keys(forbiddenPatch) as (keyof typeof forbiddenPatch)[]
    const arb = fc.record({
      caller: fc.constantFrom('owner', ...ROLES, 'other'),
      // Spec 4a (M2) rules, which have their own tests: a move to 'sent' is on WhatsApp, and a
      // 'booked' status carries a booked_for time. Everything else is generated as before.
      allowed: fc.record(allowedPatch, { requiredKeys: [] }).chain((a) =>
        fc.date({ min: new Date('2020-01-01'), max: new Date('2040-01-01'), noInvalidDate: true }).map((d) => {
          const patch: Record<string, unknown> = { ...a }
          if (patch.status === 'sent') patch.channel = 'whatsapp'
          if (patch.status === 'booked' && !patch.booked_for) patch.booked_for = d.toISOString()
          return patch as typeof a
        }),
      ),
      forbidden: fc.record(forbiddenPatch, { requiredKeys: [] }),
    }).filter((r) => Object.keys(r.allowed).length + Object.keys(r.forbidden).length > 0)

    await fc.assert(
      fc.asyncProperty(arb, async ({ caller, allowed, forbidden }) => {
        // A fresh reminder, vehicle and record per run, so "other" ids are always valid and distinct.
        const rec = await makeServiceRecord(users.owner, cleanup, ownerWorkshop, vehicle)
        const veh2 = await makeVehicle(users.owner, cleanup, ownerWorkshop, customer)
        const rec2 = await makeServiceRecord(users.owner, cleanup, ownerWorkshop, veh2)
        const id = await makeReminder(cleanup, ownerWorkshop, vehicle, rec, { lead_days: 30, status: 'queued' })
        const read = async () =>
          (await svc.from('reminders').select('*').eq('id', id).single()).data as Record<string, unknown>
        const original = await read()

        const resolved: Record<string, unknown> = { ...forbidden }
        if ('vehicle_id' in forbidden) resolved.vehicle_id = veh2
        if ('service_record_id' in forbidden) resolved.service_record_id = rec2
        if ('workshop_id' in forbidden) resolved.workshop_id = otherWorkshop
        const patch = { ...allowed, ...resolved }

        const res = await users[caller].client.from('reminders').update(patch).eq('id', id).select()
        const now = await read()
        const hasForbidden = forbiddenKeys.some((k) => k in forbidden)
        const isStaff = caller !== 'mechanic' && caller !== 'other'

        if (hasForbidden) {
          assert.ok(res.error, `update of ${Object.keys(patch).join(',')} by ${caller} must be rejected`)
          assert.deepEqual(now, original, 'row must be unchanged after a rejected update')
        } else if (isStaff) {
          assert.equal(res.error, null, `${caller} update of ${Object.keys(patch).join(',')}: ${res.error?.message}`)
          assert.equal(res.data?.length, 1)
          for (const k of allowedKeys) {
            if (!(k in allowed)) {
              assert.deepEqual(now[k], original[k], `${k} must be untouched`)
            } else if (k === 'sent_at' || k === 'booked_for') {
              assert.equal(Date.parse(now[k] as string), Date.parse(allowed[k] as string), k)
            } else {
              assert.equal(now[k], allowed[k], k)
            }
          }
        } else {
          // Mechanic and non-member have no policy path: nothing may change.
          assert.ok(res.error || (res.data?.length ?? 0) === 0, `${caller} must not update reminders`)
          assert.deepEqual(now, original)
        }
      }),
      { numRuns: NUM_RUNS },
    )
  })
})

// --- Property 2 (reminders, customer_replies) -------------------------------
describe('Property 2: no workshop_id reassignment on reminders and customer_replies', () => {
  it('moving a row to another workshop is rejected for every caller, including service_role on reminders', async () => {
    // **Validates: Requirements 2.5**
    const owner = users.owner
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom('member-of-both', 'member-of-source-only', 'service-role'),
        fc.constantFrom('reminders', 'customer_replies'),
        async (scenario, table) => {
          const source = await makeWorkshop(owner, cleanup)
          const dest = scenario === 'member-of-both' ? await makeWorkshop(owner, cleanup) : otherWorkshop
          const cust = await makeCustomer(owner, cleanup, source)
          const veh = await makeVehicle(owner, cleanup, source, cust)
          const rec = await makeServiceRecord(owner, cleanup, source, veh)
          const reminder = await makeReminder(cleanup, source, veh, rec)
          const rowId = table === 'reminders' ? reminder : await makeCustomerReply(owner, cleanup, source, reminder)
          const client = scenario === 'service-role' ? svc : owner.client
          const res = await client.from(table).update({ workshop_id: dest }).eq('id', rowId).select()
          assert.ok(res.error || (res.data?.length ?? 0) === 0, 'reassignment must not go through')
          // service_role has every grant, so only the trigger can stop it. customer_replies is also covered
          // by the same trigger; only reminders is required by the spec for the service_role case.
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

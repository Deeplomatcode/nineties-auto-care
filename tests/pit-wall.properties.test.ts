// Spec 4a task 4.1: Properties 1, 2, 3, 4, 5, 12 and 14, plus fixed examples, for src/lib/pitWall.ts.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fc from 'fast-check'
import {
  buildPitWall, countByStatus, cycleOutcomes, cycleState, cycleStatus, formatDelta, isLostToFollowUp, needsActionText,
  rankRows, rateForEstimate, sortRows, STATUS_ORDER,
  type CycleFacts, type PitWallInput, type QueueRow, type QueueStatus, type ReminderRow,
} from '../src/lib/pitWall.ts'
// @ts-expect-error plain .mjs module with JSDoc types only
import { loadKmPerDaySnapshot } from '../functions/daily-reminder-job/steps.mjs'

const NUM_RUNS = Number(process.env.PBT_NUM_RUNS ?? 100)
const DAY = 86_400_000
const NOW = new Date('2026-12-15T09:00:00Z')
const ago = (days: number) => new Date(NOW.getTime() - days * DAY).toISOString()
const dateIn = (days: number) => new Date(NOW.getTime() + 3_600_000 + days * DAY).toISOString().slice(0, 10)

let seq = 0
function reminder(p: Partial<ReminderRow> = {}): ReminderRow {
  seq++
  return {
    id: p.id ?? `r${String(seq).padStart(5, '0')}`,
    vehicle_id: 'v1', service_record_id: 's1', trigger: 'date', lead_days: 7, due_on: null,
    status: 'queued', outcome: 'pending', sent_at: null, channel: null, booked_for: null,
    created_at: ago(1), ...p,
  }
}

const reminderArb = fc.record({
  lead_days: fc.constantFrom(30, 14, 7, 0),
  status: fc.constantFrom('queued', 'sent', 'delivered', 'replied', 'booked', 'failed'),
  outcome: fc.constantFrom('pending', 'pending', 'not_returned', 'returned'),
  sentDaysAgo: fc.option(fc.integer({ min: 0, max: 30 }), { nil: null }),
  createdDaysAgo: fc.integer({ min: 0, max: 60 }),
}).map((r) => reminder({
  lead_days: r.lead_days, status: r.status, outcome: r.outcome,
  sent_at: r.sentDaysAgo === null ? null : ago(r.sentDaysAgo + 0.01),
  booked_for: r.status === 'booked' ? ago(-3) : null,
  created_at: ago(r.createdDaysAgo),
}))

const cycleArb = fc.record({
  reminders: fc.array(reminderArb, { minLength: 1, maxLength: 5 }),
  replyMask: fc.array(fc.boolean(), { minLength: 5, maxLength: 5 }),
  effectiveDays: fc.option(fc.integer({ min: -60, max: 60 }), { nil: null }),
}).map(({ reminders, replyMask, effectiveDays }) => ({
  reminders,
  replyReminderIds: new Set(reminders.filter((_, i) => replyMask[i]).map((r) => r.id)),
  effectiveDays,
} as CycleFacts))

/** Reference for Requirement 11, written independently of the implementation. */
function refLost(c: CycleFacts): boolean {
  const zeros = c.reminders.filter((r) => r.lead_days === 0 && r.sent_at !== null)
  if (zeros.length === 0) return false
  const zero = zeros[0]
  return NOW.getTime() - Date.parse(zero.sent_at!) > 7 * DAY
    && !c.reminders.some((r) => c.replyReminderIds.has(r.id))
    && !c.reminders.some((r) => r.status === 'booked')
    && !c.reminders.some((r) => r.outcome === 'returned')
}

/** Reference for Requirement 2, in the order the requirement lists it. */
function refStatus(c: CycleFacts): QueueStatus {
  if (c.reminders.some((r) => r.outcome === 'not_returned')) return 'lost'
  if (refLost(c)) return 'lost'
  if (c.reminders.some((r) => r.status === 'booked')) return 'booked'
  const lead = [...c.reminders].sort((a, b) => a.lead_days - b.lead_days || Date.parse(b.created_at) - Date.parse(a.created_at) || a.id.localeCompare(b.id))[0]
  if (['sent', 'delivered', 'replied'].includes(lead.status ?? '')) return 'contacted'
  if (c.effectiveDays !== null && c.effectiveDays < 0) return 'overdue'
  return 'due_soon'
}

test('Property 1: cycleStatus follows Requirement 2\'s precedence exactly', () => {
  fc.assert(fc.property(cycleArb, (c) => cycleStatus(c, NOW) === refStatus(c)), { numRuns: NUM_RUNS })
})

test('Property 5: isLostToFollowUp is the 7-day, no-reply, not-booked, not-returned rule, and false if the 0-day was never sent', () => {
  fc.assert(fc.property(cycleArb, (c) => isLostToFollowUp(c, NOW) === refLost(c)), { numRuns: NUM_RUNS })
  const unsent = { reminders: [reminder({ lead_days: 0, sent_at: null })], replyReminderIds: new Set<string>(), effectiveDays: -30 }
  assert.equal(isLostToFollowUp(unsent, NOW), false)
  assert.equal(cycleStatus(unsent, NOW), 'overdue', 'an unsent 0-day reminder stays Overdue')
  const justUnder = { reminders: [reminder({ lead_days: 0, status: 'sent', sent_at: ago(7) })], replyReminderIds: new Set<string>(), effectiveDays: -8 }
  assert.equal(isLostToFollowUp(justUnder, NOW), false, 'exactly 7 days is not "more than 7 days"')
  const over = { ...justUnder, reminders: [reminder({ lead_days: 0, status: 'sent', sent_at: ago(7.01) })] }
  assert.equal(isLostToFollowUp(over, NOW), true)
})

test('Property 14: Reopen gives the status the cycle would have with no not_returned reminder', () => {
  fc.assert(
    fc.property(cycleArb, (c) => {
      // Reopen writes pending over every not_returned reminder (and nothing else).
      const reopened = { ...c, reminders: c.reminders.map((r) => (r.outcome === 'not_returned' ? { ...r, outcome: 'pending' } : r)) }
      // The reference applies Requirement 2 to the same cycle with the not_returned rule removed.
      const withoutMarkedRule = (x: CycleFacts): QueueStatus => (refLost(x) ? 'lost' : refStatus({ ...x, reminders: x.reminders.map((r) => ({ ...r, outcome: r.outcome === 'not_returned' ? 'pending' : r.outcome })) }))
      return cycleStatus(reopened, NOW) === withoutMarkedRule(c)
        && cycleState(reopened, NOW).lostKind !== 'marked'
    }),
    { numRuns: NUM_RUNS },
  )
})

// ---- Property 2: one row per Due_Cycle ----
const workshopArb = fc.array(
  fc.record({
    records: fc.array(fc.record({
      status: fc.constantFrom('completed', 'completed', 'cancelled', 'scheduled'),
      offset: fc.option(fc.integer({ min: 0, max: 400 }), { nil: null }),
      reminders: fc.array(fc.record({
        lead_days: fc.constantFrom(30, 14, 7, 0),
        status: fc.constantFrom('queued', 'sent', 'booked', 'opted_out'),
        outcome: fc.constantFrom('pending', 'returned', 'not_returned'),
      }), { maxLength: 3 }),
    }), { maxLength: 3 }),
  }),
  { maxLength: 5 },
).map((vehicles) => {
  const input: PitWallInput = { reminders: [], serviceRecords: [], vehicles: [], customers: [], consents: [], readings: [], replyReminderIds: [] }
  vehicles.forEach((v, vi) => {
    const vehicleId = `v${vi}`
    input.vehicles.push({ id: vehicleId, customer_id: `c${vi}`, model: 'Saloon', plate_normalised: `DEM${vi}`, vehicle_use: 'private', km_per_day: 12, current_mileage: null })
    input.customers.push({ id: `c${vi}`, full_name: `Customer ${vi}`, whatsapp_e164: '+2348000000100' })
    v.records.forEach((r, ri) => {
      const id = `s${vi}-${ri}`
      input.serviceRecords.push({
        id, vehicle_id: vehicleId, status: r.status,
        last_service_date: r.offset === null ? null : dateIn(-r.offset),
        next_due_date: r.offset === null ? null : dateIn(90 - r.offset), next_due_mileage: null, service_type: 'Oil and filter change',
      })
      r.reminders.forEach((m, mi) => input.reminders.push(reminder({
        id: `m${vi}-${ri}-${mi}`, vehicle_id: vehicleId, service_record_id: id, lead_days: m.lead_days, status: m.status,
        outcome: m.outcome, booked_for: m.status === 'booked' ? ago(-2) : null, sent_at: m.status === 'sent' ? ago(1) : null,
      })))
    })
  })
  return input
})

/** Reference Due_Cycle: latest non-cancelled by last_service_date (nulls earliest), ties by id order. */
function refCycle(input: PitWallInput, vehicleId: string) {
  const recs = input.serviceRecords.filter((r) => r.vehicle_id === vehicleId && r.status !== 'cancelled')
    .sort((a, b) => a.id.localeCompare(b.id))
  let best: (typeof recs)[number] | null = null
  for (const r of recs) {
    const t = (x: string | null) => (x === null ? -Infinity : Date.parse(x))
    if (!best || t(r.last_service_date) > t(best.last_service_date)) best = r
  }
  return best
}

test('Property 2: at most one row per vehicle, always its Due_Cycle, never all-returned or opted out', () => {
  fc.assert(
    fc.property(workshopArb, (input) => {
      const rows = buildPitWall(input, NOW)
      if (new Set(rows.map((r) => r.vehicleId)).size !== rows.length) return false
      for (const v of input.vehicles) {
        const cycle = refCycle(input, v.id)
        const rems = cycle ? input.reminders.filter((r) => r.service_record_id === cycle.id) : []
        const lead = [...rems].sort((a, b) => a.lead_days - b.lead_days || Date.parse(b.created_at) - Date.parse(a.created_at) || a.id.localeCompare(b.id))[0]
        const shouldShow = !!cycle && rems.length > 0 && !rems.every((r) => r.outcome === 'returned') && lead.status !== 'opted_out'
        const row = rows.find((r) => r.vehicleId === v.id)
        if (shouldShow !== !!row) return false
        if (row && row.serviceRecordId !== cycle!.id) return false
        if (row && row.leadReminderId !== lead.id) return false
      }
      return true
    }),
    { numRuns: NUM_RUNS },
  )
})

// ---- Properties 3 and 4: ordering, ranks, counts ----
const rowArb = fc.record({
  status: fc.constantFrom<QueueStatus>(...STATUS_ORDER),
  effectiveDays: fc.option(fc.integer({ min: -40, max: 40 }), { nil: null }),
  name: fc.constantFrom('Ada', 'Bola', 'Chi', 'Dayo'),
  vehicleId: fc.uuid(),
  bookedIn: fc.integer({ min: 1, max: 20 }),
}).map((r): QueueRow => ({
  vehicleId: r.vehicleId, customerId: 'c', serviceRecordId: 's', leadReminderId: 'r', cycleReminderIds: ['r'],
  status: r.status, lostKind: r.status === 'lost' ? 'marked' : null, rank: 0, customerName: r.name, vehicleLabel: 'Saloon',
  plate: 'DEM1', mileageKm: null, effectiveDays: r.effectiveDays, trigger: 'date', reason: '', delta: '',
  bookedFor: r.status === 'booked' ? ago(-r.bookedIn) : null, whatsappE164: null, whatsappConsentGiven: true,
  dueDate: null, dueMileage: null, serviceType: 'service',
}))

test('Property 3: sortRows is a permutation ordered by Requirement 3.1–3.3; rankRows numbers 1..n', () => {
  fc.assert(
    fc.property(fc.array(rowArb, { maxLength: 25 }), (rows) => {
      const sorted = sortRows(rows)
      if (sorted.length !== rows.length) return false
      if ([...sorted.map((r) => r.vehicleId)].sort().join() !== [...rows.map((r) => r.vehicleId)].sort().join()) return false
      const days = (r: QueueRow) => r.effectiveDays ?? Infinity
      for (let i = 1; i < sorted.length; i++) {
        const a = sorted[i - 1], b = sorted[i]
        const sa = STATUS_ORDER.indexOf(a.status), sb = STATUS_ORDER.indexOf(b.status)
        if (sa > sb) return false
        if (sa < sb) continue
        const ka = a.status === 'booked' ? Date.parse(a.bookedFor!) : days(a)
        const kb = b.status === 'booked' ? Date.parse(b.bookedFor!) : days(b)
        if (ka > kb) return false
        if (ka === kb && a.customerName > b.customerName) return false
        if (ka === kb && a.customerName === b.customerName && a.vehicleId > b.vehicleId) return false
      }
      return rankRows(sorted).every((r, i) => r.rank === i + 1)
    }),
    { numRuns: NUM_RUNS },
  )
})

test('Property 4: needsAction is overdue + due soon, and the counts sum to the row count', () => {
  fc.assert(
    fc.property(fc.array(rowArb, { maxLength: 25 }), (rows) => {
      const c = countByStatus(rows)
      return c.needsAction === rows.filter((r) => r.status === 'overdue' || r.status === 'due_soon').length
        && STATUS_ORDER.reduce((s, k) => s + c[k], 0) === rows.length
    }),
    { numRuns: NUM_RUNS },
  )
})

// ---- Property 12: the screen and the Reminder_Job use the same rate ----
test('Property 12: rateForEstimate matches the Reminder_Job\'s rate rule for every vehicle use and stored rate', async () => {
  const uses = ['private', 'ride_hailing', 'commercial', 'fleet', null, 'spaceship']
  const stored = [null, 0, 7, 45.5, '90']
  const vehicles = uses.flatMap((u, i) => stored.map((k, j) => ({ id: `v${i}-${j}`, vehicle_use: u, km_per_day: k })))
  const fake = {
    from: () => ({
      select: () => ({ order: () => ({ range: async () => ({ data: vehicles, error: null }) }) }),
    }),
  }
  const snapshot: Map<string, number> = await loadKmPerDaySnapshot(fake)
  for (const v of vehicles) {
    assert.equal(rateForEstimate(v.km_per_day as number | string | null, v.vehicle_use), snapshot.get(v.id), JSON.stringify(v))
  }
})

// ---- Fixed examples ----
function single(opts: { reminders: Partial<ReminderRow>[]; nextDueDate?: string | null; nextDueMileage?: number | null; reading?: { km: number; daysAgo: number } | null; kmPerDay?: number }): QueueRow | undefined {
  const input: PitWallInput = {
    vehicles: [{ id: 'v1', customer_id: 'c1', model: 'Saloon', plate_normalised: 'DEM101AA', vehicle_use: 'private', km_per_day: opts.kmPerDay ?? 30, current_mileage: 58000 }],
    customers: [{ id: 'c1', full_name: 'Adeola Fagbenle', whatsapp_e164: '+2348000000101' }],
    consents: [{ customer_id: 'c1', channel: 'whatsapp', status: 'given' }],
    serviceRecords: [{ id: 's1', vehicle_id: 'v1', status: 'completed', last_service_date: dateIn(-80), next_due_date: opts.nextDueDate === undefined ? null : opts.nextDueDate, next_due_mileage: opts.nextDueMileage ?? null, service_type: 'Oil and filter change' }],
    readings: opts.reading ? [{ vehicle_id: 'v1', reading_km: opts.reading.km, read_at: ago(opts.reading.daysAgo), error_pct: null }] : [],
    reminders: opts.reminders.map((r) => reminder(r)),
    replyReminderIds: [],
  }
  return buildPitWall(input, NOW)[0]
}

test('examples: every reason string in design.md', () => {
  assert.equal(single({ reminders: [{ lead_days: 0 }], nextDueDate: dateIn(-12) })?.reason, 'Overdue by 12 days')
  assert.equal(single({ reminders: [{ lead_days: 0 }], nextDueDate: dateIn(-1) })?.reason, 'Overdue by 1 day')
  assert.equal(single({ reminders: [{ lead_days: 7 }], nextDueDate: dateIn(5) })?.reason, 'Due in 5 days')
  assert.equal(single({ reminders: [{ lead_days: 0 }], nextDueDate: dateIn(0) })?.reason, 'Due today')
  assert.equal(single({ reminders: [{ lead_days: 0 }], nextDueMileage: 61000, reading: { km: 61000, daysAgo: 10 }, kmPerDay: 30 })?.reason,
    'Due now by mileage (about 61,300 km)')
  assert.equal(single({ reminders: [{ lead_days: 30 }], nextDueMileage: 61000, reading: { km: 60600, daysAgo: 0 }, kmPerDay: 30 })?.reason,
    'Due in about 400 km')
  assert.equal(single({ reminders: [{ lead_days: 7, status: 'sent', sent_at: ago(3) }], nextDueDate: dateIn(4) })?.reason,
    'Contacted 3 days ago \u2014 Due in 4 days')
  assert.equal(single({ reminders: [{ lead_days: 7, status: 'booked', booked_for: '2026-12-18T09:00:00Z' }], nextDueDate: dateIn(4) })?.reason,
    'Booked Fri 18 Dec, 10:00')
  assert.equal(single({ reminders: [{ lead_days: 0, outcome: 'not_returned', status: 'sent', sent_at: ago(20) }], nextDueDate: dateIn(-25) })?.reason, 'Marked lost')
  assert.equal(single({ reminders: [{ lead_days: 0, status: 'sent', sent_at: ago(20) }], nextDueDate: dateIn(-28) })?.reason, 'No response')
  assert.equal(single({ reminders: [{ lead_days: 7 }], nextDueDate: null })?.reason, 'Due \u2014 no date or mileage on file')
})

test('examples: deltas, the needs-action line, and the overdue status', () => {
  assert.equal(formatDelta(9), '+9 days')
  assert.equal(formatDelta(-12), '\u221212 days')
  assert.equal(formatDelta(1), '+1 day')
  assert.equal(formatDelta(0), '0 days')
  assert.equal(formatDelta(null), '')
  assert.equal(needsActionText(1), '1 car needs action today')
  assert.equal(needsActionText(0), '0 cars need action today')
  assert.equal(needsActionText(4), '4 cars need action today')
  const row = single({ reminders: [{ lead_days: 0 }], nextDueDate: dateIn(-12) })
  assert.equal(row?.status, 'overdue')
  assert.equal(row?.delta, '\u221212 days')
  assert.equal(row?.customerName, 'Adeola Fagbenle')
  assert.equal(row?.whatsappConsentGiven, true)
})

test('a booked cycle with a newer queued 0-day reminder still shows Booked', () => {
  const row = single({
    reminders: [
      { id: 'r-booked', lead_days: 7, status: 'booked', booked_for: ago(-2), created_at: ago(5) },
      { id: 'r-zero', lead_days: 0, status: 'queued', created_at: ago(0.5) },
    ],
    nextDueDate: dateIn(-1),
  })
  assert.equal(row?.status, 'booked')
  assert.equal(row?.leadReminderId, 'r-zero', 'the 0-day reminder is the lead; Booked wins by precedence')
})

test('cycleOutcomes: returned, marked lost and no-response cycles feed the Return rate; open cycles do not', () => {
  const input: PitWallInput = {
    vehicles: [], customers: [], consents: [], readings: [], serviceRecords: [], replyReminderIds: ['reply-1'],
    reminders: [
      reminder({ service_record_id: 'a', outcome: 'returned' }),
      reminder({ service_record_id: 'b', outcome: 'not_returned' }),
      reminder({ service_record_id: 'c', lead_days: 0, status: 'sent', sent_at: ago(10) }),
      reminder({ id: 'reply-1', service_record_id: 'd', lead_days: 0, status: 'sent', sent_at: ago(10) }),
      reminder({ service_record_id: 'e', lead_days: 7 }),
    ],
  }
  const outcomes = cycleOutcomes(input, NOW)
  assert.equal(outcomes.filter((o) => o.returned).length, 1)
  assert.equal(outcomes.filter((o) => o.lost).length, 2, 'marked lost (b) and no response (c); d has a reply, e is open')
})

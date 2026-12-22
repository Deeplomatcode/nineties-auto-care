// The Pit Wall queue (Spec 4a): turns the rows a staff member can read into one ranked row per car.
// Pure: no network, no DOM, no clock of its own (`now` is passed in), so every rule here is
// property-tested directly. The due calculation reuses Spec 3's functions and rate rule, so the
// screen and the nightly Reminder_Job can never disagree about whether a car is due.
import { selectDueCycle } from './dueCycle'
import { effectiveDaysToDue, estimatedCurrentMileage, wholeDaysBetween } from './effectiveDaysToDue'
import { defaultKmPerDay } from './kmPerDay'
import { formatLagosDateTime, formatWholeNumber, lagosIsoDate } from './display'
import { activeReadings } from './readings'
import type { ReplyCategory } from './replyUi'

export type QueueStatus = 'overdue' | 'due_soon' | 'contacted' | 'booked' | 'lost'
export type LostKind = 'marked' | 'no_response'
export const STATUS_ORDER: readonly QueueStatus[] = ['overdue', 'due_soon', 'contacted', 'booked', 'lost']

export interface ReminderRow {
  id: string
  vehicle_id: string
  service_record_id: string
  trigger: string | null
  lead_days: number
  due_on: string | null
  status: string | null
  outcome: string
  sent_at: string | null
  channel: string | null
  booked_for: string | null
  created_at: string
}
export interface ServiceRecordRow {
  id: string
  vehicle_id: string
  status: string | null
  last_service_date: string | null
  next_due_date: string | null
  next_due_mileage: number | string | null
  service_type: string | null
}
export interface VehicleRow {
  id: string
  customer_id: string
  model: string | null
  plate_normalised: string | null
  vehicle_use: string | null
  km_per_day: number | string | null
  current_mileage: number | null
}
export interface CustomerRow {
  id: string
  full_name: string
  whatsapp_e164: string | null
}
export interface ConsentRow {
  customer_id: string
  channel: string
  status: string
}
export interface ReadingRow {
  vehicle_id: string
  reading_km: number
  read_at: string
  error_pct: number | string | null
  /** Set when an owner or manager voided the reading. A voided reading is never used. */
  voided_at?: string | null
}
/** One stored customer reply, as the Pit Wall reads it. */
export interface ReplyRow {
  id: string
  reminder_id: string
  reply_text: string
  created_at: string
  ai_category: ReplyCategory | null
  ai_confidence: number | string | null
  ai_key_words: string[] | null
  ai_extracted_mileage: number | null
  ai_model: string | null
  final_category: ReplyCategory | null
  needs_callback: boolean
}
export interface PitWallInput {
  reminders: ReminderRow[]
  serviceRecords: ServiceRecordRow[]
  vehicles: VehicleRow[]
  customers: CustomerRow[]
  consents: ConsentRow[]
  readings: ReadingRow[]
  replyReminderIds: string[]
  /** The stored replies (not read for a mechanic). Optional so a caller with no replies can omit it. */
  replies?: ReplyRow[]
}

export interface QueueRow {
  vehicleId: string
  customerId: string
  serviceRecordId: string
  leadReminderId: string
  cycleReminderIds: string[]
  status: QueueStatus
  lostKind: LostKind | null
  rank: number
  customerName: string
  vehicleLabel: string
  plate: string
  mileageKm: number | null
  effectiveDays: number | null
  trigger: 'date' | 'mileage' | null
  reason: string
  delta: string
  bookedFor: string | null
  whatsappE164: string | null
  whatsappConsentGiven: boolean
  dueDate: string | null
  dueMileage: number | null
  serviceType: string
  /** The newest reply stored against any reminder of this cycle, or null. */
  newestReply: ReplyRow | null
  /** "Needs a call": a reply of this cycle still has its call-back flag set. */
  needsCall: boolean
  /** The newest flagged reply, the one "Call done" clears. Null when nothing is flagged. */
  callbackReplyId: string | null
  /** "Wants another day": the newest reply was confirmed as reschedule. */
  wantsAnotherDay: boolean
}

/** What the status rules need to know about one cycle. */
export interface CycleFacts {
  reminders: ReminderRow[]
  replyReminderIds: ReadonlySet<string>
  effectiveDays: number | null
}

const DAY_MS = 86_400_000
const CONTACTED = new Set(['sent', 'delivered', 'replied'])

const toNumber = (v: number | string | null | undefined): number | null =>
  v === null || v === undefined || v === '' ? null : Number(v)

/** The rate an estimate uses: the stored km_per_day, else the vehicle use's D23 default, else
 * private's. The same rule as `effectiveRate` in functions/daily-reminder-job/steps.mjs. */
export function rateForEstimate(kmPerDay: number | string | null, vehicleUse: string | null): number {
  const stored = toNumber(kmPerDay)
  if (stored !== null && !Number.isNaN(stored)) return stored
  return defaultKmPerDay(vehicleUse) ?? (defaultKmPerDay('private') as number)
}

/** The most urgent reminder of a cycle: smallest lead_days, then the newest. */
export function leadReminder(reminders: readonly ReminderRow[]): ReminderRow {
  return [...reminders].sort(
    (a, b) => a.lead_days - b.lead_days || Date.parse(b.created_at) - Date.parse(a.created_at) || a.id.localeCompare(b.id),
  )[0]
}

/** Requirement 11: the 0-day reminder was sent more than 7 days ago, with no reply, no booking and
 * no return. Never true when the 0-day reminder was not sent. */
export function isLostToFollowUp(cycle: CycleFacts, now: Date): boolean {
  const zero = cycle.reminders.find((r) => r.lead_days === 0 && r.sent_at)
  if (!zero) return false
  if (now.getTime() - Date.parse(zero.sent_at as string) <= 7 * DAY_MS) return false
  if (cycle.reminders.some((r) => cycle.replyReminderIds.has(r.id))) return false
  if (cycle.reminders.some((r) => r.status === 'booked')) return false
  if (cycle.reminders.some((r) => r.outcome === 'returned')) return false
  return true
}

/** Requirement 2, in order: marked lost, no response, booked, contacted, overdue, due soon. */
export function cycleState(cycle: CycleFacts, now: Date): { status: QueueStatus; lostKind: LostKind | null } {
  if (cycle.reminders.some((r) => r.outcome === 'not_returned')) return { status: 'lost', lostKind: 'marked' }
  if (isLostToFollowUp(cycle, now)) return { status: 'lost', lostKind: 'no_response' }
  if (cycle.reminders.some((r) => r.status === 'booked')) return { status: 'booked', lostKind: null }
  if (CONTACTED.has(leadReminder(cycle.reminders).status ?? '')) return { status: 'contacted', lostKind: null }
  if (cycle.effectiveDays !== null && cycle.effectiveDays < 0) return { status: 'overdue', lostKind: null }
  return { status: 'due_soon', lostKind: null }
}

export function cycleStatus(cycle: CycleFacts, now: Date): QueueStatus {
  return cycleState(cycle, now).status
}

const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'}`
const round100 = (n: number) => Math.round(n / 100) * 100

/** "+9 days", "−12 days" (true minus sign), "0 days"; "" when there is no figure. */
export function formatDelta(days: number | null): string {
  if (days === null) return ''
  if (days === 0) return '0 days'
  return `${days > 0 ? '+' : '\u2212'}${plural(Math.abs(days), 'day')}`
}

interface DueFacts {
  effectiveDays: number | null
  trigger: 'date' | 'mileage' | null
  estimateKm: number | null
  dueMileage: number | null
}

/** The date or mileage part of a reason (Requirement 4.2). */
export function dueReason(f: DueFacts): string {
  if (f.effectiveDays === null || f.trigger === null) return 'Due \u2014 no date or mileage on file'
  const n = Math.abs(f.effectiveDays)
  if (f.trigger === 'date') {
    if (f.effectiveDays < 0) return `Overdue by ${plural(n, 'day')}`
    return f.effectiveDays === 0 ? 'Due today' : `Due in ${plural(n, 'day')}`
  }
  const remaining = f.dueMileage !== null && f.estimateKm !== null ? f.dueMileage - f.estimateKm : null
  if (f.effectiveDays < 0 || remaining === null || remaining <= 0) {
    return f.estimateKm === null ? 'Due now by mileage' : `Due now by mileage (about ${formatWholeNumber(round100(f.estimateKm))} km)`
  }
  return `Due in about ${formatWholeNumber(Math.max(100, round100(remaining)))} km`
}

/** The full reason a row shows for its status. */
export function rowReason(
  state: { status: QueueStatus; lostKind: LostKind | null },
  due: DueFacts,
  lead: ReminderRow,
  bookedFor: string | null,
  now: Date,
): string {
  if (state.status === 'lost') return state.lostKind === 'marked' ? 'Marked lost' : 'No response'
  if (state.status === 'booked') return `Booked ${formatLagosDateTime(bookedFor)}`
  if (state.status === 'contacted' && lead.sent_at) {
    const days = wholeDaysBetween(lagosIsoDate(new Date(lead.sent_at)), lagosIsoDate(now))
    const when = days <= 0 ? 'Contacted today' : `Contacted ${plural(days, 'day')} ago`
    return `${when} \u2014 ${dueReason(due)}`
  }
  return dueReason(due)
}

function groupBy<T>(rows: readonly T[], key: (r: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>()
  for (const r of rows) {
    const k = key(r)
    const list = m.get(k)
    if (list) list.push(r)
    else m.set(k, [r])
  }
  return m
}

/** Newest first: latest created_at, then the larger id so a tie is stable. */
export function newestFirst(a: ReplyRow, b: ReplyRow): number {
  return Date.parse(b.created_at) - Date.parse(a.created_at) || b.id.localeCompare(a.id)
}

/** The reply facts one row shows, from the replies of its cycle. */
export function replyFacts(
  cycleReminderIds: readonly string[],
  repliesByReminder: ReadonlyMap<string, ReplyRow[]>,
): Pick<QueueRow, 'newestReply' | 'needsCall' | 'callbackReplyId' | 'wantsAnotherDay'> {
  const replies = cycleReminderIds.flatMap((id) => repliesByReminder.get(id) ?? []).sort(newestFirst)
  const newest = replies[0] ?? null
  const flagged = replies.find((r) => r.needs_callback) ?? null
  return {
    newestReply: newest,
    needsCall: flagged !== null,
    callbackReplyId: flagged?.id ?? null,
    wantsAnotherDay: newest?.final_category === 'reschedule',
  }
}

/** Requirement 1: one row per vehicle whose Due_Cycle has reminders, not all returned, lead not opted out. */
export function buildPitWall(input: PitWallInput, now: Date): QueueRow[] {
  const today = lagosIsoDate(now)
  const replies = new Set(input.replyReminderIds)
  const remindersByRecord = groupBy(input.reminders, (r) => r.service_record_id)
  const recordsByVehicle = groupBy(input.serviceRecords, (r) => r.vehicle_id)
  const customerById = new Map(input.customers.map((c) => [c.id, c]))
  const latestReading = new Map<string, ReadingRow>()
  const repliesByReminder = groupBy(input.replies ?? [], (r) => r.reminder_id)
  // A voided reading is never the latest reading (Requirement 12.13).
  for (const r of activeReadings(input.readings)) {
    const cur = latestReading.get(r.vehicle_id)
    if (!cur || Date.parse(r.read_at) > Date.parse(cur.read_at)) latestReading.set(r.vehicle_id, r)
  }
  const whatsappGiven = new Set(
    input.consents.filter((c) => c.channel === 'whatsapp' && c.status === 'given').map((c) => c.customer_id),
  )

  const rows: QueueRow[] = []
  for (const vehicle of input.vehicles) {
    const records = recordsByVehicle.get(vehicle.id) ?? []
    // service_records has no created_at; id order keeps a full tie deterministic (as the job does).
    const candidates = [...records].sort((a, b) => a.id.localeCompare(b.id)).map((r) => ({ ...r, status: r.status ?? '', created_at: '' }))
    const cycle = selectDueCycle(candidates)
    if (!cycle) continue
    const reminders = remindersByRecord.get(cycle.id) ?? []
    if (reminders.length === 0) continue
    if (reminders.every((r) => r.outcome === 'returned')) continue
    const lead = leadReminder(reminders)
    if (lead.status === 'opted_out') continue

    const rate = rateForEstimate(vehicle.km_per_day, vehicle.vehicle_use)
    const reading = latestReading.get(vehicle.id)
    const estimateKm = reading
      ? estimatedCurrentMileage(Number(reading.reading_km), rate, Math.max(0, wholeDaysBetween(lagosIsoDate(new Date(reading.read_at)), today)))
      : null
    const dueMileage = toNumber(cycle.next_due_mileage)
    const effective = effectiveDaysToDue({
      nextDueDate: cycle.next_due_date,
      nextDueMileage: dueMileage,
      estimatedCurrentMileage: estimateKm,
      kmPerDay: rate,
      today,
    })
    const effectiveDays = effective ? effective.days : null
    const trigger = effective ? effective.trigger : null
    const state = cycleState({ reminders, replyReminderIds: replies, effectiveDays }, now)
    const booked = [...reminders].filter((r) => r.status === 'booked').sort((a, b) => a.lead_days - b.lead_days)[0]
    const bookedFor = booked?.booked_for ?? null
    const customer = customerById.get(vehicle.customer_id)
    const due: DueFacts = { effectiveDays, trigger, estimateKm, dueMileage }

    rows.push({
      vehicleId: vehicle.id,
      customerId: vehicle.customer_id,
      serviceRecordId: cycle.id,
      leadReminderId: lead.id,
      cycleReminderIds: reminders.map((r) => r.id).sort(),
      status: state.status,
      lostKind: state.lostKind,
      rank: 0,
      customerName: customer?.full_name ?? 'Unknown customer',
      vehicleLabel: vehicle.model ?? 'Car',
      plate: vehicle.plate_normalised ?? '',
      mileageKm: estimateKm ?? vehicle.current_mileage ?? null,
      effectiveDays,
      trigger,
      reason: rowReason(state, due, lead, bookedFor, now),
      delta: formatDelta(effectiveDays),
      bookedFor,
      whatsappE164: customer?.whatsapp_e164 ?? null,
      whatsappConsentGiven: whatsappGiven.has(vehicle.customer_id),
      dueDate: cycle.next_due_date,
      dueMileage,
      serviceType: cycle.service_type ?? 'service',
      ...replyFacts(reminders.map((r) => r.id), repliesByReminder),
    })
  }
  return sortRows(rows)
}

const byDays = (a: QueueRow, b: QueueRow) => {
  const x = a.effectiveDays ?? Number.POSITIVE_INFINITY
  const y = b.effectiveDays ?? Number.POSITIVE_INFINITY
  return x === y ? 0 : x < y ? -1 : 1
}
const byName = (a: QueueRow, b: QueueRow) => (a.customerName < b.customerName ? -1 : a.customerName > b.customerName ? 1 : 0)
const byId = (a: QueueRow, b: QueueRow) => (a.vehicleId < b.vehicleId ? -1 : a.vehicleId > b.vehicleId ? 1 : 0)
const byBooked = (a: QueueRow, b: QueueRow) =>
  (a.bookedFor ? Date.parse(a.bookedFor) : Number.POSITIVE_INFINITY) - (b.bookedFor ? Date.parse(b.bookedFor) : Number.POSITIVE_INFINITY)

/** Requirement 3.1–3.3. Returns a new array; the input is not changed. */
export function sortRows(rows: readonly QueueRow[]): QueueRow[] {
  return [...rows].sort((a, b) => {
    const s = STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status)
    if (s !== 0) return s
    const first = a.status === 'booked' ? byBooked(a, b) : byDays(a, b)
    return first || byName(a, b) || byId(a, b)
  })
}

/** Requirement 3.4: ranks 1..n in the order given (apply after filtering). */
export function rankRows(rows: readonly QueueRow[]): QueueRow[] {
  return rows.map((r, i) => ({ ...r, rank: i + 1 }))
}

export function countByStatus(rows: readonly QueueRow[]): Record<QueueStatus, number> & { needsAction: number } {
  const c = { overdue: 0, due_soon: 0, contacted: 0, booked: 0, lost: 0, needsAction: 0 }
  for (const r of rows) c[r.status]++
  c.needsAction = c.overdue + c.due_soon
  return c
}

/** "N cars need action today" (Requirement 3.5). */
export function needsActionText(n: number): string {
  return n === 1 ? '1 car needs action today' : `${n} cars need action today`
}

/** Every cycle (current or past) that has reminders, with whether it returned or was lost — the
 * input to the Return rate (Requirement 12.1). Lost = marked not_returned, or Lost_To_Follow_Up. */
export function cycleOutcomes(input: PitWallInput, now: Date): { returned: boolean; lost: boolean }[] {
  const replies = new Set(input.replyReminderIds)
  const out: { returned: boolean; lost: boolean }[] = []
  for (const reminders of groupBy(input.reminders, (r) => r.service_record_id).values()) {
    const returned = reminders.some((r) => r.outcome === 'returned')
    const lost = !returned && (reminders.some((r) => r.outcome === 'not_returned')
      || isLostToFollowUp({ reminders, replyReminderIds: replies, effectiveDays: null }, now))
    out.push({ returned, lost })
  }
  return out
}

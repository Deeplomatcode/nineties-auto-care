// Pit Wall data layer (Spec 4a): the reads that feed buildPitWall() and the four writes behind
// Send, Book, Mark lost and Reopen. Every call uses the signed-in user's own client, so Spec 1's
// RLS applies to each read and write exactly as it is; nothing here borrows a privilege.
//
// What this module never reads: service_costs, the consents table itself, and any customer field
// other than full_name and whatsapp_e164. It never runs for a mechanic: loadPitWall returns
// { kind: 'not_allowed' } before issuing a single request.
import type { createClient } from '@aws-amplifygen3/backend-client-js'
import type { PitWallInput, ReplyRow } from './lib/pitWall'
import { activeReadings } from './lib/readings'
import type { WorkshopRole } from './workshops'

export type PitWallClient = Pick<ReturnType<typeof createClient>, 'from'>

const PAGE_SIZE = 1000

export const LOAD_FAILED = "We couldn't load today's reminders. Check your connection and try again."
export const CONSENT_MISSING =
  "This customer hasn't agreed to WhatsApp reminders, or has withdrawn. Check their consent on the customer's page."
export const SEND_FAILED = "We couldn't mark this reminder as sent, so we haven't opened WhatsApp. Please try again."
export const BOOK_FAILED = "We couldn't save the booking. Please try again."
export const MARK_LOST_FAILED = "We couldn't mark this as lost. Please try again."
export const REOPEN_FAILED = "We couldn't reopen this car. Please try again."
export const REOPENED_NOT_BOOKED = "We reopened this car but couldn't save the booking. Please try booking again."
export const SAVE_FAILED = "We couldn't save that. Please try again."
export const CONSENT_CHECK_FAILED = "We couldn't check this customer's consent. Please try again."

/** The seven reads (design.md, with the reply and voided columns of the reply-capture spec). Exported so the mechanic-boundary test can
 * replay the same queries with a mechanic's client. */
export const PIT_WALL_READS = {
  reminders: 'id, vehicle_id, service_record_id, trigger, lead_days, due_on, status, outcome, sent_at, channel, booked_for, created_at',
  service_records: 'id, vehicle_id, status, last_service_date, next_due_date, next_due_mileage, service_type',
  vehicles: 'id, customer_id, model, plate_normalised, vehicle_use, km_per_day, current_mileage',
  customers: 'id, full_name, whatsapp_e164',
  current_consents: 'customer_id, channel, status',
  odometer_readings: 'vehicle_id, reading_km, read_at, error_pct, voided_at',
  customer_replies:
    'id, reminder_id, reply_text, created_at, ai_category, ai_confidence, ai_key_words, ai_extracted_mileage, ai_model, final_category, needs_callback',
} as const
type ReadTable = keyof typeof PIT_WALL_READS

/** Reads every row of one table for the workshop, in pages. Throws on any error (the caller turns
 * that into LOAD_FAILED; the raw message is never shown). */
export async function readAll(client: PitWallClient, table: ReadTable, workshopId: string): Promise<Record<string, unknown>[]> {
  const rows: Record<string, unknown>[] = []
  for (let from = 0; ; from += PAGE_SIZE) {
    let query = client.from(table).select(PIT_WALL_READS[table]).eq('workshop_id', workshopId)
    if (table === 'current_consents') query = query.eq('purpose', 'service_reminders')
    const { data, error } = await query.order('id').range(from, from + PAGE_SIZE - 1)
    if (error) throw new Error(`${table}: ${error.message}`)
    const page = (data ?? []) as unknown as Record<string, unknown>[]
    rows.push(...page)
    if (page.length < PAGE_SIZE) return rows
  }
}

export type LoadResult =
  | { kind: 'ok'; input: PitWallInput; vehicleCount: number }
  | { kind: 'not_allowed' }
  | { kind: 'error'; message: string }

/** Everything buildPitWall() needs for one workshop, read in parallel. */
export async function loadPitWall(client: PitWallClient, workshopId: string, role: WorkshopRole | null): Promise<LoadResult> {
  if (role === null || role === 'mechanic') return { kind: 'not_allowed' }
  try {
    const [reminders, serviceRecords, vehicles, customers, consents, readings, replies] = await Promise.all([
      readAll(client, 'reminders', workshopId),
      readAll(client, 'service_records', workshopId),
      readAll(client, 'vehicles', workshopId),
      readAll(client, 'customers', workshopId),
      readAll(client, 'current_consents', workshopId),
      readAll(client, 'odometer_readings', workshopId),
      readAll(client, 'customer_replies', workshopId),
    ])
    const input = {
      reminders, serviceRecords, vehicles, customers, consents,
      // Voided readings are dropped here, so nothing downstream can use one (Requirements 12.13, 12.14).
      readings: activeReadings(readings as { voided_at?: string | null }[]),
      replyReminderIds: replies.map((r) => r.reminder_id as string),
      replies: replies as unknown as ReplyRow[],
    } as unknown as PitWallInput
    return { kind: 'ok', input, vehicleCount: vehicles.length }
  } catch {
    return { kind: 'error', message: LOAD_FAILED }
  }
}

/** Requirement 6.1: the customer's current WhatsApp consent, read fresh when the Send sheet opens. */
export async function readWhatsAppConsent(
  client: PitWallClient,
  workshopId: string,
  customerId: string,
): Promise<{ given: boolean; error: string | null }> {
  const { data, error } = await client
    .from('current_consents')
    .select('status')
    .eq('workshop_id', workshopId)
    .eq('customer_id', customerId)
    .eq('channel', 'whatsapp')
    .eq('purpose', 'service_reminders')
  if (error) return { given: false, error: CONSENT_CHECK_FAILED }
  const rows = (data ?? []) as unknown as { status: string }[]
  return { given: rows.some((r) => r.status === 'given'), error: null }
}

export type WriteResult = { ok: true } | { ok: false; message: string }

/** Turns a backend error into the plain message for this action; never surfaces raw text. */
export function messageFor(error: { message?: string } | null, fallback: string): string {
  const text = error?.message ?? ''
  if (text.includes('channel_consent_required')) return CONSENT_MISSING
  if (/reminder_send_channel_required|reminder_channel_not_supported|booking_time_required/.test(text)) return SAVE_FAILED
  return fallback
}

/** Requirement 7.1: mark the lead reminder sent on WhatsApp. The database re-checks consent (M2). */
export async function markSent(client: PitWallClient, reminderId: string, now: Date = new Date()): Promise<WriteResult> {
  const { data, error } = await client
    .from('reminders')
    .update({ status: 'sent', channel: 'whatsapp', sent_at: now.toISOString() })
    .eq('id', reminderId)
    .select('id')
  if (error) return { ok: false, message: messageFor(error, SEND_FAILED) }
  if (!data || data.length !== 1) return { ok: false, message: SEND_FAILED }
  return { ok: true }
}

/** Requirement 8.4 and 8.6: book (or rebook) the lead reminder. */
export async function book(client: PitWallClient, reminderId: string, bookedFor: string): Promise<WriteResult> {
  const { data, error } = await client
    .from('reminders')
    .update({ status: 'booked', booked_for: bookedFor })
    .eq('id', reminderId)
    .select('id')
  if (error) return { ok: false, message: messageFor(error, BOOK_FAILED) }
  if (!data || data.length !== 1) return { ok: false, message: BOOK_FAILED }
  return { ok: true }
}

/** Requirement 9.2: one statement, so either every pending reminder of the cycle is marked or none is. */
export async function markLost(client: PitWallClient, cycleReminderIds: readonly string[]): Promise<WriteResult> {
  const { error } = await client
    .from('reminders')
    .update({ outcome: 'not_returned' })
    .in('id', [...cycleReminderIds])
    .eq('outcome', 'pending')
    .select('id')
  return error ? { ok: false, message: messageFor(error, MARK_LOST_FAILED) } : { ok: true }
}

/** Requirement 9.5: one statement setting every not_returned reminder of the cycle back to pending. */
export async function reopen(client: PitWallClient, cycleReminderIds: readonly string[]): Promise<WriteResult> {
  const { error } = await client
    .from('reminders')
    .update({ outcome: 'pending' })
    .in('id', [...cycleReminderIds])
    .eq('outcome', 'not_returned')
    .select('id')
  return error ? { ok: false, message: messageFor(error, REOPEN_FAILED) } : { ok: true }
}

/** Requirement 8.8–8.9: booking a marked-lost row reopens it first, then books. Two writes (the
 * Data API has no multi-statement transaction); if the booking fails the car stays reopened. */
export async function bookLost(
  client: PitWallClient,
  cycleReminderIds: readonly string[],
  leadReminderId: string,
  bookedFor: string,
): Promise<WriteResult> {
  const reopened = await reopen(client, cycleReminderIds)
  if (!reopened.ok) return reopened
  const booked = await book(client, leadReminderId, bookedFor)
  return booked.ok ? booked : { ok: false, message: REOPENED_NOT_BOOKED }
}

// Pit Wall actions (Spec 4a, Checkpoint E): the decisions behind Send, Book, Mark lost and Reopen,
// kept pure. The writes (markSent, book, bookLost) and the navigation are passed in, so tests can
// prove the order of things — for example that WhatsApp is never opened when the save fails —
// without a browser or a backend.
import type { QueueRow } from './pitWall'
import { buildReminderMessage, buildWaMeUrl } from './whatsappMessage'
import { formatLagosDateTime, lagosIsoDate } from './display'
import { toLagosTimestamp, validateBooking } from './bookingTime'

export type ConsentState = 'checking' | 'given' | 'not_given' | 'error'
export type WriteResult = { ok: true } | { ok: false; message: string }

export const NO_WHATSAPP_NUMBER = "No WhatsApp number on file. Add one on the customer's page."
export const CONSENT_MISSING_TEXT =
  "This customer hasn't agreed to WhatsApp reminders, or has withdrawn. Check their consent on the customer's page."
export const CHECKING_CONSENT = 'Checking consent\u2026'
export const OFFLINE_TEXT = "You're offline."
export const CONSENT_CHECK_FAILED_TEXT = "We couldn't check this customer's consent. Please try again."

/** Why the final "Send on WhatsApp" is disabled, or null when it can be tapped. `linkToCustomer`
 * says whether the reason should carry a link to the customer's page (Requirements 5.7, 6.2). */
export function sendBlockReason(
  row: Pick<QueueRow, 'whatsappE164'>,
  consent: ConsentState,
  offline: boolean,
): { text: string; linkToCustomer: boolean } | null {
  if (offline) return { text: OFFLINE_TEXT, linkToCustomer: false }
  if (!row.whatsappE164) return { text: NO_WHATSAPP_NUMBER, linkToCustomer: true }
  if (consent === 'checking') return { text: CHECKING_CONSENT, linkToCustomer: false }
  if (consent === 'error') return { text: CONSENT_CHECK_FAILED_TEXT, linkToCustomer: false }
  if (consent === 'not_given') return { text: CONSENT_MISSING_TEXT, linkToCustomer: true }
  return null
}

/** The message the Send sheet previews and the link sends (Requirement 5). */
export function messageForRow(row: QueueRow, workshopName: string): string {
  return buildReminderMessage({
    customerName: row.customerName,
    workshopName,
    vehicleLabel: row.vehicleLabel,
    plate: row.plate,
    serviceType: row.serviceType,
    trigger: row.trigger,
    dueDate: row.dueDate,
    dueMileage: row.dueMileage,
    overdue: row.status === 'overdue',
  })
}

/** Requirement 7.1–7.2: mark the reminder sent FIRST; only if that succeeds, go to the wa.me link.
 * Returns the URL that was opened, so the sheet can offer it again as the "Open WhatsApp" fallback. */
export async function runSend(
  row: QueueRow,
  workshopName: string,
  deps: { markSent: (reminderId: string) => Promise<WriteResult>; navigate: (url: string) => void },
): Promise<{ ok: true; url: string } | { ok: false; message: string }> {
  if (!row.whatsappE164) return { ok: false, message: NO_WHATSAPP_NUMBER }
  const url = buildWaMeUrl(row.whatsappE164, messageForRow(row, workshopName))
  const saved = await deps.markSent(row.leadReminderId)
  if (!saved.ok) return saved
  deps.navigate(url)
  return { ok: true, url }
}

/** Requirement 8: validate, then book — reopening first when the row was marked lost (8.8). */
export async function runBook(
  row: QueueRow,
  date: string,
  time: string,
  now: Date,
  deps: {
    book: (reminderId: string, bookedFor: string) => Promise<WriteResult>
    bookLost: (cycleReminderIds: string[], leadReminderId: string, bookedFor: string) => Promise<WriteResult>
  },
): Promise<WriteResult & { bookedFor?: string }> {
  const invalid = validateBooking(date, time, now)
  if (invalid) return { ok: false, message: invalid }
  const bookedFor = toLagosTimestamp(date, time)
  const res = row.status === 'lost' && row.lostKind === 'marked'
    ? await deps.bookLost(row.cycleReminderIds, row.leadReminderId, bookedFor)
    : await deps.book(row.leadReminderId, bookedFor)
  return res.ok ? { ok: true, bookedFor } : res
}

/** The Book sheet's starting values: the existing booking (Lagos) for "Change booking", else empty. */
export function bookingPrefill(bookedFor: string | null): { date: string; time: string } {
  if (!bookedFor) return { date: '', time: '' }
  const instant = new Date(bookedFor)
  if (Number.isNaN(instant.getTime())) return { date: '', time: '' }
  const lagos = new Date(instant.getTime() + 3_600_000)
  return { date: lagosIsoDate(instant), time: lagos.toISOString().slice(11, 16) }
}

/** Requirement 9.1: Mark lost needs a second tap on the same row. The first tap arms it; a tap on
 * another row's Mark lost re-arms that row instead; the second tap on the armed row fires. */
export function markLostTap(armedVehicleId: string | null, tappedVehicleId: string): { armed: string | null; fire: boolean } {
  if (armedVehicleId === tappedVehicleId) return { armed: null, fire: true }
  return { armed: tappedVehicleId, fire: false }
}

export const MARK_LOST_LABEL = 'Mark lost'
export const MARK_LOST_CONFIRM_LABEL = 'Tap again to mark lost'

/** Polite screen-reader announcements after each action (Requirement 15.6). */
export const announce = {
  sent: (name: string) => `${name}'s reminder marked as sent`,
  booked: (name: string, bookedFor: string) => `${name} booked for ${formatLagosDateTime(bookedFor)}`,
  lost: (name: string) => `${name} marked as lost`,
  reopened: (name: string) => `${name} reopened`,
}

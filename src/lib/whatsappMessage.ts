// The ready-written reminder message and its click-to-chat link (Spec 4a, Requirement 5).
// Pure: its only inputs are the fields listed below, so a cost, a note, a technician's name or
// another customer's details can never end up in a message.
import { formatDisplayDate, formatWholeNumber } from './display'

export const MILEAGE_SENTENCE = "Reply with your current mileage and we'll keep your reminders accurate."
const BOOK_SENTENCE = 'Reply to book a day and time that suits you.'
const E164 = /^\+[1-9]\d{7,14}$/

export interface MessageInput {
  customerName: string
  workshopName: string
  vehicleLabel: string
  plate: string
  serviceType: string
  trigger: 'date' | 'mileage' | null
  dueDate: string | null
  dueMileage: number | null
  overdue: boolean
}

/** First word of the customer's name; the whole trimmed name if it is one word. */
export function firstName(fullName: string): string {
  return fullName.trim().split(/\s+/)[0] ?? ''
}

function lowerFirst(s: string): string {
  const t = s.trim()
  return t ? t[0].toLowerCase() + t.slice(1) : 'service'
}

export function buildReminderMessage(input: MessageInput): string {
  const car = input.vehicleLabel.trim()
    ? `Your ${input.vehicleLabel.trim()}${input.plate ? ` (${input.plate})` : ''}`
    : `Your car${input.plate ? ` (${input.plate})` : ''}`
  const service = lowerFirst(input.serviceType)
  let due: string | null = null
  if (input.trigger === 'date' && input.dueDate) due = `on ${formatDisplayDate(input.dueDate)}`
  if (input.trigger === 'mileage' && input.dueMileage !== null) due = `at about ${formatWholeNumber(input.dueMileage)} km`
  let middle: string
  if (due === null) middle = `${car} is due for its ${service}.`
  else if (input.overdue) middle = `${car} was due for its ${service} ${due} and is now overdue.`
  else middle = `${car} is due for its ${service} ${due}.`
  return `Hello ${firstName(input.customerName)}, this is ${input.workshopName.trim()}. ${middle} ${BOOK_SENTENCE} ${MILEAGE_SENTENCE}`
}

/** https://wa.me/<digits>?text=<message>. Throws for a number that is not E.164, so a malformed
 * number can never produce a link. */
export function buildWaMeUrl(whatsappE164: string, message: string): string {
  if (!E164.test(whatsappE164)) throw new Error('Not a valid WhatsApp number (E.164 expected).')
  return `https://wa.me/${whatsappE164.slice(1)}?text=${encodeURIComponent(message)}`
}

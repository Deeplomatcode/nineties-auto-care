// Reply data layer (reply-capture-ai, task 20): store a customer's reply, ask the server to sort it,
// confirm the staff decision, and clear a call-back flag. Every call uses the signed-in user's own
// client, so row-level security applies to each read and write exactly as it is.
//
// Rules this module keeps:
//  - A mechanic never reaches the database from here: every function checks the role first and
//    returns "not allowed" before issuing a single request (Requirement 15.1, 15.2).
//  - Only the reply text goes to the sorting server, never a name or a phone number (the server
//    reads the reply itself, by id, with the user's own token).
//  - No raw error text, status code, stack trace or model output ever reaches the screen. Every
//    failure becomes one of the friendly sentences below (Requirement 15.4).
import type { createClient } from '@aws-amplifygen3/backend-client-js'
import { formatWholeNumber } from './lib/display'
import { readingMessage, type ReadingRefusalCode } from './lib/readings'
import { validateReplyInput } from './lib/replyInput'
import { CATEGORIES, type ReplyCategory } from './lib/replyUi'
import type { AiResult } from './lib/replyGuard'
import type { WorkshopRole } from './workshops'

export type ReplyClient = Pick<ReturnType<typeof createClient>, 'from' | 'rpc' | 'auth'>

export const SORT_ROUTE = '/api/replies/sort'

export const NOT_ALLOWED = "Only the workshop's staff can sort customer replies."
export const EMPTY_REPLY = "Paste or type the customer's reply first."
export const TOO_LONG_REPLY = "This reply is too long. Keep the customer's main message, up to 1,000 characters."
export const CAPTURE_FAILED = "We couldn't save this reply. Please try again."
export const AI_UNREACHABLE = "We couldn't reach the AI. Please choose what the customer meant."
export const AI_UNAVAILABLE = "The AI couldn't read this reply. Please choose what the customer meant."
export const AI_CAP_REACHED = "Today's AI limit has been reached. Please choose what the customer meant."
export const SIGNED_OUT = 'Your sign-in has expired. Please sign in again.'
export const REPLY_NOT_FOUND = "We couldn't find this reply. Please refresh and try again."
export const ALREADY_SORTED = 'This reply was already sorted.'
export const CONFIRM_FAILED = "We couldn't save your choice. Nothing has changed. Please try again."
export const MILEAGE_NOT_SAVED = 'Your choice was saved. Only the mileage was not.'
export const MILEAGE_UNKNOWN_REFUSAL = "We couldn't save the mileage. Check the figure and add it again later."
export const CALL_DONE_FAILED = "We couldn't mark this call as done. Please try again."

/** Only a Staff_Role user may add, sort or confirm a reply. */
export function canUseReplies(role: WorkshopRole | null): boolean {
  return role !== null && role !== 'mechanic'
}

export type CaptureMethod = 'paste' | 'share'

export type CaptureResult = { ok: true; replyId: string } | { ok: false; message: string }

/** Stores the reply exactly as given, against the lead reminder. Staff-only, under row-level security. */
export async function captureReply(
  client: Pick<ReplyClient, 'from'>,
  role: WorkshopRole | null,
  input: { workshopId: string; reminderId: string; text: string; method: CaptureMethod },
): Promise<CaptureResult> {
  if (!canUseReplies(role)) return { ok: false, message: NOT_ALLOWED }
  const checked = validateReplyInput(input.text)
  if (!checked.ok) return { ok: false, message: checked.reason === 'empty' ? EMPTY_REPLY : TOO_LONG_REPLY }
  try {
    const { data, error } = await client
      .from('customer_replies')
      .insert({
        workshop_id: input.workshopId,
        reminder_id: input.reminderId,
        reply_text: checked.text,
        capture_method: input.method,
      })
      .select('id')
      .single()
    const id = (data as { id?: unknown } | null)?.id
    if (error || typeof id !== 'string') return { ok: false, message: CAPTURE_FAILED }
    return { ok: true, replyId: id }
  } catch {
    return { ok: false, message: CAPTURE_FAILED }
  }
}

export type SortOutcome =
  | { kind: 'sorted'; result: AiResult }
  | { kind: 'cap_reached' | 'unavailable' | 'already_sorted' | 'not_found' | 'signed_out' | 'not_allowed'; message: string }

export interface SortOptions {
  /** Defaults to the global fetch. Tests pass their own. */
  fetchFn?: typeof fetch
  /** Defaults to SORT_ROUTE. */
  endpoint?: string
}

const isCategory = (v: unknown): v is ReplyCategory => (CATEGORIES as readonly unknown[]).includes(v)

/** Accepts the server's result only when it has the exact shape the screen relies on. */
function readResult(value: unknown): AiResult | null {
  if (typeof value !== 'object' || value === null) return null
  const v = value as Record<string, unknown>
  const words = v.key_words
  if (!isCategory(v.category)) return null
  if (typeof v.confidence !== 'number' || !Number.isFinite(v.confidence) || v.confidence < 0 || v.confidence > 1) return null
  if (!Array.isArray(words) || words.some((w) => typeof w !== 'string')) return null
  const km = v.mileage_km
  if (km !== null && !(typeof km === 'number' && Number.isInteger(km))) return null
  return { category: v.category, confidence: v.confidence, key_words: words as string[], mileage_km: km as number | null }
}

/** Asks the server to sort a stored reply, sending the user's own token. */
export async function sortReply(
  client: Pick<ReplyClient, 'auth'>,
  role: WorkshopRole | null,
  replyId: string,
  options: SortOptions = {},
): Promise<SortOutcome> {
  if (!canUseReplies(role)) return { kind: 'not_allowed', message: NOT_ALLOWED }
  let token: string | undefined
  try {
    const { data } = await client.auth.getSession()
    token = (data?.session as { access_token?: string } | null | undefined)?.access_token
  } catch {
    token = undefined
  }
  if (!token) return { kind: 'signed_out', message: SIGNED_OUT }

  let response: Response
  try {
    response = await (options.fetchFn ?? fetch)(options.endpoint ?? SORT_ROUTE, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ reply_id: replyId }),
    })
  } catch {
    return { kind: 'unavailable', message: AI_UNREACHABLE }
  }

  let body: Record<string, unknown> | null = null
  try {
    const parsed: unknown = await response.json()
    body = typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : null
  } catch {
    body = null
  }

  switch (response.status) {
    case 200: {
      if (body?.status === 'sorted') {
        const result = readResult(body.result)
        return result ? { kind: 'sorted', result } : { kind: 'unavailable', message: AI_UNAVAILABLE }
      }
      if (body?.status === 'cap_reached') return { kind: 'cap_reached', message: AI_CAP_REACHED }
      return { kind: 'unavailable', message: AI_UNAVAILABLE }
    }
    case 401:
      return { kind: 'signed_out', message: SIGNED_OUT }
    case 404:
      return { kind: 'not_found', message: REPLY_NOT_FOUND }
    case 409:
      return { kind: 'already_sorted', message: ALREADY_SORTED }
    case 500:
      return { kind: 'unavailable', message: AI_UNAVAILABLE }
    default:
      // A bad gateway or any status this build does not know: the AI could not be reached.
      return { kind: 'unavailable', message: AI_UNREACHABLE }
  }
}

export type MileageOutcome =
  | { kind: 'none' }
  | { kind: 'saved'; km: number; message: string }
  | { kind: 'refused'; code: ReadingRefusalCode | 'unknown'; message: string; note: string }

export type ConfirmResult =
  | { ok: true; mileage: MileageOutcome }
  | { ok: false; reason: 'already_sorted' | 'not_found' | 'not_allowed' | 'failed'; message: string }

const REFUSAL_CODES: readonly ReadingRefusalCode[] = [
  'reading_out_of_range', 'reading_lower_than_previous', 'reading_rate_implausible',
]

function parseRpcObject(data: unknown): Record<string, unknown> | null {
  let value = data
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value)
    } catch {
      return null
    }
  }
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null
}

/** Maps confirm_reply's jsonb result {mileage, previous_reading_km} to what the screen shows. */
export function mileageOutcome(data: unknown, requestedKm: number | null): MileageOutcome {
  const obj = parseRpcObject(data)
  const mileage = typeof obj?.mileage === 'string' ? obj.mileage : null
  if (mileage === 'none' || (mileage === null && requestedKm === null)) return { kind: 'none' }
  if (mileage === 'saved' && requestedKm !== null) {
    return { kind: 'saved', km: requestedKm, message: `Mileage saved: ${formatWholeNumber(requestedKm)} km.` }
  }
  if (mileage !== null && mileage.startsWith('refused:')) {
    const code = REFUSAL_CODES.find((c) => c === mileage.slice('refused:'.length))
    if (code) {
      const prev = obj?.previous_reading_km
      const previousKm = typeof prev === 'number' && Number.isFinite(prev) ? prev : undefined
      return { kind: 'refused', code, message: readingMessage({ ok: false, code, previousKm }), note: MILEAGE_NOT_SAVED }
    }
  }
  // The decision was saved, but the mileage result is missing or unknown.
  return { kind: 'refused', code: 'unknown', message: MILEAGE_UNKNOWN_REFUSAL, note: MILEAGE_NOT_SAVED }
}

/** Saves the staff decision (and the optional mileage) in one database transaction. */
export async function confirmReply(
  client: Pick<ReplyClient, 'rpc'>,
  role: WorkshopRole | null,
  replyId: string,
  category: ReplyCategory,
  mileageKm: number | null,
): Promise<ConfirmResult> {
  if (!canUseReplies(role)) return { ok: false, reason: 'not_allowed', message: NOT_ALLOWED }
  try {
    const { data, error } = await client.rpc('confirm_reply', {
      p_reply_id: replyId,
      p_final_category: category,
      p_mileage_km: mileageKm,
    })
    if (error) {
      const text = String((error as { message?: unknown }).message ?? '')
      if (text.includes('reply_already_confirmed')) return { ok: false, reason: 'already_sorted', message: ALREADY_SORTED }
      if (text.includes('reply_not_found')) return { ok: false, reason: 'not_found', message: REPLY_NOT_FOUND }
      return { ok: false, reason: 'failed', message: CONFIRM_FAILED }
    }
    return { ok: true, mileage: mileageOutcome(data, mileageKm) }
  } catch {
    return { ok: false, reason: 'failed', message: CONFIRM_FAILED }
  }
}

export type CallDoneResult = { ok: true } | { ok: false; message: string }

/** Clears the call-back flag on one reply. Staff only; row-level security still applies. */
export async function markCallDone(
  client: Pick<ReplyClient, 'from'>,
  role: WorkshopRole | null,
  replyId: string,
): Promise<CallDoneResult> {
  if (!canUseReplies(role)) return { ok: false, message: NOT_ALLOWED }
  try {
    const { data, error } = await client
      .from('customer_replies')
      .update({ needs_callback: false })
      .eq('id', replyId)
      .select('id')
    if (error || !data || data.length !== 1) return { ok: false, message: CALL_DONE_FAILED }
    return { ok: true }
  } catch {
    return { ok: false, message: CALL_DONE_FAILED }
  }
}

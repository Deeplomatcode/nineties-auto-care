// The whole "sort this reply" flow, with every outside dependency injected so tests can fake each one.
// The steps run in this order, and nothing is retried:
//   1. check the token and the reply id        2. read the reply as the user (row-level security decides)
//   3. refuse an already sorted reply          4. check the stored text again
//   5. check the model profile (before the claim, so a refused request is never counted)
//   6. claim one call from the daily cap       7. one model call, stopped after 10 seconds
//   8. validate the answer strictly            9. store the result once
// One log line per request: event, reply id, status and latency. A failure after the claim adds a
// `stage` (model_error, parse_<reason>, store_error) and, for model_error and store_error, a safe
// `error_name` (a name or code only). Never reply text, the model's raw answer, names or numbers.

import { isEuNovaProfile } from '../src/lib/modelProfile'
import { validateReplyInput } from '../src/lib/replyInput'
import { buildConverseInput, parseModelAnswer, PROMPT_VERSION, type AiResult } from '../src/lib/replyGuard'
import type { ModelFn } from './bedrock'
import { effectiveCap, MODEL_TIMEOUT_MS } from './config'

export interface DbResult {
  data: unknown
  error: { message?: string; code?: string; name?: string } | null
  status?: number
}

/** The part of a backend client that this flow uses. */
export interface DbClient {
  from(table: string): {
    select(columns: string): {
      eq(column: string, value: string): { maybeSingle(): PromiseLike<DbResult> }
    }
  }
  rpc(fn: string, args: Record<string, unknown>): PromiseLike<DbResult>
}

export interface SortDeps {
  /** A client that acts as the signed-in user, built from the token the browser sent. */
  userClient: (token: string) => DbClient
  /** A client that acts as service_role. Used for the claim and the store only. */
  adminClient: DbClient
  model: ModelFn
  /** A clock in milliseconds that only moves forward (performance.now in the server). */
  now: () => number
  /** The configured model id. Must be an EU geo profile for a Nova model. */
  modelId: string
  /** Lowers the daily cap for every workshop. Never raises it. */
  capOverride?: number
  /** Receives one JSON line per request. */
  log: (line: string) => void
  /** Defaults to 10 seconds. */
  timeoutMs?: number
}

export interface SortRequest {
  /** The Authorization header, as received. */
  authorization: string | undefined
  /** The parsed JSON body. Anything other than { reply_id } is ignored. */
  body: unknown
}

export type SortStatus =
  | 'sorted'
  | 'cap_reached'
  | 'unavailable'
  | 'not_signed_in'
  | 'reply_not_found'
  | 'already_sorted'
  | 'ai_not_configured'
  | 'server_error'

export interface SortResponse {
  http: number
  body: Record<string, unknown>
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const SAFE_NAME = /^[A-Za-z0-9_.:-]{1,64}$/

/** A name or code that is safe to log: short, plain characters only. Never a message. */
function safeName(value: unknown): string {
  return typeof value === 'string' && SAFE_NAME.test(value) ? value : 'Error'
}

const BEARER = /^Bearer ([^\s]+)$/i

interface ReplyRow {
  id: string
  workshop_id: string
  reply_text: string
  ai_model: string | null
  final_category: string | null
}

function isReplyRow(value: unknown): value is ReplyRow {
  if (value === null || typeof value !== 'object') return false
  const r = value as Record<string, unknown>
  return typeof r.workshop_id === 'string' && typeof r.reply_text === 'string'
}

/** Resolves with the model's text, or rejects on failure or after `ms`, aborting the call. */
export async function callModel(model: ModelFn, input: ReturnType<typeof buildConverseInput>, ms: number): Promise<string> {
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const stopped = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort()
      reject(new Error('model_timeout'))
    }, ms)
  })
  try {
    return await Promise.race([model(input, controller.signal), stopped])
  } finally {
    clearTimeout(timer)
  }
}

export async function sortReply(deps: SortDeps, req: SortRequest): Promise<SortResponse> {
  const started = deps.now()
  let replyId: string | null = null

  const done = (
    status: SortStatus,
    http: number,
    body: Record<string, unknown>,
    extra: Record<string, string> = {},
  ): SortResponse => {
    deps.log(
      JSON.stringify({
        event: 'sort_reply',
        reply_id: replyId,
        status,
        latency_ms: Math.max(0, Math.round(deps.now() - started)),
        ...extra,
      }),
    )
    return { http, body }
  }
  const notSignedIn = () => done('not_signed_in', 401, { code: 'not_signed_in' })
  const notFound = () => done('reply_not_found', 404, { code: 'reply_not_found' })
  const unavailable = (extra?: Record<string, string>) => done('unavailable', 200, { status: 'unavailable' }, extra)

  try {
    // 1. Token and reply id.
    const token = BEARER.exec(req.authorization ?? '')?.[1]
    if (!token) return notSignedIn()
    const rawId = (req.body as { reply_id?: unknown } | null)?.reply_id
    if (typeof rawId !== 'string' || !UUID.test(rawId)) return notFound()
    replyId = rawId.toLowerCase()

    // 2. Read the reply as the user. No row means wrong workshop, a mechanic, or no such reply.
    const read = await deps.userClient(token).from('customer_replies')
      .select('id, workshop_id, reply_text, ai_model, final_category')
      .eq('id', replyId)
      .maybeSingle()
    if (read.status === 401) return notSignedIn()
    if (read.error) return unavailable()
    if (!isReplyRow(read.data)) return notFound()
    const reply = read.data

    // 3. Already sorted by the AI or by staff.
    if (reply.ai_model !== null || reply.final_category !== null) {
      return done('already_sorted', 409, { code: 'already_sorted' })
    }

    // 4. The stored text must still pass the input rules.
    if (!validateReplyInput(reply.reply_text).ok) return unavailable()

    // 5. The model must be an EU geo profile for a Nova model. Before the claim: not counted.
    if (!isEuNovaProfile(deps.modelId)) return done('ai_not_configured', 500, { code: 'ai_not_configured' })

    // 6. Claim one call. The cap comes from the reply's own workshop, never from the request.
    const cap = effectiveCap(reply.workshop_id, deps.capOverride)
    const claim = await deps.adminClient.rpc('claim_ai_call', { p_workshop_id: reply.workshop_id, p_cap: cap })
    if (claim.error) return unavailable()
    if (claim.data !== true) return done('cap_reached', 200, { status: 'cap_reached' })

    // 7. One model call, no retry. From here on the call is counted whatever happens.
    const modelStart = deps.now()
    let answer: string
    try {
      answer = await callModel(deps.model, buildConverseInput(reply.reply_text, deps.modelId), deps.timeoutMs ?? MODEL_TIMEOUT_MS)
    } catch (err) {
      return unavailable({ stage: 'model_error', error_name: safeName((err as { name?: unknown } | null)?.name) })
    }
    const modelLatency = Math.max(0, Math.round(deps.now() - modelStart))

    // 8. Strict validation against the reply.
    const parsed = parseModelAnswer(answer, reply.reply_text)
    if (!parsed.ok) return unavailable({ stage: `parse_${parsed.reason}` })
    const result: AiResult = parsed.result

    // 9. Store once.
    let stored: DbResult
    try {
      stored = await deps.adminClient.rpc('record_ai_result', {
        p_reply_id: replyId,
        p_category: result.category,
        p_confidence: result.confidence,
        p_key_words: result.key_words,
        p_mileage: result.mileage_km,
        p_model: deps.modelId,
        p_prompt_version: PROMPT_VERSION,
        p_latency_ms: modelLatency,
      })
    } catch (err) {
      return unavailable({ stage: 'store_error', error_name: safeName((err as { name?: unknown } | null)?.name) })
    }
    if (stored.error || stored.data !== true) {
      return unavailable({ stage: 'store_error', error_name: safeName(stored.error?.code ?? stored.error?.name) })
    }

    return done('sorted', 200, { status: 'sorted', result })
  } catch {
    // Nothing from the failure is sent to the browser or the log.
    return done('server_error', 500, { code: 'server_error' })
  }
}

// Opt-in accuracy command: runs the Reply_Test_Set through the real model with the same prompt,
// masking and answer checks as the server, and prints accuracy per Category and per language.
// It is not part of `npm test`. Usage: see USAGE below. Only the reply text is sent to the model.
import { pathToFileURL } from 'node:url'
import { REPLY_TEST_SET, type ReplyCategory, type ReplyLanguage, type TestReply } from '../tests/fixtures/reply-test-set.ts'
import { isEuNovaProfile } from '../src/lib/modelProfile.ts'
import { buildConverseInput, parseModelAnswer, PROMPT_VERSION } from '../src/lib/replyGuard.ts'
import { callModel } from '../server/sortReply.ts'
import { MODEL_TIMEOUT_MS } from '../server/config.ts'
import type { ModelFn } from '../server/bedrock.ts'

export const DEFAULT_MODEL_ID = 'eu.amazon.nova-lite-v1:0'
export const EVAL_REGION = 'eu-west-1'
export const USAGE = 'Usage: npm run eval:replies -- [--model <eu.amazon.nova-...>] [--dry-run]'

export interface EvalArgs {
  modelId: string
  dryRun: boolean
}
export type ArgsOutcome = { ok: true; args: EvalArgs } | { ok: false; message: string }

/** Reads the flags and refuses any model id that is not an EU geo profile for a Nova model. */
export function parseArgs(argv: string[]): ArgsOutcome {
  let modelId = DEFAULT_MODEL_ID
  let dryRun = false
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--dry-run') dryRun = true
    else if (a === '--model') {
      const v = argv[++i]
      if (v === undefined) return { ok: false, message: `--model needs a model id. ${USAGE}` }
      modelId = v
    } else if (a.startsWith('--model=')) modelId = a.slice('--model='.length)
    else return { ok: false, message: `Unknown option "${a}". ${USAGE}` }
  }
  if (!isEuNovaProfile(modelId)) {
    return { ok: false, message: 'Refused: the model must be an EU geo inference profile for an Amazon Nova model (for example eu.amazon.nova-lite-v1:0). No call was made.' }
  }
  return { ok: true, args: { modelId, dryRun } }
}

export interface Outcome {
  id: string
  language: ReplyLanguage
  expectedCategory: ReplyCategory
  /** The category the model gave, or null when the answer could not be used. */
  category: string | null
  expectedMileage?: number
  mileage: number | null
  /** Why the answer was unreadable (a code only, never reply or answer text). Absent when readable. */
  reason?: string
}
export interface Tally {
  total: number
  correct: number
}
export interface Report {
  promptVersion: string
  modelId: string
  date: string
  total: number
  correct: number
  unreadable: number
  /** Count of unreadable answers per reason code. */
  unreadableByReason: Record<string, number>
  byCategory: Record<string, Tally>
  byLanguage: Record<string, Tally>
  mileage: Tally
}

const SAFE_NAME = /^[A-Za-z0-9_.:-]{1,64}$/
/** Same rule as the server: a short plain name or code, else 'Error'. Never a message. */
function safeName(value: unknown): string {
  return typeof value === 'string' && SAFE_NAME.test(value) ? value : 'Error'
}

/** Pause between model calls in a real run (3 s keeps the run under the service's rate limit). */
export const CALL_PAUSE_MS = 3000
export interface RunOptions {
  /** Pause between calls (not before the first, not after the last). Default 0. */
  pauseMs?: number
  /** Replaceable in tests. */
  sleep?: (ms: number) => Promise<void>
}
const realSleep = (ms: number) => new Promise<void>((res) => setTimeout(res, ms))

/** Sends each reply through the server's own request builder, timeout and answer check. */
export async function runReplies(
  model: ModelFn,
  modelId: string,
  replies: readonly TestReply[] = REPLY_TEST_SET,
  timeoutMs: number = MODEL_TIMEOUT_MS,
  options: RunOptions = {},
): Promise<Outcome[]> {
  const out: Outcome[] = []
  const pauseMs = options.pauseMs ?? 0
  const sleep = options.sleep ?? realSleep
  for (let i = 0; i < replies.length; i++) {
    const r = replies[i]
    if (i > 0 && pauseMs > 0) await sleep(pauseMs)
    let category: string | null = null
    let mileage: number | null = null
    let reason: string | undefined
    try {
      const raw = await callModel(model, buildConverseInput(r.text, modelId), timeoutMs)
      const parsed = parseModelAnswer(raw, r.text)
      if (parsed.ok) {
        category = parsed.result.category
        mileage = parsed.result.mileage_km
      } else {
        reason = safeName(parsed.reason)
      }
    } catch (err) {
      // A failed call counts as unreadable, the same as the server's "couldn't read" path.
      // Only the error name is kept, never the message.
      reason = `call_failed:${safeName((err as { name?: unknown } | null)?.name)}`
    }
    out.push({ id: r.id, language: r.language, expectedCategory: r.expectedCategory, category, expectedMileage: r.expectedMileage, mileage, ...(reason !== undefined ? { reason } : {}) })
  }
  return out
}

function bump(map: Record<string, Tally>, key: string, hit: boolean): void {
  const t = (map[key] ??= { total: 0, correct: 0 })
  t.total++
  if (hit) t.correct++
}

export function buildReport(outcomes: readonly Outcome[], modelId: string, now: Date = new Date()): Report {
  const report: Report = {
    promptVersion: PROMPT_VERSION, modelId, date: now.toISOString().slice(0, 10),
    total: outcomes.length, correct: 0, unreadable: 0, unreadableByReason: {}, byCategory: {}, byLanguage: {}, mileage: { total: 0, correct: 0 },
  }
  for (const o of outcomes) {
    const hit = o.category === o.expectedCategory
    if (hit) report.correct++
    if (o.category === null) {
      report.unreadable++
      const key = o.reason ?? 'unknown'
      report.unreadableByReason[key] = (report.unreadableByReason[key] ?? 0) + 1
    }
    bump(report.byCategory, o.expectedCategory, hit)
    bump(report.byLanguage, o.language, hit)
    if (o.expectedMileage !== undefined) {
      report.mileage.total++
      if (o.mileage === o.expectedMileage) report.mileage.correct++
    }
  }
  return report
}

const pct = (t: Tally) => (t.total === 0 ? 'n/a' : `${((100 * t.correct) / t.total).toFixed(1)}%`)
const line = (label: string, t: Tally) => `  ${label.padEnd(12)} ${pct(t).padStart(6)}  (${t.correct}/${t.total})`

export function formatReport(r: Report): string {
  const reasons = Object.entries(r.unreadableByReason ?? {}).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
  return [
    `Prompt_Version: ${r.promptVersion}`,
    `Model: ${r.modelId}`,
    `Date: ${r.date}`,
    `Replies: ${r.total}`,
    '',
    line('Overall', { total: r.total, correct: r.correct }),
    `  Unreadable answers: ${r.unreadable}`,
    '',
    'Unreadable by reason:',
    ...(reasons.length === 0 ? ['  none'] : reasons.map(([k, n]) => `  ${k.padEnd(28)} ${n}`)),
    '',
    'Accuracy per Category:',
    ...Object.keys(r.byCategory).sort().map((k) => line(k, r.byCategory[k])),
    '',
    'Accuracy per language:',
    ...Object.keys(r.byLanguage).sort().map((k) => line(k, r.byLanguage[k])),
    '',
    'Mileage figure (replies that state one):',
    line('mileage', r.mileage),
  ].join('\n')
}

export function formatPlan(args: EvalArgs, count: number = REPLY_TEST_SET.length): string {
  return [
    'Dry run: no call was made.',
    `Prompt_Version: ${PROMPT_VERSION}`,
    `Model: ${args.modelId}`,
    `Region: ${EVAL_REGION}`,
    `Replies to send: ${count} (one call each, reply text only)`,
  ].join('\n')
}

export async function main(argv: string[], log: (s: string) => void = console.log): Promise<number> {
  const parsed = parseArgs(argv)
  if (!parsed.ok) {
    log(parsed.message)
    return 1
  }
  if (parsed.args.dryRun) {
    log(formatPlan(parsed.args))
    return 0
  }
  // Loaded only now, after the model id is accepted. Credentials come from the default provider chain.
  const { createBedrockModel } = await import('../server/bedrock.ts')
  const outcomes = await runReplies(createBedrockModel(EVAL_REGION), parsed.args.modelId, REPLY_TEST_SET, MODEL_TIMEOUT_MS, { pauseMs: CALL_PAUSE_MS })
  log(formatReport(buildReport(outcomes, parsed.args.modelId)))
  return 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code })
}

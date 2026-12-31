// Customer-language reminder drafts, English and Nigerian Pidgin (spec: customer-language-reminders).
// Pure and database-free. The model only ever sees the language, whether the reminder is by date or
// by mileage, and whether it is overdue. It writes with placeholders such as {first_name}, and this
// file fills them in on the device, so a name, phone number or plate never reaches the model.
// A person always reads and edits the draft before sending; nothing here sends anything.
//
// Every Pidgin text in this file is a draft: "draft — native-speaker check needed".
import { isEuNovaProfile } from './modelProfile'
import { OUTPUT_TOKEN_CAP, type ConverseInput } from './replyGuard'

export const LANGUAGES = ['en', 'pcm'] as const
export type Language = (typeof LANGUAGES)[number]
export const DEFAULT_LANGUAGE: Language = 'en'
export const LANGUAGE_LABELS: Readonly<Record<Language, string>> = { en: 'English', pcm: 'Pidgin' }
/** Shown next to every Pidgin text until a native speaker has checked it. */
export const PIDGIN_REVIEW_NOTE = 'draft — native-speaker check needed'

export const PLACEHOLDERS = ['first_name', 'vehicle', 'service', 'due_date', 'due_mileage', 'workshop'] as const
export type Placeholder = (typeof PLACEHOLDERS)[number]
export type Trigger = 'date' | 'mileage' | null

/** The only facts the model is given about a reminder. No customer or vehicle details. */
export interface DraftRequest {
  language: Language
  trigger: Trigger
  overdue: boolean
}

export const MIN_DRAFT_CHARS = 20
export const MAX_DRAFT_CHARS = 400
export const MAX_FILLED_CHARS = 700
export const MODEL_TIMEOUT_MS = 10_000

/** Placeholders every draft must contain: the customer, the car and the workshop, plus the due point. */
export function requiredPlaceholders(trigger: Trigger): Placeholder[] {
  const base: Placeholder[] = ['first_name', 'vehicle', 'workshop']
  if (trigger === 'date') return [...base, 'due_date']
  if (trigger === 'mileage') return [...base, 'due_mileage']
  return base
}

// ---- Prompt ------------------------------------------------------------------------------------
// Fixed in code. Nothing in it is built from customer, vehicle or workshop details.
export const DRAFT_INSTRUCTIONS = [
  'You write one short WhatsApp reminder from a car workshop to a customer whose car service is due.',
  'Write in the language named in the request. "English" means plain, friendly Nigerian English. "Pidgin" means simple, friendly Nigerian Pidgin.',
  'You are never given any real name, phone number, plate, date, mileage or price. Use these placeholders exactly as written, with curly braces, and the app will fill them in:',
  '{first_name} the customer\'s first name, {vehicle} the car, {service} the kind of service, {due_date} the due date, {due_mileage} the due mileage, {workshop} the workshop name.',
  'Always use {first_name}, {vehicle} and {workshop}. Also use the due placeholder the request asks for. {service} is optional.',
  'Do not write any digits, prices, money words, links, email addresses or phone numbers.',
  'Ask the customer to reply to book a time. Keep it to two or three short sentences, at most 400 characters.',
  'If the request says the reminder is overdue, say so politely. Do not scold.',
  'Answer with the message text only. No quotation marks, no markdown, no explanation.',
].join('\n')

const WHEN_LABEL: Record<'date' | 'mileage' | 'none', string> = {
  date: 'by date (use {due_date})',
  mileage: 'by mileage (use {due_mileage})',
  none: 'no due date or mileage (use neither)',
}

export function buildDraftPrompt(request: DraftRequest, modelId: string): ConverseInput {
  const language = request.language === 'pcm' ? 'Pidgin' : 'English'
  const when = WHEN_LABEL[request.trigger ?? 'none']
  const lines = [
    '<draft_request>',
    `language: ${language}`,
    `due: ${when}`,
    `overdue: ${request.overdue ? 'yes' : 'no'}`,
    '</draft_request>',
  ]
  return {
    modelId,
    system: [{ text: DRAFT_INSTRUCTIONS }],
    messages: [{ role: 'user', content: [{ text: lines.join('\n') }] }],
    inferenceConfig: { maxTokens: OUTPUT_TOKEN_CAP, temperature: 0.2 },
  }
}

// ---- Placeholder filler ------------------------------------------------------------------------
export interface PlaceholderValues {
  firstName: string
  vehicle: string
  service: string
  dueDate: string | null
  dueMileage: string | null
  workshop: string
}

/** Values for each placeholder, with plain defaults for anything blank. Filled on the device only. */
export function valuesFor(v: PlaceholderValues): Partial<Record<Placeholder, string>> {
  const clean = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim()
  const out: Partial<Record<Placeholder, string>> = {
    first_name: clean(v.firstName) || 'there',
    vehicle: clean(v.vehicle) || 'car',
    service: clean(v.service).toLowerCase() || 'service',
    workshop: clean(v.workshop) || 'your workshop',
  }
  if (clean(v.dueDate)) out.due_date = clean(v.dueDate)
  if (clean(v.dueMileage)) out.due_mileage = clean(v.dueMileage)
  return out
}

const PLACEHOLDER_TOKEN = /\{([a-z_]+)\}/g

/** Replaces each known {placeholder} with its value. Unknown names and missing values stay as they are,
 * so findUnfilled can report them. The values are inserted as plain text, in one pass, so a value that
 * itself contains braces is never filled again. */
export function fillPlaceholders(text: string, values: Partial<Record<Placeholder, string>>): string {
  return text.replace(PLACEHOLDER_TOKEN, (whole, name: string) => {
    const value = (PLACEHOLDERS as readonly string[]).includes(name) ? values[name as Placeholder] : undefined
    return value === undefined ? whole : value
  })
}

/** Any "{...}" left in the text, or a stray brace. Empty when everything is filled. */
export function findUnfilled(text: string): string[] {
  const named = text.match(/\{[^{}]*\}/g) ?? []
  const stray = text.replace(/\{[^{}]*\}/g, '').match(/[{}]/g) ?? []
  return [...named, ...stray]
}

// ---- Output validator --------------------------------------------------------------------------
export type DraftRejection =
  | 'not_text' | 'too_short' | 'too_long' | 'not_plain_text'
  | 'phone_number' | 'price' | 'link' | 'digits'
  | 'missing_placeholder' | 'unknown_placeholder'
export type DraftCheck = { ok: true; text: string } | { ok: false; reason: DraftRejection; detail?: string }

const CURRENCY = /[₦$£€]|\bngn\b|\bnaira\b|\bn\s?\d|\b(price|prices|cost|costs|charge|charges|fee|fees|discount|payment|pay|money|free)\b/i
const LINK = /https?:|www\.|\bwa\.me\b|\b[a-z0-9-]+\.(com|ng|net|org|io|co|me|app|info|biz)\b|@/i
const PHONE = /\+?\d[\d\s().-]{5,}\d/

/** Checks the model's raw draft, before any placeholder is filled. Never repairs the text: a draft is
 * accepted as written or rejected, and a rejected draft is replaced by the fixed template. */
export function validateDraft(raw: unknown, trigger: Trigger): DraftCheck {
  if (typeof raw !== 'string') return { ok: false, reason: 'not_text' }
  const text = raw.trim()
  if (text.length < MIN_DRAFT_CHARS) return { ok: false, reason: 'too_short' }
  if (text.length > MAX_DRAFT_CHARS) return { ok: false, reason: 'too_long' }
  if (/[`<>]/.test(text) || /^["'“”]|["'“”]$/.test(text)) return { ok: false, reason: 'not_plain_text' }
  if (PHONE.test(text)) return { ok: false, reason: 'phone_number' }
  if (CURRENCY.test(text)) return { ok: false, reason: 'price' }
  if (LINK.test(text)) return { ok: false, reason: 'link' }
  // Dates and mileage come from the placeholders, so the model has no reason to write any digit.
  if (/\d/.test(text)) return { ok: false, reason: 'digits' }
  const used = new Set((text.match(PLACEHOLDER_TOKEN) ?? []).map((t) => t.slice(1, -1)))
  for (const name of used) {
    if (!(PLACEHOLDERS as readonly string[]).includes(name)) return { ok: false, reason: 'unknown_placeholder', detail: name }
  }
  const stray = findUnfilled(text.replace(PLACEHOLDER_TOKEN, ''))
  if (stray.length > 0) return { ok: false, reason: 'unknown_placeholder', detail: stray[0] }
  for (const name of requiredPlaceholders(trigger)) {
    if (!used.has(name)) return { ok: false, reason: 'missing_placeholder', detail: name }
  }
  // The due placeholder for the other trigger makes no sense (no value would be filled).
  if (trigger !== 'date' && used.has('due_date')) return { ok: false, reason: 'unknown_placeholder', detail: 'due_date' }
  if (trigger !== 'mileage' && used.has('due_mileage')) return { ok: false, reason: 'unknown_placeholder', detail: 'due_mileage' }
  return { ok: true, text }
}

// ---- Fixed fallback templates ------------------------------------------------------------------
// Used when the model fails, the daily cap is reached, or its answer is rejected. They use the same
// placeholders, so one filler serves both paths. The Pidgin lines are drafts: "draft — native-speaker
// check needed".
interface Parts {
  hello: string
  car: string
  dueDate: (overdue: boolean) => string
  dueMileage: (overdue: boolean) => string
  noDue: (overdue: boolean) => string
  ask: string
}
const PARTS: Record<Language, Parts> = {
  en: {
    hello: 'Hello {first_name}, this is {workshop}.',
    car: 'Your {vehicle}',
    dueDate: (o) => (o ? 'was due for its {service} on {due_date} and is now overdue.' : 'is due for its {service} on {due_date}.'),
    dueMileage: (o) => (o ? 'was due for its {service} at about {due_mileage} and is now overdue.' : 'is due for its {service} at about {due_mileage}.'),
    noDue: (o) => (o ? 'is overdue for its {service}.' : 'is due for its {service}.'),
    ask: 'Reply to book a day and time that suits you.',
  },
  // draft — native-speaker check needed
  pcm: {
    hello: 'Hello {first_name}, na {workshop} dey here.',
    car: 'Your {vehicle}',
    dueDate: (o) => (o ? 'don pass im time for {service} since {due_date}.' : 'go need {service} on {due_date}.'),
    dueMileage: (o) => (o ? 'don pass im time for {service} since about {due_mileage}.' : 'go need {service} when e reach about {due_mileage}.'),
    noDue: (o) => (o ? 'don pass im time for {service}.' : 'go soon need {service}.'),
    ask: 'Abeg reply us make we book time wey fit you.',
  },
}

/** The fixed message for a language, still holding its placeholders. */
export function fallbackTemplate(language: Language, trigger: Trigger, overdue: boolean): string {
  const p = PARTS[language]
  const middle = trigger === 'date' ? p.dueDate(overdue) : trigger === 'mileage' ? p.dueMileage(overdue) : p.noDue(overdue)
  return `${p.hello} ${p.car} ${middle} ${p.ask}`
}

// ---- Putting it together -----------------------------------------------------------------------
/** The model call, shaped like the server's ModelFn. Rejects on failure or when aborted. */
export type DraftModel = (input: ConverseInput, signal: AbortSignal) => Promise<string>

export type FallbackReason = 'model_profile' | 'cap_reached' | 'model_error' | `invalid_${DraftRejection}` | 'fill_failed'

export interface DraftResult {
  /** The message text for staff to read and edit. Never sent by this code. */
  text: string
  source: 'ai' | 'template'
  language: Language
  /** Why the fixed template was used. Only set when source is 'template'. */
  fallbackReason?: FallbackReason
  /** Always true: staff read and edit every draft before sending. */
  reviewRequired: true
  /** Set for Pidgin until a native speaker has checked the wording. */
  languageNote: string | null
}

export interface DraftDeps {
  model: DraftModel
  modelId: string
  /** Claims one call from the daily cap. Returns false when the cap is reached. Called at most once. */
  claimCall: () => Promise<boolean>
  timeoutMs?: number
}

export async function composeReminderDraft(
  asked: DraftRequest,
  values: PlaceholderValues,
  deps: DraftDeps,
): Promise<DraftResult> {
  const filled = valuesFor(values)
  // A due date or mileage that has no value cannot be filled in, so ask for neither.
  const missingDue = (asked.trigger === 'date' && !filled.due_date) || (asked.trigger === 'mileage' && !filled.due_mileage)
  const request: DraftRequest = missingDue ? { ...asked, trigger: null } : asked
  const note = request.language === 'pcm' ? PIDGIN_REVIEW_NOTE : null
  const template = (reason: FallbackReason): DraftResult => ({
    text: fillPlaceholders(fallbackTemplate(request.language, request.trigger, request.overdue), filled),
    source: 'template',
    language: request.language,
    fallbackReason: reason,
    reviewRequired: true,
    languageNote: note,
  })
  // Checked before the claim, so a refused request is never counted against the cap.
  if (!isEuNovaProfile(deps.modelId)) return template('model_profile')
  let claimed: boolean
  try {
    claimed = await deps.claimCall()
  } catch {
    return template('cap_reached')
  }
  if (!claimed) return template('cap_reached')
  let raw: string
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), deps.timeoutMs ?? MODEL_TIMEOUT_MS)
  try {
    raw = await deps.model(buildDraftPrompt(request, deps.modelId), controller.signal)
  } catch {
    return template('model_error')
  } finally {
    clearTimeout(timer)
  }
  const check = validateDraft(raw, request.trigger)
  if (!check.ok) return template(`invalid_${check.reason}`)
  const text = fillPlaceholders(check.text, filled)
  if (findUnfilled(text).length > 0 || text.length > MAX_FILLED_CHARS) return template('fill_failed')
  return { text, source: 'ai', language: request.language, reviewRequired: true, languageNote: note }
}

// Customer-language reminders, the parts that need no database (spec: customer-language-reminders).
// Pure functions plus the existing local fake model. No network, no backend.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createFakeModel } from '../server/fakeModel.ts'
import {
  DRAFT_INSTRUCTIONS, MAX_DRAFT_CHARS, MAX_FILLED_CHARS, PIDGIN_REVIEW_NOTE, PLACEHOLDERS,
  buildDraftPrompt, composeReminderDraft, fallbackTemplate, fillPlaceholders, findUnfilled,
  requiredPlaceholders, validateDraft, valuesFor,
  type DraftModel, type DraftRequest, type Language, type PlaceholderValues, type Trigger,
} from '../src/lib/reminderDraft.ts'

const MODEL_ID = 'eu.amazon.nova-lite-v1:0'
const VALUES: PlaceholderValues = {
  firstName: 'Zzfictional', vehicle: 'black SUV (DEM 318 CC)', service: 'Oil and filter change',
  dueDate: '15 Jan 2027', dueMileage: '45,000 km', workshop: 'Demo Workshop',
}
const GOOD_EN = 'Hello {first_name}, this is {workshop}. Your {vehicle} is due for its {service} on {due_date}. Please reply to book a time.'
const GOOD_PCM = 'Hello {first_name}, na {workshop} dey here. Your {vehicle} go need {service} on {due_date}. Abeg reply make we book time.'
const stub = (text: string): DraftModel => async () => text
const allow = async () => true
const LANGS: Language[] = ['en', 'pcm']
const TRIGGERS: Trigger[] = ['date', 'mileage', null]

// ---- Prompt builder ----
test('prompt: fixed instructions plus a request that holds only language, due kind and overdue', () => {
  const p = buildDraftPrompt({ language: 'pcm', trigger: 'date', overdue: true }, MODEL_ID)
  assert.equal(p.modelId, MODEL_ID)
  assert.equal(p.system[0].text, DRAFT_INSTRUCTIONS)
  assert.equal(p.messages.length, 1)
  assert.equal(p.messages[0].content[0].text, '<draft_request>\nlanguage: Pidgin\ndue: by date (use {due_date})\noverdue: yes\n</draft_request>')
  assert.ok(p.inferenceConfig.maxTokens <= 200)
})
test('prompt: the same request always gives the same prompt, and the request has no room for personal details', () => {
  for (const language of LANGS) for (const trigger of TRIGGERS) for (const overdue of [true, false]) {
    const req: DraftRequest = { language, trigger, overdue }
    assert.deepEqual(buildDraftPrompt(req, MODEL_ID), buildDraftPrompt({ ...req }, MODEL_ID))
    const text = JSON.stringify(buildDraftPrompt(req, MODEL_ID))
    assert.doesNotMatch(text, /Zzfictional|DEM|\+234|\d{4}/)
  }
})
test('prompt: composing a draft never puts a name, plate, phone number or value in the model request', async () => {
  const seen: string[] = []
  const spy: DraftModel = async (input) => { seen.push(JSON.stringify(input)); return GOOD_EN }
  await composeReminderDraft({ language: 'en', trigger: 'date', overdue: false }, VALUES, { model: spy, modelId: MODEL_ID, claimCall: allow })
  assert.equal(seen.length, 1)
  for (const secret of ['Zzfictional', 'DEM 318', '15 Jan', '45,000', 'Demo Workshop', 'Oil and filter']) assert.ok(!seen[0].includes(secret), secret)
})
test('prompt: instructions forbid digits, prices, links and phone numbers and name every placeholder', () => {
  for (const p of PLACEHOLDERS) assert.ok(DRAFT_INSTRUCTIONS.includes(`{${p}}`), p)
  assert.match(DRAFT_INSTRUCTIONS, /Do not write any digits, prices, money words, links, email addresses or phone numbers/)
})

// ---- Placeholder filler ----
test('filler: fills every known placeholder, in every position, from local values', () => {
  const out = fillPlaceholders('{first_name}|{vehicle}|{service}|{due_date}|{due_mileage}|{workshop}|{first_name}', valuesFor(VALUES))
  assert.equal(out, 'Zzfictional|black SUV (DEM 318 CC)|oil and filter change|15 Jan 2027|45,000 km|Demo Workshop|Zzfictional')
})
test('filler: blank values get plain defaults, and a missing due value stays unfilled', () => {
  const v = valuesFor({ ...VALUES, firstName: '  ', vehicle: '', service: '', workshop: ' ', dueDate: null, dueMileage: null })
  assert.equal(fillPlaceholders('{first_name} {vehicle} {service} {workshop}', v), 'there car service your workshop')
  assert.deepEqual(findUnfilled(fillPlaceholders('on {due_date}', v)), ['{due_date}'])
})
test('filler: a value that contains braces is inserted as text and is not filled again', () => {
  const v = valuesFor({ ...VALUES, vehicle: 'car {workshop}' })
  assert.equal(fillPlaceholders('Your {vehicle} at {workshop}', v), 'Your car {workshop} at Demo Workshop')
})
test('filler: unknown names are left for the unfilled check', () => {
  assert.deepEqual(findUnfilled(fillPlaceholders('Hi {surname} and {first_name}', valuesFor(VALUES))), ['{surname}'])
  assert.deepEqual(findUnfilled('stray } brace'), ['}'])
  assert.deepEqual(findUnfilled('all done'), [])
})

// ---- Output validator ----
test('validator: accepts good English and Pidgin drafts for each due kind', () => {
  assert.deepEqual(validateDraft(GOOD_EN, 'date'), { ok: true, text: GOOD_EN })
  assert.deepEqual(validateDraft(` ${GOOD_PCM} \n`, 'date'), { ok: true, text: GOOD_PCM })
  const mileage = 'Hello {first_name}, {workshop} here. Your {vehicle} needs a service at about {due_mileage}. Reply to book.'
  assert.equal(validateDraft(mileage, 'mileage').ok, true)
  const none = 'Hello {first_name}, {workshop} here. Your {vehicle} is due for a service soon. Reply to book.'
  assert.equal(validateDraft(none, null).ok, true)
})
const reason = (raw: unknown, t: Trigger = 'date') => {
  const r = validateDraft(raw, t)
  return r.ok ? 'ok' : r.reason
}
test('validator: rejects non-text, too short and too long', () => {
  assert.equal(reason(undefined), 'not_text')
  assert.equal(reason(42), 'not_text')
  assert.equal(reason('{first_name} hi'), 'too_short')
  assert.equal(reason(GOOD_EN + ' x'.repeat(MAX_DRAFT_CHARS)), 'too_long')
  assert.equal(reason(GOOD_EN.padEnd(MAX_DRAFT_CHARS, 'a')), 'ok')
  assert.equal(reason(GOOD_EN.padEnd(MAX_DRAFT_CHARS + 1, 'a')), 'too_long')
})
test('validator: rejects prices and money words', () => {
  for (const bad of ['₦5,000', 'NGN 5000', '$20', 'about five thousand naira', 'The price is fair', 'Please pay on arrival', 'it costs little', 'a free check', 'N5000']) {
    assert.equal(reason(`${GOOD_EN} ${bad}`), 'price', bad)
  }
})
test('validator: rejects links, email addresses and chat links', () => {
  for (const bad of ['https://example.com/book', 'visit www.example.org', 'wa.me/something', 'book at example.com', 'write to a@b.co']) {
    assert.equal(reason(`${GOOD_EN} ${bad}`), 'link', bad)
  }
})
test('validator: rejects phone numbers, however they are written', () => {
  for (const bad of ['call 0800 000 0001', 'call +234 800 000 0001', 'call 08000000001', 'call (080) 000-0001']) {
    assert.equal(reason(`${GOOD_EN} ${bad}`), 'phone_number', bad)
  }
})
test('validator: rejects any other digit, since dates and mileage come from placeholders', () => {
  assert.equal(reason(`${GOOD_EN} See you on the 15th`), 'digits')
  assert.equal(reason(GOOD_EN.replace('{due_date}', '15 Jan')), 'digits')
})
test('validator: rejects markdown, code fences, tags and wrapping quotes', () => {
  assert.equal(reason('```\n' + GOOD_EN + '\n```'), 'not_plain_text')
  assert.equal(reason(`"${GOOD_EN}"`), 'not_plain_text')
  assert.equal(reason(`<b>${GOOD_EN}</b>`), 'not_plain_text')
})
test('validator: requires first_name, vehicle, workshop and the due placeholder for the trigger', () => {
  assert.deepEqual(requiredPlaceholders('date'), ['first_name', 'vehicle', 'workshop', 'due_date'])
  assert.deepEqual(requiredPlaceholders('mileage'), ['first_name', 'vehicle', 'workshop', 'due_mileage'])
  assert.deepEqual(requiredPlaceholders(null), ['first_name', 'vehicle', 'workshop'])
  for (const p of ['first_name', 'vehicle', 'workshop', 'due_date']) {
    const r = validateDraft(GOOD_EN.replaceAll(`{${p}}`, 'something'), 'date')
    assert.deepEqual(r, { ok: false, reason: 'missing_placeholder', detail: p })
  }
  assert.equal(reason(GOOD_EN, 'mileage'), 'missing_placeholder') // no {due_mileage}
  assert.deepEqual(validateDraft(`${GOOD_EN} At {due_mileage}.`, 'mileage'), { ok: false, reason: 'unknown_placeholder', detail: 'due_date' })
})
test('validator: rejects unknown placeholders and stray braces, so nothing can be left unfilled', () => {
  assert.equal(reason(GOOD_EN.replace('{service}', '{surname}')), 'unknown_placeholder')
  assert.equal(reason(GOOD_EN.replace('{service}', '{First_Name}')), 'unknown_placeholder')
  assert.equal(reason(GOOD_EN + ' {oops'), 'unknown_placeholder')
})
test('validator: a plain text answer from the existing classifier-style fake model is rejected', async () => {
  const raw = await createFakeModel()(buildDraftPrompt({ language: 'en', trigger: 'date', overdue: false }, MODEL_ID), new AbortController().signal)
  assert.equal(validateDraft(raw, 'date').ok, false)
})

// ---- Fixed fallback templates ----
test('templates: every language, due kind and overdue state passes the validator and fills completely', () => {
  for (const language of LANGS) for (const trigger of TRIGGERS) for (const overdue of [true, false]) {
    const t = fallbackTemplate(language, trigger, overdue)
    assert.deepEqual(validateDraft(t, trigger), { ok: true, text: t }, `${language} ${trigger} ${overdue}`)
    const filled = fillPlaceholders(t, valuesFor(VALUES))
    assert.deepEqual(findUnfilled(filled), [])
    assert.ok(filled.length <= MAX_FILLED_CHARS)
  }
})
test('templates: English reads plainly and Pidgin differs', () => {
  assert.equal(
    fillPlaceholders(fallbackTemplate('en', 'date', false), valuesFor(VALUES)),
    'Hello Zzfictional, this is Demo Workshop. Your black SUV (DEM 318 CC) is due for its oil and filter change on 15 Jan 2027. Reply to book a day and time that suits you.',
  )
  assert.match(fallbackTemplate('pcm', 'date', false), /Abeg reply us make we book time wey fit you\./)
  assert.notEqual(fallbackTemplate('pcm', 'date', false), fallbackTemplate('en', 'date', false))
})

// ---- Orchestration ----
const REQ: DraftRequest = { language: 'en', trigger: 'date', overdue: false }
test('compose: a valid model draft is filled locally, marked for staff review and never auto-sent', async () => {
  const r = await composeReminderDraft(REQ, VALUES, { model: stub(GOOD_EN), modelId: MODEL_ID, claimCall: allow })
  assert.equal(r.source, 'ai')
  assert.equal(r.text, 'Hello Zzfictional, this is Demo Workshop. Your black SUV (DEM 318 CC) is due for its oil and filter change on 15 Jan 2027. Please reply to book a time.')
  assert.equal(r.reviewRequired, true)
  assert.equal(r.languageNote, null)
  assert.equal(r.fallbackReason, undefined)
})
test('compose: Pidgin results carry the native-speaker note, from the model and from the template', async () => {
  const ai = await composeReminderDraft({ ...REQ, language: 'pcm' }, VALUES, { model: stub(GOOD_PCM), modelId: MODEL_ID, claimCall: allow })
  assert.equal(ai.source, 'ai')
  assert.equal(ai.languageNote, 'draft — native-speaker check needed')
  const tpl = await composeReminderDraft({ ...REQ, language: 'pcm' }, VALUES, { model: stub('nope'), modelId: MODEL_ID, claimCall: allow })
  assert.equal(tpl.source, 'template')
  assert.equal(tpl.languageNote, PIDGIN_REVIEW_NOTE)
})
test('compose: the existing fake model answers in the classifier format, so the fixed template is used', async () => {
  const r = await composeReminderDraft(REQ, VALUES, { model: createFakeModel(), modelId: MODEL_ID, claimCall: allow })
  assert.equal(r.source, 'template')
  assert.equal(r.fallbackReason, 'invalid_digits')
  assert.equal(r.text, fillPlaceholders(fallbackTemplate('en', 'date', false), valuesFor(VALUES)))
  assert.equal(r.reviewRequired, true)
})
test('compose: cap reached uses the template and makes no model call', async () => {
  let calls = 0
  const model: DraftModel = async () => { calls++; return GOOD_EN }
  const r = await composeReminderDraft(REQ, VALUES, { model, modelId: MODEL_ID, claimCall: async () => false })
  assert.equal(r.source, 'template')
  assert.equal(r.fallbackReason, 'cap_reached')
  assert.equal(calls, 0)
})
test('compose: a failing cap check uses the template and makes no model call', async () => {
  let calls = 0
  const model: DraftModel = async () => { calls++; return GOOD_EN }
  const r = await composeReminderDraft(REQ, VALUES, { model, modelId: MODEL_ID, claimCall: async () => { throw new Error('db down') } })
  assert.equal(r.fallbackReason, 'cap_reached')
  assert.equal(calls, 0)
})
test('compose: a model that is not an EU Nova profile is refused before the cap is claimed', async () => {
  let claims = 0
  for (const modelId of ['global.amazon.nova-lite-v1:0', 'us.amazon.nova-lite-v1:0', 'other.vendor-model-v1', '']) {
    const r = await composeReminderDraft(REQ, VALUES, { model: stub(GOOD_EN), modelId, claimCall: async () => { claims++; return true } })
    assert.equal(r.source, 'template')
    assert.equal(r.fallbackReason, 'model_profile')
  }
  assert.equal(claims, 0)
})
test('compose: a model error or timeout uses the template, and the cap is claimed once only', async () => {
  let claims = 0
  const claim = async () => { claims++; return true }
  const fail: DraftModel = async () => { throw new Error('boom') }
  const r1 = await composeReminderDraft(REQ, VALUES, { model: fail, modelId: MODEL_ID, claimCall: claim })
  assert.equal(r1.fallbackReason, 'model_error')
  assert.equal(claims, 1)
  const hang: DraftModel = (_i, signal) => new Promise((_res, rej) => signal.addEventListener('abort', () => rej(new Error('aborted'))))
  const r2 = await composeReminderDraft(REQ, VALUES, { model: hang, modelId: MODEL_ID, claimCall: allow, timeoutMs: 20 })
  assert.equal(r2.source, 'template')
  assert.equal(r2.fallbackReason, 'model_error')
})
test('compose: every kind of bad draft falls back to the template, with the reason named', async () => {
  const cases: [string, string][] = [
    [GOOD_EN + ' Price is ₦5,000', 'invalid_price'],
    [GOOD_EN + ' See https://example.com', 'invalid_link'],
    [GOOD_EN + ' Call 08000000001', 'invalid_phone_number'],
    [GOOD_EN.replace('{workshop}', 'us'), 'invalid_missing_placeholder'],
    [GOOD_EN.replace('{service}', '{plate}'), 'invalid_unknown_placeholder'],
    ['Hi', 'invalid_too_short'],
    [GOOD_EN.padEnd(MAX_DRAFT_CHARS + 1, 'a'), 'invalid_too_long'],
  ]
  for (const [draft, why] of cases) {
    const r = await composeReminderDraft(REQ, VALUES, { model: stub(draft), modelId: MODEL_ID, claimCall: allow })
    assert.equal(r.source, 'template', why)
    assert.equal(r.fallbackReason, why)
    assert.deepEqual(findUnfilled(r.text), [])
  }
})
test('compose: a filled draft that would run too long falls back to the template', async () => {
  const long = { ...VALUES, vehicle: 'v'.repeat(MAX_FILLED_CHARS) }
  const r = await composeReminderDraft(REQ, long, { model: stub(GOOD_EN), modelId: MODEL_ID, claimCall: allow })
  assert.equal(r.source, 'template')
  assert.equal(r.fallbackReason, 'fill_failed')
})
test('compose: a date reminder with no date value asks for neither date nor mileage and still fills completely', async () => {
  const seen: string[] = []
  const spy: DraftModel = async (input) => { seen.push(input.messages[0].content[0].text); return 'Hello {first_name}, {workshop} here. Your {vehicle} is due for a service soon. Reply to book.' }
  const r = await composeReminderDraft(REQ, { ...VALUES, dueDate: null }, { model: spy, modelId: MODEL_ID, claimCall: allow })
  assert.match(seen[0], /due: no due date or mileage/)
  assert.equal(r.source, 'ai')
  assert.deepEqual(findUnfilled(r.text), [])
  const t = await composeReminderDraft(REQ, { ...VALUES, dueDate: null }, { model: stub('x'), modelId: MODEL_ID, claimCall: allow })
  assert.deepEqual(findUnfilled(t.text), [])
})
test('compose: no result ever contains an unfilled placeholder, for any language, due kind and overdue state', async () => {
  for (const language of LANGS) for (const trigger of TRIGGERS) for (const overdue of [true, false]) {
    const r = await composeReminderDraft({ language, trigger, overdue }, VALUES, { model: stub('bad'), modelId: MODEL_ID, claimCall: allow })
    assert.equal(r.source, 'template')
    assert.deepEqual(findUnfilled(r.text), [])
    assert.equal(r.reviewRequired, true)
  }
})

// reply-capture-ai task 21.1: render tests for the reply sheet, the Why panel and the reminder row's
// reply controls (react-dom/server, as the Pit Wall render tests do). Everything is drawn from plain
// props, so no backend is needed. All names and numbers here are invented.
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import WhyPanel, {
  AI_ONLY_SUGGESTS, CHOOSE_PROMPT, CONFIRM_LABEL, MILEAGE_LABEL, NO_KEY_WORDS, NOT_SURE_TEXT, STOP_CONFIRM_LABEL, WHY_HEADING,
  WHY_OFFLINE_REASON, confirmTap, initialChoice, initialMileageText, parseMileageField, type WhyPanelProps, type WhyResult,
} from '../src/components/WhyPanel.tsx'
import {
  ReplySheetView, ADD_REPLY_LABEL, CANCEL_LABEL, READING_TEXT, SORT_LABEL, afterConfirm, counterText, sortedAs,
  type ReplySheetViewProps,
} from '../src/components/ReplySheet.tsx'
import ReminderRow, {
  CALL_DONE_LABEL, NEEDS_CALL_LABEL, OFFLINE_REASON, REPLY_NOT_SORTED, WANTS_ANOTHER_DAY_LABEL,
} from '../src/components/ReminderRow.tsx'
import { CATEGORIES, categoryLabel, type ReplyCategory } from '../src/lib/replyUi.ts'
import { AI_CAP_REACHED, AI_UNAVAILABLE, MILEAGE_NOT_SAVED, canUseReplies, mileageOutcome } from '../src/replies.ts'
import type { QueueRow, ReplyRow } from '../src/lib/pitWall.ts'

const decode = (h: string) => h.replace(/&#x27;/g, "'").replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
const textOf = (h: string) => decode(h.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ')

const NEVER_USE = ['DRS', 'ERS', 'undercut', 'overcut', 'scrub', 'marbles', 'parc ferm', 'F1', 'Formula 1', 'Ferrari', 'Mercedes', 'Red Bull', 'McLaren', 'Williams', 'Alpine', 'Haas', 'Aston Martin']
// Car brand words are kept as digests in the reply test set's data check. They are read from there,
// so no brand name is written in this file either.
const BRAND_DIGESTS = new Set(
  readFileSync(new URL('./reply-test-set.test.ts', import.meta.url), 'utf8').match(/\b[0-9a-f]{16}\b/g) ?? [],
)
const digest = (w: string) => createHash('sha256').update(w).digest('hex').slice(0, 16)

const LABELS: Record<ReplyCategory, string> = {
  book: 'Wants to book',
  reschedule: 'Wants another day',
  unhappy: 'Not happy, needs a call',
  stop: 'Wants us to stop messages',
  other: 'Something else',
}

const result = (category: ReplyCategory, confidence: number, key_words: string[] = ['come on friday']): WhyResult => ({ category, confidence, key_words })
const panel = (over: Partial<WhyPanelProps> = {}) =>
  renderToStaticMarkup(createElement(WhyPanel, { result: result('book', 0.9), mileage: '', offline: false, ...over }))
const checkedChoices = (html: string) => [...html.matchAll(/<input type="radio"[^>]*>/g)].map((m) => m[0]).filter((t) => /checked=""/.test(t)).map((t) => /value="(\w+)"/.exec(t)![1])

const ROW: QueueRow = {
  vehicleId: 'v1', customerId: 'c1', serviceRecordId: 's1', leadReminderId: 'r1', cycleReminderIds: ['r1'], status: 'due_soon', lostKind: null,
  rank: 1, customerName: 'Adeola Customer1', vehicleLabel: 'Saloon', plate: 'DEM101AA', mileageKm: 61200, effectiveDays: 5, trigger: 'date',
  reason: 'Due in 5 days', delta: '+5 days', bookedFor: null, whatsappE164: '+2348000000101', whatsappConsentGiven: true, dueDate: '2026-12-20',
  dueMileage: null, serviceType: 'Oil and filter change', newestReply: null, needsCall: false, callbackReplyId: null, wantsAnotherDay: false,
}
const reply = (over: Partial<ReplyRow> = {}): ReplyRow => ({
  id: 'p1', reminder_id: 'r1', reply_text: 'I will come on Friday', created_at: '2026-12-14T09:00:00Z', ai_category: null, ai_confidence: null,
  ai_key_words: null, ai_extracted_mileage: null, ai_model: null, final_category: null, needs_callback: false, ...over,
} as ReplyRow)
const rowHtml = (over: Partial<QueueRow> = {}, props: Record<string, unknown> = {}) =>
  renderToStaticMarkup(createElement(ReminderRow, { row: { ...ROW, ...over }, expanded: true, offline: false, ...props }))
const view = (over: Partial<ReplySheetViewProps> = {}) =>
  renderToStaticMarkup(createElement(ReplySheetView, {
    row: ROW, phase: 'compose', offline: false, text: '', result: null, mileage: '', ...over,
  }))

// ---- Why panel ----

test('the Why panel preselects the AI category at 0.6 and above', () => {
  for (const c of CATEGORIES) {
    for (const confidence of [0.6, 0.61, 0.85, 1]) {
      const html = panel({ result: result(c, confidence) })
      assert.deepEqual(checkedChoices(html), [c], `${c} at ${confidence}`)
      assert.doesNotMatch(textOf(html), new RegExp(NOT_SURE_TEXT))
    }
  }
  assert.equal(initialChoice(result('stop', 0.6)), 'stop')
})

test('below 0.6 nothing is preselected and the panel says "AI isn\'t sure"', () => {
  for (const c of CATEGORIES) {
    for (const confidence of [0, 0.3, 0.59, 0.5999]) {
      const html = panel({ result: result(c, confidence) })
      assert.deepEqual(checkedChoices(html), [], `${c} at ${confidence}`)
      assert.match(textOf(html), /AI isn't sure/)
      assert.match(textOf(html), new RegExp(CHOOSE_PROMPT))
    }
  }
  assert.equal(initialChoice(result('book', 0.59)), null)
  assert.equal(NOT_SURE_TEXT, "AI isn't sure")
})

test('staff can change the choice: an explicit selection beats the suggestion', () => {
  assert.deepEqual(checkedChoices(panel({ result: result('book', 0.9), selected: 'other' })), ['other'])
  assert.deepEqual(checkedChoices(panel({ result: result('book', 0.9), selected: null })), [])
  assert.deepEqual(checkedChoices(panel({ result: result('book', 0.3), selected: 'stop' })), ['stop'])
})

test('every Category is an icon plus its label, never colour alone', () => {
  const html = panel()
  const labels = [...html.matchAll(/<label class="pw-choice[^"]*">([\s\S]*?)<\/label>/g)].map((m) => m[1])
  assert.equal(labels.length, 5)
  labels.forEach((inner, i) => {
    const c = CATEGORIES[i]
    assert.match(inner, /<svg[^>]*aria-hidden="true"[^>]*>[\s\S]*?<\/svg>/, `${c} has an icon`)
    assert.match(inner, new RegExp(`<span class="pw-choice__label">${LABELS[c]}</span>`), `${c} has its label`)
    assert.equal(categoryLabel(c), LABELS[c])
  })
  const icons = labels.map((l) => /<svg[\s\S]*?<\/svg>/.exec(l)![0])
  assert.equal(new Set(icons).size, 5, 'each Category has its own icon')
})

test('the five choices are native radio buttons in one labelled group, each a whole labelled tap area', () => {
  const html = panel()
  assert.match(html, /<fieldset class="pw-why__choices"><legend class="pw-why__legend">What did the customer mean\?<\/legend>/)
  const radios = [...html.matchAll(/<input type="radio" class="pw-choice__input" name="pw-reply-category"[^>]*?value="(\w+)"/g)].map((m) => m[1])
  assert.deepEqual(radios, [...CATEGORIES])
  // The 48px minimum for .pw-choice, .pw-action and .pw-input is set in the stylesheet (task 24).
  assert.equal([...html.matchAll(/<label class="pw-choice/g)].length, 5)
  assert.match(html, /<button type="button" class="pw-action pw-action--primary"/)
})

test('heading, and wording that the AI only suggests and staff decide', () => {
  const html = panel()
  assert.match(html, /<h3 class="pw-why__title" id="pw-why-title">Why the AI decided<\/h3>/)
  assert.equal(WHY_HEADING, 'Why the AI decided')
  const text = textOf(html)
  assert.match(text, /The AI only suggests\./)
  assert.match(text, /You decide what the customer meant\./)
  assert.equal(AI_ONLY_SUGGESTS, 'The AI only suggests. You decide what the customer meant.')
  // Nothing says or implies that the AI makes the decision (Requirement 15.12).
  assert.doesNotMatch(text.replace(WHY_HEADING, ''), /AI (decides|decided|has decided|chose for you|will decide)|automatically/i)
})

test('the panel shows the label, the confidence as a percentage and the key words', () => {
  const text = textOf(panel({ result: result('unhappy', 0.82, ['too long', 'not happy']) }))
  assert.match(text, /Not happy, needs a call/)
  assert.match(text, /Confidence 82%/)
  assert.match(text, /too long/)
  assert.match(text, /not happy/)
  assert.match(textOf(panel({ result: result('book', 0.9, []) })), /No clear words picked out\./)
  assert.equal(NO_KEY_WORDS, 'No clear words picked out.')
})

test('markup in AI text is escaped and never becomes an element, a link or an image', () => {
  const evil = ['<script>alert(1)</script>', '<img src=x onerror=alert(1)>', '<a href="https://example.test">go</a>', '<b>bold</b>']
  const html = panel({ result: result('book', 0.9, evil) })
  assert.doesNotMatch(html, /<script|<img|<a\b|<b>/i)
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/)
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/)
  for (const f of ['WhyPanel.tsx', 'ReplySheet.tsx', 'ReminderRow.tsx']) {
    assert.doesNotMatch(readFileSync(new URL(`../src/components/${f}`, import.meta.url), 'utf8'), /dangerouslySetInnerHTML|innerHTML/, f)
  }
  // A stored reply is plain text too.
  const sheet = view({ phase: 'review', storedText: '<img src=x onerror=alert(1)>', result: null })
  assert.doesNotMatch(sheet, /<img/i)
  assert.match(sheet, /&lt;img src=x/)
})

test('the "Mileage from reply (km)" field shows with an AI figure, and empty without an AI result', () => {
  const withAi = panel({ mileage: initialMileageText(48000) })
  assert.match(withAi, /<span class="pw-field__label">Mileage from reply \(km\)<\/span>/)
  assert.match(withAi, /<input class="pw-input" type="text" inputMode="numeric"[^>]*value="48000"/)
  const none = panel({ result: null, mileage: initialMileageText(undefined) })
  assert.match(none, /Mileage from reply \(km\)/)
  assert.match(none, /<input class="pw-input" type="text" inputMode="numeric"[^>]*value=""/)
  const aiNoKm = panel({ mileage: initialMileageText(null) })
  assert.match(aiNoKm, /value=""/)
  assert.equal(MILEAGE_LABEL, 'Mileage from reply (km)')
  assert.doesNotMatch(none, /Why the AI decided/)
})

test('the mileage box is read as a whole number, empty meaning no reading', () => {
  assert.deepEqual(parseMileageField(''), { ok: true, km: null })
  assert.deepEqual(parseMileageField('   '), { ok: true, km: null })
  assert.deepEqual(parseMileageField('48000'), { ok: true, km: 48000 })
  assert.deepEqual(parseMileageField('48,000'), { ok: true, km: 48000 })
  for (const bad of ['48k', '4.5', 'abc', '-5', '0', '1500001']) {
    const r = parseMileageField(bad)
    assert.equal(r.ok, false, bad)
    if (!r.ok) assert.ok(r.message.length > 0 && !/Error|undefined/.test(r.message), bad)
  }
})

test('"Confirm" is disabled with no choice, and offers the choose-prompt', () => {
  const none = panel({ result: result('book', 0.3) })
  assert.match(none, /<button type="button" class="pw-action pw-action--primary" disabled="" aria-describedby="pw-why-choose">Confirm<\/button>/)
  assert.match(textOf(none), /Choose what the customer meant\./)
  const picked = panel({ result: result('book', 0.3), selected: 'other' })
  assert.doesNotMatch(picked, /<button[^>]*disabled=""/)
  assert.doesNotMatch(textOf(picked), new RegExp(CHOOSE_PROMPT))
  const manual = panel({ result: null })
  assert.match(manual, /<button[^>]*disabled=""[^>]*>Confirm<\/button>/)
  assert.equal(CONFIRM_LABEL, 'Confirm')
})

test('the stop decision needs a second tap labelled "Tap again to stop all messages to this customer"', () => {
  assert.deepEqual(confirmTap('stop', false), { armed: true, fire: false })
  assert.deepEqual(confirmTap('stop', true), { armed: false, fire: true })
  for (const c of CATEGORIES.filter((x) => x !== 'stop')) {
    assert.deepEqual(confirmTap(c, false), { armed: false, fire: true }, c)
    assert.deepEqual(confirmTap(c, true), { armed: false, fire: true }, c)
  }
  assert.equal(STOP_CONFIRM_LABEL, 'Tap again to stop all messages to this customer')
  const first = panel({ result: result('stop', 0.9) })
  assert.match(textOf(first), /Confirm/)
  assert.doesNotMatch(textOf(first), /Tap again/)
  const armed = panel({ result: result('stop', 0.9), stopArmed: true })
  assert.match(armed, />Tap again to stop all messages to this customer<\/button>/)
  // A stale armed flag never changes the button for another Category.
  assert.match(panel({ result: result('book', 0.9), stopArmed: true }), />Confirm<\/button>/)
})

test('offline: Confirm is disabled with the reason "You\'re offline."', () => {
  const html = panel({ selected: 'book', offline: true })
  assert.match(html, /<button[^>]*disabled=""[^>]*aria-describedby="pw-why-offline"[^>]*>Confirm<\/button>/)
  assert.match(textOf(html), /You're offline\./)
  assert.equal(WHY_OFFLINE_REASON, "You're offline.")
  assert.doesNotMatch(panel({ selected: 'book' }), /offline/i)
})

// ---- Manual picker ----

test('the Manual_Picker shows its two messages with the five choices and nothing preselected', () => {
  for (const notice of [AI_UNAVAILABLE, AI_CAP_REACHED]) {
    const html = view({ phase: 'review', result: null, notice, storedText: 'Please call me' })
    assert.match(textOf(html), new RegExp(notice.replace(/[.']/g, '.')))
    assert.deepEqual(checkedChoices(html), [])
    assert.equal([...html.matchAll(/type="radio"/g)].length, 5)
    assert.doesNotMatch(html, /Why the AI decided/)
  }
  assert.equal(AI_UNAVAILABLE, "The AI couldn't read this reply. Please choose what the customer meant.")
  assert.equal(AI_CAP_REACHED, "Today's AI limit has been reached. Please choose what the customer meant.")
})

// ---- Reply sheet ----

test('the Reply_Box is a labelled dialog with Sort this reply and Cancel', () => {
  const html = view()
  assert.match(html, /role="dialog" aria-modal="true" aria-labelledby="pw-reply-title"/)
  assert.match(html, /<h2 class="pw-h2" id="pw-reply-title" tabindex="-1">Add customer&#x27;s reply<\/h2>/)
  assert.match(html, /<label class="pw-field" for="pw-reply-box"><span class="pw-field__label">Customer&#x27;s reply<\/span><\/label><textarea id="pw-reply-box"/)
  assert.match(html, /<button type="submit" class="pw-action pw-action--primary">Sort this reply<\/button>/)
  assert.match(html, /<button type="button" class="pw-action">Cancel<\/button>/)
  assert.equal(ADD_REPLY_LABEL, "Add customer's reply")
  assert.equal(SORT_LABEL, 'Sort this reply')
  assert.equal(CANCEL_LABEL, 'Cancel')
})

test('the character counter shows only while the box holds text', () => {
  assert.doesNotMatch(view({ text: '' }), /characters left/)
  assert.match(textOf(view({ text: 'Please call me' })), /986 characters left/)
  assert.equal(counterText('a'.repeat(1000)), '0 characters left')
  assert.match(counterText('a'.repeat(1003)), /3 characters over the limit/)
})

test('a polite live region says "Reading the reply…" while sorting, and the button is disabled', () => {
  for (const phase of ['storing', 'sorting'] as const) {
    const html = view({ phase, text: 'Please call me' })
    assert.match(decode(html), /<p class="pw-sheet__status" role="status" aria-live="polite">Reading the reply\u2026<\/p>/)
    assert.match(html, /<button type="submit" class="pw-action pw-action--primary" disabled="">/)
  }
  assert.equal(READING_TEXT, 'Reading the reply\u2026')
  assert.match(view(), /<p class="pw-sheet__status" role="status" aria-live="polite"><\/p>/)
})

test('a refusal is shown as plain words in an alert', () => {
  const html = view({ text: '  ', error: "Paste or type the customer's reply first." })
  assert.match(html, /role="alert">Paste or type the customer&#x27;s reply first\.<\/p>/)
})

test('offline: "Sort this reply" is disabled with "You\'re offline."', () => {
  const html = view({ offline: true, text: 'Please call me' })
  assert.match(html, /<button type="submit" class="pw-action pw-action--primary" disabled="" aria-describedby="pw-reply-offline">/)
  assert.match(textOf(html), /You're offline\./)
})

test('the review step shows the stored reply, the Why panel and a Close button', () => {
  const html = view({ phase: 'review', storedText: 'Please call me', result: result('unhappy', 0.9), mileage: '' })
  assert.match(textOf(html), /What the customer wrote Please call me/)
  assert.match(html, /Why the AI decided/)
  assert.deepEqual(checkedChoices(html), ['unhappy'])
  assert.match(html, />Close<\/button>/)
})

test('after a decision: the polite announcement, "Mileage saved", and the refusal wording', () => {
  assert.equal(sortedAs('book'), 'Reply sorted as: Wants to book.')
  const saved = afterConfirm('other', mileageOutcome({ mileage: 'saved' }, 48000))
  assert.deepEqual(saved, { lines: ['Reply sorted as: Something else.', 'Mileage saved: 48,000 km.'], openBook: false })
  const refused = afterConfirm('reschedule', mileageOutcome({ mileage: 'refused:reading_lower_than_previous', previous_reading_km: 52400 }, 48000))
  assert.equal(refused.lines[0], 'Reply sorted as: Wants another day.')
  assert.equal(refused.lines[1], MILEAGE_NOT_SAVED)
  assert.equal(
    refused.lines[2],
    'This mileage is lower than the last reading of 52,400 km. Check the figure, or ask an owner or manager to correct the earlier reading.',
  )
  assert.deepEqual(afterConfirm('unhappy', mileageOutcome({ mileage: 'none' }, null)).lines, ['Reply sorted as: Not happy, needs a call.'])
  const html = view({ phase: 'done', doneMessages: saved.lines })
  assert.match(decode(html), /<p class="pw-sheet__status" role="status" aria-live="polite">Reply sorted as: Something else\.<\/p>/)
  assert.match(textOf(html), /Mileage saved: 48,000 km\./)
})

test('only a book decision opens the Book_Sheet; reschedule does not open a sheet', () => {
  for (const c of CATEGORIES) {
    assert.equal(afterConfirm(c, { kind: 'none' }).openBook, c === 'book', c)
  }
})

// ---- Reminder row ----

const staffRow = (over: Partial<QueueRow> = {}, props: Record<string, unknown> = {}) =>
  rowHtml(over, { canReply: true, onAddReply: () => undefined, ...props })

test('a staff row offers "Add customer\'s reply" in its expanded part', () => {
  const html = staffRow()
  assert.match(html.slice(html.indexOf('pw-row__more')), /<button type="button" class="pw-action"[^>]*>Add customer&#x27;s reply<\/button>/)
})

test('a mechanic sees no reply control, no reply text and no reply chip', () => {
  const flagged = {
    newestReply: reply({ reply_text: 'Secret words from a customer' }), needsCall: true, callbackReplyId: 'p1', wantsAnotherDay: true,
  }
  const html = rowHtml(flagged)
  const text = textOf(html)
  for (const s of [ADD_REPLY_LABEL, CALL_DONE_LABEL, NEEDS_CALL_LABEL, WANTS_ANOTHER_DAY_LABEL, REPLY_NOT_SORTED, 'Secret words', 'Check this reply']) {
    assert.doesNotMatch(text, new RegExp(s.replace(/'/g, '.')), s)
  }
  assert.equal(canUseReplies('mechanic'), false)
  assert.equal(canUseReplies(null), false)
  for (const r of ['owner', 'manager', 'service_adviser'] as const) assert.equal(canUseReplies(r), true, r)
  // Rendering a whole sheet for a mechanic is never reached, but the row itself never offers it.
  assert.doesNotMatch(rowHtml({}, { onAddReply: () => undefined }), /Add customer/)
})

test('"Needs a call" is an icon plus text, with "Call done" in the expanded row', () => {
  const html = staffRow({ needsCall: true, callbackReplyId: 'p1' }, { onCallDone: () => undefined })
  assert.match(html, /<span class="pw-chip pw-chip--call"><svg[^>]*>[\s\S]*?<\/svg><span>Needs a call<\/span><\/span>/)
  assert.match(html, /<button type="button" class="pw-action">Call done<\/button>/)
  const clear = staffRow()
  assert.doesNotMatch(clear, /Needs a call|Call done/)
})

test('"Wants another day" is an icon plus text and opens no sheet', () => {
  const html = staffRow({ wantsAnotherDay: true, newestReply: reply({ final_category: 'reschedule' }) })
  assert.match(html, /<span class="pw-chip pw-chip--another-day"><svg[^>]*>[\s\S]*?<\/svg><span>Wants another day<\/span><\/span>/)
  assert.match(textOf(html), /Customer replied: Wants another day/)
  assert.doesNotMatch(html, /pw-sheet/)
})

test('an unsorted reply is summed up and can be checked; a sorted one cannot', () => {
  const unsorted = staffRow({ newestReply: reply() }, { onCheckReply: () => undefined })
  assert.match(textOf(unsorted), /Customer replied\. Not sorted yet\./)
  assert.match(unsorted, />Check this reply<\/button>/)
  const sorted = staffRow({ newestReply: reply({ final_category: 'book' }) }, { onCheckReply: () => undefined })
  assert.match(textOf(sorted), /Customer replied: Wants to book/)
  assert.doesNotMatch(sorted, /Check this reply/)
})

test('offline: every reply control on the row is disabled, with the reason "You\'re offline."', () => {
  const html = rowHtml(
    { needsCall: true, callbackReplyId: 'p1', newestReply: reply() },
    { canReply: true, onAddReply: () => undefined, onCheckReply: () => undefined, onCallDone: () => undefined, offline: true },
  )
  for (const label of ['Add customer&#x27;s reply', 'Check this reply', 'Call done']) {
    assert.match(html, new RegExp(`<button type="button" class="pw-action" disabled=""[^>]*>${label}</button>`), label)
  }
  assert.match(textOf(html), /You're offline\./)
  assert.equal(OFFLINE_REASON, "You're offline.")
})

// ---- Whole-surface rules ----

function everything(): string {
  const parts = [
    panel(), panel({ result: result('book', 0.2, []) }), panel({ result: null, notice: AI_UNAVAILABLE }), panel({ result: null, notice: AI_CAP_REACHED }),
    panel({ result: result('stop', 0.9), stopArmed: true, offline: true }),
    view(), view({ text: 'Please call me', offline: true }), view({ phase: 'sorting' }),
    view({ phase: 'review', storedText: 'Please call me', result: result('book', 0.8), mileage: '48000', mileageError: 'x' }),
    view({ phase: 'done', doneMessages: afterConfirm('book', { kind: 'none' }).lines }),
    staffRow({ needsCall: true, callbackReplyId: 'p1', wantsAnotherDay: true, newestReply: reply() }, { onCallDone: () => undefined, onCheckReply: () => undefined }),
  ]
  return parts.join('\n')
}

test('no <img>, and every icon is an inline stroke-only SVG in currentColor', () => {
  const html = everything()
  assert.doesNotMatch(html, /<img\b/i)
  const svgs = [...html.matchAll(/<svg\b[^>]*>/g)].map((m) => m[0])
  assert.ok(svgs.length > 10)
  for (const s of svgs) {
    assert.match(s, /fill="none"/)
    assert.match(s, /stroke="currentColor"/)
    assert.match(s, /aria-hidden="true"/)
  }
  assert.doesNotMatch(html, /fill="(?!none)[^"]*"/)
})

test('no "Never use" term, team name or car brand in anything these screens say', () => {
  const text = textOf(everything())
  for (const w of NEVER_USE) assert.equal(new RegExp(`\\b${w}`, 'i').test(text), false, `"${w}" must not appear`)
  for (const word of text.toLowerCase().match(/[a-z0-9]+/g) ?? []) {
    assert.ok(!BRAND_DIGESTS.has(digest(word)), 'a car brand word appears')
  }
  for (const f of ['WhyPanel.tsx', 'ReplySheet.tsx', 'ReminderRow.tsx', 'PitWallScreen.tsx']) {
    const src = readFileSync(new URL(`../src/components/${f}`, import.meta.url), 'utf8')
    for (const word of src.toLowerCase().match(/[a-z0-9]+/g) ?? []) {
      assert.ok(!BRAND_DIGESTS.has(digest(word)), `${f} holds a car brand word`)
    }
  }
})

test('every user-facing string is worded as in requirements.md', () => {
  const req = readFileSync(new URL('../.kiro/specs/reply-capture-ai/requirements.md', import.meta.url), 'utf8').replace(/\s+/g, ' ')
  const shown = textOf(everything())
  const strings = [
    "Add customer's reply", 'Sort this reply', 'Cancel', 'Reading the reply\u2026', 'Why the AI decided', "AI isn't sure",
    'No clear words picked out.', 'Choose what the customer meant.', 'Mileage from reply (km)', 'Confirm',
    'Tap again to stop all messages to this customer', 'Needs a call', 'Wants another day', 'Call done', "You're offline.",
    'Wants to book', 'Not happy, needs a call', 'Wants us to stop messages', 'Something else',
    "The AI couldn't read this reply. Please choose what the customer meant.",
    "Today's AI limit has been reached. Please choose what the customer meant.",
    'Reply sorted as: Wants to book.',
  ]
  for (const s of strings) {
    assert.ok(req.includes(s) || req.includes(s.replace(/\u2026$/, '\u2026')), `requirements.md has "${s}"`)
    if (s !== 'Reply sorted as: Wants to book.' && s !== 'Cancel') assert.ok(shown.includes(s) || shown.includes(s.replace(/\u2026$/, '...')), `the screens show "${s}"`)
  }
  assert.equal(sortedAs('book'), 'Reply sorted as: Wants to book.')
  assert.ok(req.includes('Mileage saved: 48,000 km.'))
  assert.ok(req.includes("We couldn't save your choice. Nothing has changed. Please try again."))
  assert.ok(req.includes('This mileage is lower than the last reading of 52,400 km. Check the figure, or ask an owner or manager to correct the earlier reading.'))
})

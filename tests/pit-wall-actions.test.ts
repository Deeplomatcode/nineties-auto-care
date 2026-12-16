// Spec 4a task 11.1: rendering and interaction tests for Checkpoint E — the Send and Book sheets,
// two-tap Mark lost and Reopen. The decisions live in src/lib/pitWallActions.ts with the writes and
// navigation injected, so the order of things is proven without a browser; the sheets and rows are
// rendered with react-dom/server, as the other UI tests do.
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import SendSheet, { OPEN_WHATSAPP } from '../src/components/SendSheet.tsx'
import BookSheet from '../src/components/BookSheet.tsx'
import ReminderRow from '../src/components/ReminderRow.tsx'
import {
  announce, bookingPrefill, CHECKING_CONSENT, CONSENT_CHECK_FAILED_TEXT, CONSENT_MISSING_TEXT, MARK_LOST_CONFIRM_LABEL,
  markLostTap, messageForRow, NO_WHATSAPP_NUMBER, OFFLINE_TEXT, runBook, runSend, sendBlockReason, type ConsentState,
} from '../src/lib/pitWallActions.ts'
import { CONSENT_MISSING, REOPENED_NOT_BOOKED, SEND_FAILED } from '../src/pitWall.ts'
import { BOOKING_IN_PAST, BOOKING_NO_DAY, BOOKING_NO_TIME } from '../src/lib/bookingTime.ts'
import type { QueueRow, QueueStatus } from '../src/lib/pitWall.ts'

const decode = (h: string) => h.replace(/&#x27;/g, "'").replace(/&amp;/g, '&').replace(/&quot;/g, '"')
const textOf = (h: string) => decode(h.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ')
const NOW = new Date('2026-12-15T09:00:00Z') // 10:00 in Lagos

function row(status: QueueStatus, extra: Partial<QueueRow> = {}): QueueRow {
  return {
    vehicleId: 'v1', customerId: 'c1', serviceRecordId: 's1', leadReminderId: 'r-lead', cycleReminderIds: ['r-lead', 'r-old'],
    status, lostKind: status === 'lost' ? 'marked' : null, rank: 1, customerName: 'Adeola Fagbenle', vehicleLabel: 'Saloon',
    plate: 'DEM101AA', mileageKm: 58200, effectiveDays: status === 'overdue' ? -12 : 5, trigger: 'date',
    reason: '', delta: '', bookedFor: status === 'booked' ? '2026-12-17T09:00:00Z' : null, whatsappE164: '+2348000000101',
    whatsappConsentGiven: true, dueDate: '2026-12-20', dueMileage: 61000, serviceType: 'Oil and filter change', ...extra,
  }
}
const sendSheet = (p: { consent?: ConsentState; offline?: boolean; row?: QueueRow; error?: string | null; fallbackUrl?: string | null; busy?: boolean }) =>
  renderToStaticMarkup(createElement(SendSheet, {
    row: p.row ?? row('due_soon'), workshopName: 'Demo Workshop', consent: p.consent ?? 'given', offline: p.offline ?? false,
    busy: p.busy ?? false, error: p.error ?? null, fallbackUrl: p.fallbackUrl ?? null,
  }))
const finalSend = (html: string) => html.match(/<button type="button" class="pw-action pw-action--primary"[^>]*>/)![0]

// ---- Send: why the button is disabled ----
test('sendBlockReason: offline, no number, checking, check failed, no consent — in that order — and null when sendable', () => {
  assert.deepEqual(sendBlockReason(row('due_soon'), 'given', true), { text: OFFLINE_TEXT, linkToCustomer: false })
  assert.deepEqual(sendBlockReason(row('due_soon', { whatsappE164: null }), 'given', false), { text: NO_WHATSAPP_NUMBER, linkToCustomer: true })
  assert.deepEqual(sendBlockReason(row('due_soon'), 'checking', false), { text: CHECKING_CONSENT, linkToCustomer: false })
  assert.deepEqual(sendBlockReason(row('due_soon'), 'error', false), { text: CONSENT_CHECK_FAILED_TEXT, linkToCustomer: false })
  assert.deepEqual(sendBlockReason(row('due_soon'), 'not_given', false), { text: CONSENT_MISSING_TEXT, linkToCustomer: true })
  assert.equal(sendBlockReason(row('due_soon'), 'given', false), null)
  assert.equal(CONSENT_MISSING_TEXT, CONSENT_MISSING, 'the sheet and the backend error use the same words')
  assert.equal(NO_WHATSAPP_NUMBER, "No WhatsApp number on file. Add one on the customer's page.")
})

test('Send sheet: a labelled modal dialog with the message preview, focusable title and a Close button', () => {
  const html = sendSheet({})
  assert.match(html, /role="dialog" aria-modal="true" aria-labelledby="pw-send-title"/)
  assert.match(decode(html), /<h2 class="pw-h2" id="pw-send-title" tabindex="-1"><span class="pw-eyebrow">Pit board<\/span><span>Message preview<\/span><\/h2>/)
  assert.ok(textOf(html).includes(messageForRow(row('due_soon'), 'Demo Workshop')))
  assert.match(textOf(html), /Hello Adeola, this is Demo Workshop\. Your Saloon \(DEM101AA\) is due for its oil and filter change on 20 Dec 2026\./)
  assert.match(html, />Close<\/button>/)
  assert.doesNotMatch(finalSend(html), /disabled/)
  assert.match(html, /<span>Send on WhatsApp<\/span>/)
  assert.doesNotMatch(html, /<img\b|fill="(?!none)/)
})

test('Send sheet: each blocked case disables the final button and shows the exact reason, with a customer link where it helps', () => {
  const cases: [Parameters<typeof sendSheet>[0], string, boolean][] = [
    [{ row: row('due_soon', { whatsappE164: null }) }, NO_WHATSAPP_NUMBER, true],
    [{ consent: 'not_given' }, CONSENT_MISSING_TEXT, true],
    [{ offline: true }, OFFLINE_TEXT, false],
    [{ consent: 'checking' }, CHECKING_CONSENT, false],
    [{ consent: 'error' }, CONSENT_CHECK_FAILED_TEXT, false],
  ]
  for (const [props, reason, link] of cases) {
    const html = sendSheet(props)
    assert.match(finalSend(html), /disabled=""/, reason)
    assert.match(finalSend(html), /aria-describedby="pw-send-reason"/)
    assert.ok(textOf(html).includes(reason), reason)
    assert.equal(/href="#\/customers\/c1"/.test(html), link, `${reason}: customer link`)
  }
})

test('Send sheet: after saving, the "Open WhatsApp" fallback links to the same wa.me URL and Send cannot be tapped twice', () => {
  const url = 'https://wa.me/2348000000101?text=Hello'
  const html = sendSheet({ fallbackUrl: url })
  assert.match(html, new RegExp(`<a class="pw-action" href="${url.replace(/[?.]/g, '\\$&')}">${OPEN_WHATSAPP}</a>`))
  assert.match(finalSend(html), /disabled=""/)
  assert.match(textOf(sendSheet({ error: SEND_FAILED })), /We couldn't mark this reminder as sent, so we haven't opened WhatsApp\. Please try again\./)
  assert.match(sendSheet({ error: SEND_FAILED }), /role="alert"/)
  assert.match(sendSheet({ busy: true }), /Saving…/)
})

// ---- Send: the order of things ----
test('runSend saves first and only then navigates, to the exact wa.me URL for this row', async () => {
  const calls: string[] = []
  const res = await runSend(row('due_soon'), 'Demo Workshop', {
    markSent: async (id) => { calls.push(`save:${id}`); return { ok: true } },
    navigate: (url) => calls.push(`go:${url}`),
  })
  assert.equal(res.ok, true)
  const expected = `https://wa.me/2348000000101?text=${encodeURIComponent(messageForRow(row('due_soon'), 'Demo Workshop'))}`
  assert.deepEqual(calls, ['save:r-lead', `go:${expected}`])
  assert.deepEqual(res, { ok: true, url: expected })
})

test('runSend never opens WhatsApp when the save is refused or fails', async () => {
  for (const message of [CONSENT_MISSING, SEND_FAILED]) {
    let navigated = false
    const res = await runSend(row('overdue'), 'Demo Workshop', {
      markSent: async () => ({ ok: false, message }),
      navigate: () => { navigated = true },
    })
    assert.deepEqual(res, { ok: false, message })
    assert.equal(navigated, false)
  }
  let saved = false
  const none = await runSend(row('due_soon', { whatsappE164: null }), 'Demo Workshop', {
    markSent: async () => { saved = true; return { ok: true } },
    navigate: () => assert.fail('must not navigate'),
  })
  assert.deepEqual(none, { ok: false, message: NO_WHATSAPP_NUMBER })
  assert.equal(saved, false, 'no number: nothing is saved either')
})

test('the overdue message says it is overdue', () => {
  assert.match(messageForRow(row('overdue', { dueDate: '2026-12-03' }), 'Demo Workshop'), /was due for its oil and filter change on 3 Dec 2026 and is now overdue\./)
})

// ---- Book ----
test('Book sheet: labelled dialog, Day and Time inputs, "Book" or "Change booking", errors as alerts', () => {
  const book = (r: QueueRow, extra: Record<string, unknown> = {}) => renderToStaticMarkup(createElement(BookSheet, {
    row: r, date: '', time: '', error: null, busy: false, offline: false, ...extra,
  }))
  const html = book(row('contacted'))
  assert.match(html, /role="dialog" aria-modal="true" aria-labelledby="pw-book-title"/)
  assert.match(html, /<h2 class="pw-h2" id="pw-book-title" tabindex="-1">Book<\/h2>/)
  assert.match(html, /<label class="pw-field"><span class="pw-field__label">Day<\/span><input class="pw-input" type="date"/)
  assert.match(html, /<label class="pw-field"><span class="pw-field__label">Time<\/span><input class="pw-input" type="time"/)
  assert.match(book(row('booked')), /id="pw-book-title" tabindex="-1">Change booking<\/h2>/)
  for (const msg of [BOOKING_NO_DAY, BOOKING_IN_PAST, REOPENED_NOT_BOOKED]) {
    const h = book(row('contacted'), { error: msg })
    assert.ok(textOf(h).includes(msg))
    assert.match(h, /role="alert"/)
  }
  const off = book(row('contacted'), { offline: true })
  assert.match(textOf(off), /You're offline\./)
  assert.match(off, /<button type="submit" class="pw-action pw-action--primary" disabled="">/)
  const css = readFileSync(new URL('../src/styles/pitwall.css', import.meta.url), 'utf8')
  assert.match(css, /\.pw-input \{[^}]*min-height: 48px/, 'date and time inputs are at least 48px tall')
})

test('runBook validates first and writes nothing for a bad day or time', async () => {
  const deps = { book: async () => assert.fail('no write') as never, bookLost: async () => assert.fail('no write') as never }
  assert.deepEqual(await runBook(row('contacted'), '', '10:00', NOW, deps), { ok: false, message: BOOKING_NO_DAY })
  assert.deepEqual(await runBook(row('contacted'), '2026-12-16', '', NOW, deps), { ok: false, message: BOOKING_NO_TIME })
  assert.deepEqual(await runBook(row('contacted'), '2026-12-15', '09:59', NOW, deps), { ok: false, message: BOOKING_IN_PAST })
})

test('runBook books the lead reminder, and reopens first on a row marked lost; a "No response" row books normally', async () => {
  const calls: string[] = []
  const deps = {
    book: async (id: string, when: string) => { calls.push(`book:${id}:${when}`); return { ok: true as const } },
    bookLost: async (ids: string[], lead: string, when: string) => { calls.push(`bookLost:${ids.join('+')}:${lead}:${when}`); return { ok: true as const } },
  }
  assert.deepEqual(await runBook(row('contacted'), '2026-12-18', '10:00', NOW, deps), { ok: true, bookedFor: '2026-12-18T10:00:00+01:00' })
  await runBook(row('booked'), '2026-12-19', '14:30', NOW, deps)
  await runBook(row('lost'), '2026-12-18', '10:00', NOW, deps)
  await runBook(row('lost', { lostKind: 'no_response' }), '2026-12-18', '11:00', NOW, deps)
  assert.deepEqual(calls, [
    'book:r-lead:2026-12-18T10:00:00+01:00',
    'book:r-lead:2026-12-19T14:30:00+01:00',
    'bookLost:r-lead+r-old:r-lead:2026-12-18T10:00:00+01:00',
    'book:r-lead:2026-12-18T11:00:00+01:00',
  ])
  const failed = await runBook(row('lost'), '2026-12-18', '10:00', NOW, { ...deps, bookLost: async () => ({ ok: false as const, message: REOPENED_NOT_BOOKED }) })
  assert.deepEqual(failed, { ok: false, message: REOPENED_NOT_BOOKED })
})

test('bookingPrefill: Change booking starts from the existing booking in Lagos time; a new booking starts empty', () => {
  assert.deepEqual(bookingPrefill('2026-12-17T09:00:00Z'), { date: '2026-12-17', time: '10:00' })
  assert.deepEqual(bookingPrefill('2026-12-17T23:30:00Z'), { date: '2026-12-18', time: '00:30' })
  assert.deepEqual(bookingPrefill(null), { date: '', time: '' })
  assert.deepEqual(bookingPrefill('nonsense'), { date: '', time: '' })
})

// ---- Mark lost (two taps) and Reopen ----
test('markLostTap: the first tap arms, the second tap on the same row fires, another row re-arms', () => {
  assert.deepEqual(markLostTap(null, 'v1'), { armed: 'v1', fire: false })
  assert.deepEqual(markLostTap('v1', 'v1'), { armed: null, fire: true })
  assert.deepEqual(markLostTap('v1', 'v2'), { armed: 'v2', fire: false })
})

const rendered = (r: QueueRow, extra: Record<string, unknown> = {}) =>
  renderToStaticMarkup(createElement(ReminderRow, { row: r, expanded: true, offline: false, onPrimary: () => {}, onBook: () => {}, onMarkLost: () => {}, onReopen: () => {}, ...extra }))

test('the row\'s Mark lost reads "Tap again to mark lost" once armed, with no swipe; actions are live once wired', () => {
  const html = rendered(row('due_soon'))
  assert.match(html, />Mark lost<\/button>/)
  assert.doesNotMatch(html, /disabled=""/, 'wired actions are enabled online')
  const armed = rendered(row('due_soon'), { markLostArmed: true })
  assert.match(armed, new RegExp(`class="pw-action pw-action--confirm"[^>]*>${MARK_LOST_CONFIRM_LABEL}</button>`))
  assert.doesNotMatch(readFileSync(new URL('../src/components/ReminderRow.tsx', import.meta.url), 'utf8'), /onTouch|swipe/i)
})

test('Reopen appears only on a row marked lost — never on "No response", never on an open row', () => {
  assert.match(rendered(row('lost')), />Reopen<\/button>/)
  assert.doesNotMatch(rendered(row('lost', { lostKind: 'no_response' })), /Reopen/)
  for (const s of ['overdue', 'due_soon', 'contacted', 'booked'] as const) assert.doesNotMatch(rendered(row(s)), /Reopen/, s)
  assert.doesNotMatch(rendered(row('lost')), /Mark lost/, 'a lost row cannot be marked lost again')
})

test('a busy row disables its actions; offline disables them with the reason; a failed action shows its message', () => {
  assert.match(rendered(row('due_soon'), { busy: true }), /disabled=""/)
  const off = rendered(row('due_soon'), { offline: true })
  assert.match(textOf(off), /You're offline\./)
  for (const b of off.match(/<button type="button" class="pw-action[^"]*"(?![^>]*aria-expanded)[^>]*>/g) ?? []) assert.match(b, /disabled=""/)
  const failed = rendered(row('due_soon'), { message: "We couldn't mark this as lost. Please try again." })
  assert.match(failed, /<p class="pw-row__error" role="alert">We couldn(&#x27;|')t mark this as lost\. Please try again\.<\/p>/)
})

test('announcements for screen readers name the customer and the change', () => {
  assert.equal(announce.sent('Adeola Fagbenle'), "Adeola Fagbenle's reminder marked as sent")
  assert.equal(announce.booked('Adeola Fagbenle', '2026-12-17T09:00:00Z'), 'Adeola Fagbenle booked for Thu 17 Dec, 10:00')
  assert.equal(announce.lost('Adeola Fagbenle'), 'Adeola Fagbenle marked as lost')
  assert.equal(announce.reopened('Adeola Fagbenle'), 'Adeola Fagbenle reopened')
})

test('the container wires it as designed: fresh consent read on open, save-then-same-tab, focus returned, polite announcements', () => {
  const src = readFileSync(new URL('../src/components/PitWallScreen.tsx', import.meta.url), 'utf8')
  assert.match(src, /readWhatsAppConsent\(getBackend\(\), workshop\.id, row\.customerId\)/)
  assert.match(src, /navigate: \(url\) => window\.location\.assign\(url\)/, 'same-tab hand-off, no window.open')
  assert.doesNotMatch(src, /window\.open\(/)
  assert.match(src, /el\?\.focus\(\)/)
  assert.match(src, /setAnnouncement\(announce\.(sent|booked|lost|reopened)/)
  const wall = readFileSync(new URL('../src/components/PitWall.tsx', import.meta.url), 'utf8')
  assert.match(wall, /className="pw-live" aria-live="polite" role="status">\{props\.announcement/)
})

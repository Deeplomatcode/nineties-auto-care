// service-passport task 12.1: the public passport page, server-rendered with fixtures.
// Layout, motion and on-screen look are NOT checked here (no browser); only structure and text.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import PassportPage, { PassportPageView, type PassportState } from '../src/components/PassportPage.tsx'
import type { PassportData } from '../src/lib/passportModel.ts'
import { NOT_RECORDED, MILEAGE_NOT_RECORDED, NO_NEXT_SERVICE_TEXT, NO_COMPLETED_SERVICE_TEXT } from '../src/lib/passportModel.ts'
const decode = (h: string) => h.replace(/&#x27;/g, "'").replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
const textOf = (h: string) => decode(h.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim()
const NOW = new Date('2026-12-10T10:00:00+01:00') // Lagos day 2026-12-10
const WA = '+234 800 000 0999'
const FOOTER = "This passport shows the workshop's own records only. No owner contact details or prices are published."
// Carries owner, phone, full plate, VIN, price and technician in fields the loader result does not type.
const SECRETS = ['Ada Fictional Owner', '+234 800 000 0123', 'LND-123-XY', 'VIN1FICTIONAL000999', '45,000 naira', 'Tunde Technician']
function fixture(over: Partial<PassportData> = {}, rec: Record<string, unknown> = {}): PassportData {
  const leaky = { owner_name: SECRETS[0], customer_phone: SECRETS[1], plate: SECRETS[2], vin: SECRETS[3], price: SECRETS[4], technician: SECRETS[5], notes: 'private note', correction_reason: 'typed the wrong mileage' }
  const base = {
    workshop_name: 'Fictional Test Workshop', workshop_whatsapp: WA, make: 'Make One', model: 'Model Two', year: 2015,
    fuel_type: 'Petrol', body_type: 'suv', masked_plate: '*****-XY', last_updated: '2026-12-08',
    ...leaky,
    records: [
      { record_reference: 'OLD00001', service_date: '2026-03-01', service_type: 'oil_change', service_mileage: null, next_due_date: '2026-09-01', next_due_mileage: 30000, service_interval_days: 180, corrected_on: null, ...leaky },
      { record_reference: 'A1B2C3D4', service_date: '2026-09-01', service_type: 'Brake pad change', service_mileage: 58000, next_due_date: '2027-03-01', next_due_mileage: 61000, service_interval_days: 181, corrected_on: '2026-10-05', ...leaky, ...rec },
    ],
    ...over,
  }
  return base as unknown as PassportData
}
const view = (state: PassportState) => renderToStaticMarkup(createElement(PassportPageView, { state, now: NOW }))
const ok = (d: PassportData) => view({ kind: 'ok', data: d })
const count = (h: string, re: RegExp) => (h.match(re) ?? []).length
test('loading state shows "Loading passport…" through the real component and its header, footer and one h1', () => {
  const html = renderToStaticMarkup(createElement(PassportPage, { token: 'tok', loader: () => new Promise(() => {}), now: NOW }))
  assert.match(textOf(html), /Loading passport…/)
  assert.equal(count(html, /<h1\b/g), 1)
  assert.match(html, /<header\b/)
  assert.match(textOf(html), new RegExp(FOOTER.replace(/\./g, '\\.')))
  assert.match(html, /Daylight/)
})
test('network error shows the exact sentence and a "Try again" button', () => {
  const html = view({ kind: 'network' })
  assert.match(textOf(html), /We couldn't load this passport\. Check your network and try again\./)
  assert.match(html, /<button type="button" class="passport-btn passport-btn--solid">Try again<\/button>/)
  assert.doesNotMatch(textOf(html), /Next service due|Verified by|Record /)
})
test('invalid link: exact heading, one sentence, footer line only, no detail, no sign-in, no date', () => {
  const html = view({ kind: 'invalid' })
  const text = textOf(html)
  assert.match(html, /<h1 class="passport-h1">This passport link is no longer valid<\/h1>/)
  assert.match(text, /ask the workshop for the current QR code\./)
  assert.match(text, new RegExp(FOOTER.replace(/\./g, '\\.')))
  assert.doesNotMatch(text, /Last updated|Next service due|Vehicle details|Verified|Contact workshop|Report an error|[Ss]ign in/)
  assert.equal(count(html, /<h1\b/g), 1)
  assert.match(html, /<header\b/)
})
test('valid page: exact footer, Last updated date, page buttons and one h1', () => {
  const html = ok(fixture())
  const text = textOf(html)
  assert.ok(text.includes(FOOTER))
  assert.ok(text.includes('Last updated 8 Dec 2026'))
  assert.ok(text.includes('Contact workshop'))
  assert.equal(count(html, /<h1\b/g), 1)
  assert.equal(count(html, /<main\b/g), 1)
  assert.equal(count(html, /<footer\b/g), 1)
  assert.match(html, /<header\b/)
  assert.match(text, /Fictional Test Workshop/)
})
test('hero with both: "Next service due", "By date" and "By mileage" values from the latest record only', () => {
  const text = textOf(ok(fixture()))
  assert.match(text, /Next service due/)
  assert.match(text, /By date Mon 1 Mar 2027/)
  assert.match(text, /By mileage 61,000 km/)
  assert.doesNotMatch(text, /30,000 km|Tue 1 Sep 2026/)
})
test('hero with a date only shows no labels and no mileage; with mileage only shows no bar', () => {
  const dateOnly = textOf(ok(fixture({}, { next_due_mileage: null })))
  assert.match(dateOnly, /Mon 1 Mar 2027/)
  assert.doesNotMatch(dateOnly, /By date|By mileage| km Overdue/)
  const mileOnly = ok(fixture({}, { next_due_date: null }))
  assert.match(textOf(mileOnly), /61,000 km/)
  assert.doesNotMatch(mileOnly, /role="progressbar"/)
  assert.doesNotMatch(textOf(mileOnly), /By date|By mileage/)
})
test('hero with neither date nor mileage, and with no records, show the fixed sentences', () => {
  assert.ok(textOf(ok(fixture({}, { next_due_date: null, next_due_mileage: null }))).includes(NO_NEXT_SERVICE_TEXT))
  const none = ok(fixture({ records: [] }))
  assert.equal(count(textOf(none), new RegExp(NO_COMPLETED_SERVICE_TEXT.replace(/\./g, '\\.'), 'g')), 2)
  assert.doesNotMatch(none, /role="progressbar"/)
  assert.doesNotMatch(none, /<ul\b/)
})
test('interval bar: on schedule shows "N% of interval" with a progressbar name, check icon and "On schedule"', () => {
  const html = ok(fixture())
  // 2026-09-01 to 2026-12-10 is 100 days of 181: 55%
  assert.match(html, /role="progressbar"[^>]*aria-valuenow="55"/)
  assert.match(html, /aria-label="Service interval used: 55% of interval"/)
  assert.match(textOf(html), /55% of interval/)
  assert.match(html, /class="passport-state passport-state--on_schedule"/)
  assert.match(textOf(html), /On schedule/)
  assert.match(html, /passport-state--on_schedule"><svg[^>]*aria-hidden="true"/)
})
test('interval bar: overdue shows "Overdue by N days", a full bar, flag icon and the word "Overdue"', () => {
  const html = ok(fixture({}, { service_date: '2026-06-01', service_interval_days: 100, next_due_date: '2026-09-09' }))
  // 192 days elapsed, interval 100: overdue by 92
  assert.match(textOf(html), /Overdue by 92 days/)
  assert.match(html, /aria-valuenow="100"/)
  assert.match(html, /passport-state--overdue"><svg[^>]*aria-hidden="true"/)
  assert.match(html, /<span>Overdue<\/span>/)
})
test('interval bar: due soon shows the clock icon and "Due soon"', () => {
  const html = ok(fixture({}, { service_date: '2026-09-01', service_interval_days: 110, next_due_date: '2026-12-20' }))
  assert.match(html, /passport-state--due_soon/)
  assert.match(html, /<span>Due soon<\/span>/)
  assert.match(html, /passport-state--due_soon"><svg[\s\S]*?<polyline points="12 6 12 12 16 14"><\/polyline>/)
})
test('vehicle details carry the five labels and "Not recorded" when missing; the drawing is hidden from assistive tech', () => {
  const html = ok(fixture())
  for (const l of ['Make', 'Model', 'Year', 'Fuel', 'Plate']) assert.match(html, new RegExp(`<dt class="passport-spec__label">${l}</dt>`))
  assert.match(textOf(html), /Plate \*\*\*\*\*-XY/)
  assert.ok(count(html, /<svg[^>]*viewBox="0 0 320 130"[^>]*aria-hidden/g) + count(html, /<svg[^>]*aria-hidden="true"[^>]*viewBox="0 0 320 130"/g) >= 1)
  const missing = textOf(ok(fixture({ make: null, model: null, year: null, fuel_type: null, masked_plate: null })))
  assert.equal(count(missing, new RegExp(NOT_RECORDED, 'g')), 5)
})
test('history: ul list, newest first, title, date, mileage, reference, stamp text and per-entry report links', () => {
  const html = ok(fixture())
  assert.equal(count(html, /<ul\b/g), 1)
  assert.equal(count(html, /<li\b/g), 2)
  const first = html.indexOf('Brake pad change')
  const second = html.indexOf('Oil change')
  assert.ok(first > -1 && second > first, 'newest entry comes first, and oil_change is shown as "Oil change"')
  const text = textOf(html)
  assert.match(text, /1 Sep 2026 \u00b7 58,000 km/)
  assert.equal(count(html, /class="passport-entry__sep" aria-hidden="true"/g), 2)
  assert.ok(text.includes(MILEAGE_NOT_RECORDED))
  assert.match(text, /Record A1B2C3D4/)
  assert.match(text, /Record OLD00001/)
  assert.equal(count(text, /Recorded by Fictional Test Workshop/g), 2)
  assert.equal(count(html, /--stamp-index:0/g), 1)
  assert.equal(count(html, /--stamp-index:1/g), 1)
  assert.equal(count(html, /class="passport-btn passport-btn--entry"/g), 2)
  assert.match(html, /Record%20A1B2C3D4/)
})
test('the recorded-by stamp is real text with an inline svg and no img element anywhere on the page', () => {
  const html = ok(fixture())
  assert.doesNotMatch(html, /<img\b/i)
  assert.match(html, /<span class="passport-stamp"[^>]*><svg[^>]*aria-hidden="true"[\s\S]*?<\/svg><span class="passport-stamp__text">Recorded by Fictional Test Workshop<\/span>/)
})
test('history heading is "Service history" with the lock note directly under it, and the page never says "Verified"', () => {
  const html = ok(fixture())
  assert.match(html, /<h2 id="passport-history-title" class="passport-h2">Service history<\/h2><p class="passport-history__note">Completed records are locked\. Any correction is added as a new, dated entry\.<\/p>/)
  assert.doesNotMatch(textOf(html), /[Vv]erified/)
})
test('fuel type from the data shows with a capital first letter', () => {
  assert.match(textOf(ok(fixture({ fuel_type: 'diesel' }))), /Fuel Diesel/)
})
test('"Corrected on" shows the date for a corrected record and never the reason', () => {
  const html = ok(fixture())
  assert.equal(count(textOf(html), /Corrected on 5 Oct 2026/g), 1)
  assert.doesNotMatch(html, /typed the wrong mileage|correction_reason/)
})
test('both page buttons and every report link point at the workshop number only, with no other detail', () => {
  const html = ok(fixture())
  const hrefs = [...html.matchAll(/href="([^"]+)"/g)].map((m) => decode(m[1]))
  assert.equal(hrefs.length, 4)
  for (const h of hrefs) {
    assert.match(h, /^https:\/\/wa\.me\/2348000000999\?text=/)
    const msg = decodeURIComponent(h.split('?text=')[1])
    assert.doesNotMatch(msg, /LND-123|VIN1|Ada|45,000|Tunde|\+234 800 000 0123/)
  }
  const page = hrefs.filter((h) => !h.includes('Record'))
  assert.equal(page.length, 2)
  assert.match(html, /<span>Contact workshop<\/span>/)
  assert.equal(count(html, /<span>Report an error<\/span>/g), 3)
})
test('the chat icon is the neutral speech bubble: no logo, no phone shape, no green', () => {
  const html = ok(fixture())
  assert.match(html, /M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z/)
  assert.doesNotMatch(html, /whatsapp logo|#25D366|M22 16\.92/i)
})
test('no number: both buttons and all entry links are hidden and the message shows', () => {
  for (const wa of [null, '', 'no digits']) {
    const html = ok(fixture({ workshop_whatsapp: wa }))
    assert.doesNotMatch(html, /wa\.me|<span>Contact workshop|<span>Report an error/)
    assert.ok(textOf(html).includes('This workshop has not added a WhatsApp number yet.'))
  }
  assert.doesNotMatch(ok(fixture()), /This workshop has not added/)
})
test('nothing the loader result does not type ever appears (owner, phone, full plate, VIN, price, technician, notes)', () => {
  const html = ok(fixture())
  const all = decode(html)
  for (const s of [...SECRETS, 'private note', 'typed the wrong mileage', '2348000000123']) assert.ok(!all.includes(s), `leaked: ${s}`)
})
test('the page renders only returned text plus its own labels', () => {
  const text = textOf(ok(fixture()))
  const allowed = [
    'Fictional Test Workshop', 'Service passport', 'Daylight', 'Next service due', 'By date', 'By mileage', 'Mon 1 Mar 2027', '61,000 km',
    'On schedule', '55% of interval', 'Vehicle details', 'Make', 'Model', 'Year', 'Fuel', 'Plate', 'Make One', 'Model Two', '2015', 'Petrol', '*****-XY',
    'Service history', 'Completed records are locked. Any correction is added as a new, dated entry.', 'Brake pad change', 'Oil change', '1 Sep 2026', '1 Mar 2026', '58,000 km', '\u00b7', MILEAGE_NOT_RECORDED, 'Record', 'A1B2C3D4', 'OLD00001',
    'Corrected on 5 Oct 2026', 'Recorded by Fictional Test Workshop', 'Report an error', 'Contact workshop', FOOTER, 'Last updated 8 Dec 2026',
  ]
  let rest = text
  for (const a of [...allowed].sort((x, y) => y.length - x.length)) rest = rest.split(a).join(' ')
  assert.equal(rest.replace(/\s+/g, ' ').trim(), '')
})

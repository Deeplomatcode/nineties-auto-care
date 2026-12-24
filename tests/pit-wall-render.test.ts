// Spec 4a task 9.1: rendering tests for the Pit Wall (react-dom/server, as Spec 2's UI tests do).
// The presentational PitWall component is rendered from plain props for every state, so no backend
// is needed. Also: the mechanic redirect rule, the stylesheet's tokens and 48px targets, and the
// source rule that no component formats a date with Intl.
import { readdirSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import PitWall, { GETTING_STARTED_LINE, LOADING_TEXT, NOTHING_DUE_TEXT, type PitWallProps, type PitWallState } from '../src/components/PitWall.tsx'
import ReminderRow, { OFFLINE_REASON, primaryActionFor } from '../src/components/ReminderRow.tsx'
import { OFFLINE_NO_LIST, OFFLINE_WITH_LIST } from '../src/components/OfflineBanner.tsx'
import { DEMO_FIGURES_NOTE } from '../src/components/WorkshopHealthStrip.tsx'
import { LOAD_FAILED } from '../src/pitWall.ts'
import { roleRedirect } from '../src/route.ts'
import type { QueueRow, QueueStatus } from '../src/lib/pitWall.ts'

const decode = (h: string) => h.replace(/&#x27;/g, "'").replace(/&amp;/g, '&').replace(/&quot;/g, '"')
const textOf = (h: string) => decode(h.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ')

function row(status: QueueStatus, i: number, extra: Partial<QueueRow> = {}): QueueRow {
  return {
    vehicleId: `v${i}`, customerId: `c${i}`, serviceRecordId: `s${i}`, leadReminderId: `r${i}`, cycleReminderIds: [`r${i}`],
    status, lostKind: status === 'lost' ? 'marked' : null, rank: 0, customerName: `Adeola Customer${i}`, vehicleLabel: 'Saloon',
    plate: `DEM10${i}AA`, mileageKm: 61200, effectiveDays: status === 'overdue' ? -12 : 5, trigger: 'date',
    reason: status === 'overdue' ? 'Overdue by 12 days' : 'Due in 5 days', delta: status === 'overdue' ? '\u221212 days' : '+5 days',
    bookedFor: null, whatsappE164: '+2348000000101', whatsappConsentGiven: true, dueDate: '2026-12-20', dueMileage: null,
    serviceType: 'Oil and filter change', ...extra,
  }
}
const ALL_ROWS: QueueRow[] = [
  row('overdue', 1), row('due_soon', 2), row('contacted', 3), row('booked', 4, { reason: 'Booked Fri 18 Dec, 10:00' }),
  row('lost', 5, { reason: 'Marked lost' }), row('lost', 6, { lostKind: 'no_response', reason: 'No response' }),
]
const ready = (rows = ALL_ROWS, vehicleCount = 6): PitWallState => ({
  kind: 'ready', rows, vehicleCount,
  returnRate: { kind: 'rate', percent: 82, returned: 9, resolved: 11 },
  accuracy: { kind: 'within', percent: 6, km: 40, count: 10 },
  agreement: { kind: 'rate', percent: 67, agreed: 2, compared: 3 },
})
function render(over: Partial<PitWallProps> = {}): string {
  const props: PitWallProps = {
    state: ready(), filter: 'all', expandedVehicleIds: new Set(), lostOpen: true, offline: false, demo: false, ...over,
  }
  return renderToStaticMarkup(createElement(PitWall, props))
}

const NEVER_USE = ['DRS', 'ERS', 'undercut', 'overcut', 'scrub', 'marbles', 'parc ferm', 'F1', 'Formula 1', 'Ferrari', 'Mercedes', 'Red Bull', 'McLaren', 'Williams', 'Alpine', 'Haas', 'Aston Martin']
const BRANDS = ['Toyota', 'Honda', 'Lexus', 'Kia', 'Hyundai', 'Nissan', 'Ford', 'BMW', 'Peugeot', 'Volkswagen', 'Corolla', 'Camry']

test('every row has a status icon, a text label and a rank, in order, never colour alone', () => {
  const html = render()
  const items = [...html.matchAll(/<li class="pw-row pw-row--(\w+)">([\s\S]*?)<\/li>/g)]
  assert.equal(items.length, ALL_ROWS.length)
  items.forEach((m, i) => {
    assert.match(m[2], /<span class="pw-chip"><svg[^>]*>[\s\S]*?<\/svg><span>(Overdue|Due soon|Contacted|Booked|Lost)<\/span><\/span>/)
    assert.match(m[2], new RegExp(`<span class="pw-eyebrow">P${i + 1}</span><span class="pw-label">Priority ${i + 1}</span>`))
  })
  assert.deepEqual(items.map((m) => m[1]), ['overdue', 'due_soon', 'contacted', 'booked', 'lost', 'lost'])
})

test('no <img>, every icon is an inline stroke-only SVG in currentColor, and no green or other fill', () => {
  const html = render({ offline: true, expandedVehicleIds: new Set(ALL_ROWS.map((r) => r.vehicleId)) })
  assert.doesNotMatch(html, /<img\b/i)
  const svgs = [...html.matchAll(/<svg\b[^>]*>/g)].map((m) => m[0])
  assert.ok(svgs.length > 0)
  for (const s of svgs) {
    assert.match(s, /fill="none"/)
    assert.match(s, /stroke="currentColor"/)
    assert.match(s, /aria-hidden="true"/)
  }
  assert.doesNotMatch(html, /fill="(?!none)[^"]*"/)
  assert.doesNotMatch(html, /#25D366|#128C7E|#075E54|whatsapp-logo|wa-logo/i)
})

test('the chat icon is the rectangular message bubble, beside the plain text "Send on WhatsApp"', () => {
  const html = renderToStaticMarkup(createElement(ReminderRow, { row: row('due_soon', 1, { rank: 1 }), expanded: false, offline: false }))
  assert.match(html, /<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"><\/path><\/svg><span class="pw-action__text"><span>Send on WhatsApp<\/span>/)
})

test('no design-system "Never use" term, team name or car brand anywhere', () => {
  const text = textOf(render({ demo: true, expandedVehicleIds: new Set(ALL_ROWS.map((r) => r.vehicleId)) }))
  for (const w of [...NEVER_USE, ...BRANDS]) assert.equal(new RegExp(`\\b${w}`, 'i').test(text), false, `"${w}" must not appear`)
})

test('every racing term is an eyebrow with its plain label beside it', () => {
  const html = render({ expandedVehicleIds: new Set(['v1']) })
  for (const [eyebrow, plain] of [
    ['Pit Wall', "Today's reminders"], ['Race control', 'Manager alerts'], ['Finish rate', 'Return rate'],
    ['Strategy accuracy', 'Mileage estimate accuracy'], ['Box, box', 'Bring customer in now'], ['Retired', 'No response / lost (2)'],
  ]) {
    assert.match(decode(html), new RegExp(`<span class="pw-eyebrow">${eyebrow}</span><span( [^>]*)?>${plain.replace(/[()/]/g, '\\$&')}</span>`), eyebrow)
  }
})

test('primary actions by status (Requirement 4.5), and the expanded row offers the right extras', () => {
  assert.deepEqual(primaryActionFor('overdue'), { label: 'Bring customer in now', eyebrow: 'Box, box', chat: true })
  assert.equal(primaryActionFor('due_soon')?.label, 'Send on WhatsApp')
  assert.equal(primaryActionFor('contacted')?.label, 'Book')
  assert.equal(primaryActionFor('booked')?.label, 'Change booking')
  assert.equal(primaryActionFor('lost'), null)
  const more = (r: QueueRow) => {
    const h = renderToStaticMarkup(createElement(ReminderRow, { row: { ...r, rank: 1 }, expanded: true, offline: false }))
    return textOf(h.slice(h.indexOf('pw-row__more')))
  }
  assert.match(more(row('due_soon', 1)), /Book Mark lost Open customer/)
  assert.match(more(row('booked', 1)), /Change booking Mark lost Open customer/)
  assert.match(more(row('lost', 1)), /Book Reopen Open customer/)
  assert.doesNotMatch(more(row('lost', 1, { lostKind: 'no_response' })), /Reopen|Mark lost/)
  assert.match(renderToStaticMarkup(createElement(ReminderRow, { row: { ...row('due_soon', 7), rank: 1 }, expanded: true, offline: false })),
    /href="#\/customers\/c7"/)
})

test('Lost rows sit in a collapsed "No response / lost" group under All, and show alone under the Lost filter', () => {
  const closed = render({ lostOpen: false })
  assert.match(closed, /aria-expanded="false" aria-controls="pw-lost-list"/)
  assert.match(closed, /<ul id="pw-lost-list" class="pw-list" aria-label="No response or lost" hidden="">/)
  const lostOnly = render({ filter: 'lost' })
  assert.deepEqual([...lostOnly.matchAll(/pw-row--(\w+)/g)].map((m) => m[1]), ['lost', 'lost'])
  assert.doesNotMatch(lostOnly, /pw-lost-list/)
  assert.match(textOf(lostOnly), /P1 Priority 1[\s\S]*P2 Priority 2/)
})

test('Race Control: the needs-action count and every filter with its count', () => {
  const text = textOf(render())
  assert.match(text, /2 cars need action today/)
  for (const [label, n] of [['All', 6], ['Overdue', 1], ['Due soon', 1], ['Contacted', 1], ['Booked', 1], ['Lost', 2]]) {
    assert.match(text, new RegExp(` ${label} ${n} `), label)
  }
  assert.match(textOf(render({ state: ready([row('due_soon', 1)], 3) })), /1 car needs action today/)
  assert.match(render({ filter: 'booked' }), /aria-pressed="true"[^>]*><span>Booked<\/span>/)
})

test('Workshop Health: "came back for a service", the definitions, the demo note, and no trend arrows or causal wording', () => {
  const html = render({ demo: true })
  const text = textOf(html)
  assert.match(text, /82% — 9 of 11 came back for a service/)
  assert.match(text, /off by 6% of distance driven, typically 40 km/)
  assert.match(text, /Of the cars whose reminders have finished, how many came back for a service\./)
  assert.match(text, /How far our mileage estimates were from real readings in the last 30 days, compared with the distance driven since the previous reading\./)
  assert.equal((text.match(new RegExp(DEMO_FIGURES_NOTE, 'g')) ?? []).length, 3)
  assert.doesNotMatch(text, /[↑↓▲▼⬆⬇]|trend|thanks to|won back|because of/i)
  assert.doesNotMatch(textOf(render({ demo: false })), new RegExp(DEMO_FIGURES_NOTE))
  const notEnough = textOf(render({ state: { ...ready(), returnRate: { kind: 'not_enough' }, accuracy: { kind: 'not_enough' } } as PitWallState }))
  assert.match(notEnough, /Not enough history yet/)
  assert.match(notEnough, /Not enough readings yet/)
})

test('states: loading, error with Try again, Getting started, and nothing due', () => {
  assert.match(decode(render({ state: { kind: 'loading' } })), new RegExp(`<p role="status" aria-live="polite" class="pw-state">${LOADING_TEXT}</p>`))
  const err = textOf(render({ state: { kind: 'error', message: LOAD_FAILED } }))
  assert.match(err, /We couldn't load today's reminders\. Check your connection and try again\. Try again/)
  const start = render({ state: ready([], 0) })
  assert.match(decode(start), /<span class="pw-eyebrow">Formation lap<\/span><span>Getting started<\/span>/)
  assert.match(textOf(start), new RegExp(GETTING_STARTED_LINE.replace(/[.']/g, '.')))
  assert.match(start, /href="#\/customers">Add a customer<\/a>/)
  assert.match(start, /href="#\/import">Import a spreadsheet<\/a>/)
  assert.match(textOf(render({ state: ready([], 4) })), /No cars need action today\. New reminders are added every night\./)
  assert.equal(NOTHING_DUE_TEXT, 'No cars need action today. New reminders are added every night.')
})

test('9.1: the loading, getting-started and offline-without-list messages read exactly as the requirements word them', () => {
  assert.equal(LOADING_TEXT, "Loading today's reminders\u2026")
  assert.equal(GETTING_STARTED_LINE, "Reminders appear here the morning after a car's service is recorded.")
  assert.equal(OFFLINE_NO_LIST, "Offline \u2014 we'll load your list when you're back online")
})
test('offline: the amber banner text for each case, and every action disabled with "You\'re offline."', () => {
  const withList = render({ offline: true })
  assert.match(decode(withList), new RegExp(OFFLINE_WITH_LIST))
  assert.match(decode(render({ offline: true, state: { kind: 'loading' } })), new RegExp(OFFLINE_NO_LIST.replace(/'/g, "'")))
  assert.doesNotMatch(render({ offline: true, state: { kind: 'loading' } }), new RegExp(LOADING_TEXT))
  assert.match(decode(withList), new RegExp(OFFLINE_REASON.replace(/'/g, "'")))
  const actionButtons = [...withList.matchAll(/<button type="button" class="pw-action pw-action--primary"[^>]*>/g)].map((m) => m[0])
  assert.ok(actionButtons.length > 0)
  for (const b of actionButtons) assert.match(b, /disabled=""/)
  assert.equal(OFFLINE_WITH_LIST, 'Offline \u2014 showing last saved data')
})

test('a mechanic opening #/app is sent to #/mechanic; nobody else is redirected', () => {
  assert.equal(roleRedirect('app', 'mechanic'), '#/mechanic')
  for (const role of ['owner', 'manager', 'service_adviser', null]) assert.equal(roleRedirect('app', role), null)
  assert.equal(roleRedirect('customers', 'mechanic'), null)
})

test('the stylesheet uses only design-system tokens for colour, and every control class is at least 48px', () => {
  const css = readFileSync(new URL('../src/styles/pitwall.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/, 'no raw colours: tokens only')
  for (const cls of ['.pw-action', '.pw-filter', '.pw-measure__button']) {
    const block = css.slice(css.indexOf(`${cls} {`), css.indexOf('}', css.indexOf(`${cls} {`)))
    assert.match(block, /min-height: 48px/, cls)
  }
  assert.match(css, /\.pw-row \{[^}]*min-height: 88px/)
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/)
  assert.match(readFileSync(new URL('../src/main.tsx', import.meta.url), 'utf8'), /import '\.\/styles\/pitwall\.css'/)
})

test('no component formats a date with Intl.DateTimeFormat or toLocaleDateString (Requirement 20.4)', () => {
  const dir = new URL('../src/components/', import.meta.url)
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.tsx'))) {
    const src = readFileSync(new URL(f, dir), 'utf8')
    assert.doesNotMatch(src, /Intl\.DateTimeFormat|toLocaleDateString|toLocaleTimeString/, f)
  }
  assert.match(readFileSync(new URL('../src/components/Header.tsx', import.meta.url), 'utf8'), /formatLagosHeaderDate\(new Date\(\)\)/)
})

// ---- Fixes from the Checkpoint D browser check ----
const STYLE_DIR = new URL('../src/styles/', import.meta.url)
const allCss = () => readdirSync(STYLE_DIR).filter((f) => f.endsWith('.css'))
  .map((f) => ({ file: f, css: readFileSync(new URL(f, STYLE_DIR), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '') }))

test('a hidden panel stays hidden: [hidden] beats any display a panel class sets', () => {
  // Every element the Pit Wall renders with the hidden attribute, all panels closed.
  const html = render({ lostOpen: false, expandedVehicleIds: new Set() })
  const hiddenClasses = new Set(
    [...html.matchAll(/<[a-z]+\b[^>]*\bclass="([^"]+)"[^>]*\bhidden=""/g)].flatMap((m) => m[1].split(/\s+/)),
  )
  for (const c of ['pw-row__more', 'pw-list', 'pw-measure__definition']) assert.ok(hiddenClasses.has(c), `${c} is rendered hidden`)
  const sheets = allCss()
  const global = sheets.find((s) => s.file === 'global.css')!.css
  const hiddenRule = /(^|\n)\s*\[hidden\]\s*\{\s*display:\s*none\s*!important;?\s*\}/.test(global)
  for (const cls of hiddenClasses) {
    for (const { file, css } of sheets) {
      for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        const selectors = m[1].split(',').map((x) => x.trim())
        if (!selectors.some((sel) => new RegExp(`\\.${cls}(?![\\w-])`).test(sel))) continue
        if (!/(^|;)\s*display\s*:/.test(m[2])) continue
        assert.ok(hiddenRule, `${file}: .${cls} sets display, so global.css needs "[hidden] { display: none !important; }"`)
        assert.ok(!selectors.some((sel) => /\[hidden\]/.test(sel)) || /display:\s*none/.test(m[2]),
          `${file}: a [hidden] rule for .${cls} must not show it`)
      }
    }
  }
  assert.ok(hiddenRule, 'global.css carries the [hidden] rule')
  assert.match(readFileSync(new URL('../src/main.tsx', import.meta.url), 'utf8'), /import '\.\/styles\/global\.css'/)
})

test('the header wraps the workshop name and date instead of truncating them', () => {
  const global = allCss().find((s) => s.file === 'global.css')!.css
  for (const cls of ['app-header__name', 'app-header__date']) {
    for (const m of global.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (!new RegExp(`\\.${cls}(?![\\w-])`).test(m[1])) continue
      assert.doesNotMatch(m[2], /white-space:\s*nowrap|text-overflow:\s*ellipsis/, `.${cls} must wrap, not truncate`)
    }
  }
  assert.match(global, /\.app-header__name, \.app-header__date \{[^}]*overflow-wrap: anywhere/)
})

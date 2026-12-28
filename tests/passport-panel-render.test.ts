// service-passport task 14.1: render tests for the staff Passport_Panel and the Body_Type select
// (react-dom/server, no DOM, no network). Every name, plate and number is invented.
// Requirements: 9.7, 10.1 to 10.10, 11.1 to 11.3, 11.6, 11.12, 11.13
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  PassportPanelView, passportErrorMessage, runCreate, runReissue, runCopy, isPassportStaff, canReissuePassport,
  LOCK_WARNING, CREATE_LABEL, COPY_LABEL, OPEN_LABEL, PRINT_LABEL, REISSUE_LABEL, REISSUE_CONFIRM_LABEL, REISSUE_CANCEL_LABEL,
  REISSUE_WARNING, SWITCHED_OFF_TEXT, STICKER_LINE, QR_LABEL, PANEL_OFFLINE_REASON, REISSUED_ANNOUNCEMENT, COPIED_ANNOUNCEMENT,
  ERR_REISSUE_NOT_ALLOWED, ERR_SAMPLE_PROTECTED, ERR_CREATE_FAILED, ERR_REISSUE_FAILED, ERR_COPY_FAILED,
  type PassportPanelViewProps, type PassportActions,
} from '../src/components/PassportPanel.tsx'
import { BodyTypeSelect, BODY_TYPE_OPTIONS, toBodyType } from '../src/components/BodyTypeSelect.tsx'
import { passportAddress } from '../src/lib/passportLinks.ts'
import { qrMatrix, qrPath } from '../src/lib/qr.ts'

const decode = (h: string) => h.replace(/&#x27;/g, "'").replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
const textOf = (h: string) => decode(h.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim()
const BASE = 'https://demo.example.test/app/'
const TOKEN = 'a1b2c3d4e5f60718293a4b5c6d7e8f90'
const NEW_TOKEN = '0f9e8d7c6b5a49382716f5e4d3c2b1a0'
const ADDRESS = passportAddress(BASE, TOKEN)
const ACTIVE = { token: TOKEN, active: true }

const panel = (over: Partial<PassportPanelViewProps> = {}) =>
  renderToStaticMarkup(createElement(PassportPanelView, {
    vehicleId: 'v1', role: 'owner', passport: ACTIVE, online: true, base: BASE, maskedPlate: '***4BB', ...over,
  }))
const buttonTexts = (h: string) => [...h.matchAll(/<button\b[^>]*>(.*?)<\/button>/g)].map((m) => textOf(m[1]))
const stickerBlock = (h: string) => /<div class="pp-sticker">(.*?)<\/div>/.exec(h)?.[1] ?? ''

describe('who sees the panel', () => {
  it('shows nothing to a mechanic or to a missing role', () => {
    assert.equal(panel({ role: 'mechanic' }), '')
    assert.equal(panel({ role: null }), '')
    assert.equal(panel({ role: undefined }), '')
    assert.equal(panel({ role: 'mechanic', passport: null }), '')
  })
  it('shows the panel to owner, manager and service adviser', () => {
    for (const role of ['owner', 'manager', 'service_adviser'] as const) {
      assert.match(panel({ role }), /<section class="pp"/)
      assert.equal(isPassportStaff(role), true)
    }
    assert.equal(isPassportStaff('mechanic'), false)
  })
  it('allows re-issue for owner and manager only', () => {
    assert.deepEqual((['owner', 'manager', 'service_adviser', 'mechanic'] as const).map(canReissuePassport), [true, true, false, false])
  })
})

describe('before the first creation', () => {
  const html = panel({ passport: null })
  it('shows the lock warning and a Create passport button', () => {
    assert.ok(textOf(html).includes(LOCK_WARNING))
    assert.match(LOCK_WARNING, /locked/)
    assert.match(LOCK_WARNING, /only be changed by a correction/)
    assert.deepEqual(buttonTexts(html), [CREATE_LABEL])
  })
  it('shows no address, QR, copy, open or print', () => {
    assert.ok(!html.includes('<svg'))
    assert.ok(!html.includes('#/passport/'))
    for (const t of [COPY_LABEL, OPEN_LABEL, PRINT_LABEL, REISSUE_LABEL]) assert.ok(!textOf(html).includes(t))
  })
  it('does not show the warning once a passport exists', () => {
    assert.ok(!textOf(panel()).includes(LOCK_WARNING))
  })
  it('offers Create passport to a service adviser too, and Re-issue to nobody yet', () => {
    const h = panel({ role: 'service_adviser', passport: null })
    assert.deepEqual(buttonTexts(h), [CREATE_LABEL])
  })
  it('disables Create passport with the visible reason when offline', () => {
    const h = panel({ passport: null, online: false })
    assert.match(h, /<button[^>]*disabled=""[^>]*>Create passport<\/button>/)
    assert.ok(textOf(h).includes(PANEL_OFFLINE_REASON))
    assert.equal(PANEL_OFFLINE_REASON, "You're offline.")
    assert.match(h, /aria-describedby="pp-offline-v1"/)
    assert.match(h, /id="pp-offline-v1"/)
  })
  it('enables Create passport when online, and shows no offline reason', () => {
    const h = panel({ passport: null })
    assert.ok(!/<button[^>]*disabled/.test(h))
    assert.ok(!textOf(h).includes(PANEL_OFFLINE_REASON))
  })
})

describe('after the passport is created', () => {
  const html = panel()
  it('shows the full address, Copy link, Open passport and Print sticker', () => {
    assert.ok(textOf(html).includes(ADDRESS))
    assert.equal(ADDRESS, `${BASE}#/passport/${TOKEN}`)
    assert.deepEqual(buttonTexts(html).slice(0, 2), [COPY_LABEL, PRINT_LABEL])
    assert.match(html, new RegExp(`<a [^>]*href="#/passport/${TOKEN}"[^>]*>Open passport</a>`))
    assert.match(html, /<a [^>]*target="_blank"[^>]*>Open passport<\/a>/)
    assert.match(html, /<a [^>]*rel="noopener noreferrer"[^>]*>Open passport<\/a>/)
  })
  it('draws one QR as a single svg with role img, one path and the two fixed colour tokens', () => {
    assert.equal((html.match(/<svg\b/g) ?? []).length, 1)
    assert.match(html, new RegExp(`<svg [^>]*role="img"[^>]*aria-label="${QR_LABEL}"`))
    assert.equal((html.match(/<path\b/g) ?? []).length, 1)
    assert.ok(html.includes('fill:var(--color-on-brand)'))
    assert.ok(html.includes('fill:var(--color-on-volt)'))
    const { path, size } = qrPath(qrMatrix(ADDRESS), 4)
    assert.ok(html.includes(`viewBox="0 0 ${size} ${size}"`))
    assert.ok(html.includes(`d="${path}"`))
  })
  it('is available to a service adviser as well', () => {
    const h = panel({ role: 'service_adviser' })
    assert.ok(h.includes('<svg') && textOf(h).includes(COPY_LABEL))
  })
})

describe('the sticker (print block)', () => {
  it('holds only the QR, the line and the masked plate', () => {
    const block = stickerBlock(panel())
    assert.ok(block.startsWith('<svg'))
    assert.equal(textOf(block), `${STICKER_LINE} ***4BB`)
    assert.equal(STICKER_LINE, 'Scan for service history')
    assert.deepEqual([...block.matchAll(/<(\w+)/g)].map((m) => m[1]).filter((t) => !['svg', 'rect', 'path', 'p'].includes(t)), [])
  })
  it('leaves out the plate line when no masked plate is given', () => {
    assert.equal(textOf(stickerBlock(panel({ maskedPlate: null }))), STICKER_LINE)
  })
  it('never lets owner details or the full plate reach the page, even if passed in by mistake', () => {
    const extras = { ownerName: 'Ada Demo-Owner', ownerPhone: '+234 800 000 0123', fullPlate: 'DEM104BB', costs: 'N45,000' }
    const h = renderToStaticMarkup(createElement(PassportPanelView, {
      vehicleId: 'v1', role: 'owner', passport: ACTIVE, online: true, base: BASE, maskedPlate: '***4BB', ...extras,
    } as unknown as PassportPanelViewProps))
    for (const secret of Object.values(extras)) assert.ok(!h.includes(secret), `leaked ${secret}`)
    assert.ok(!h.includes('DEM104BB'))
  })
  it('marks only the panel being printed', () => {
    assert.ok(panel({ printing: true }).includes('data-printing="true"'))
    assert.ok(!panel().includes('data-printing'))
  })
})

describe('switched off', () => {
  const html = panel({ passport: { token: TOKEN, active: false } })
  it('says so and shows no QR, address or sticker', () => {
    assert.ok(textOf(html).includes(SWITCHED_OFF_TEXT))
    assert.equal(SWITCHED_OFF_TEXT, 'Passport is switched off')
    assert.ok(!html.includes('<svg'))
    assert.ok(!html.includes('pp-sticker'))
    assert.ok(!html.includes(TOKEN))
    for (const t of [COPY_LABEL, OPEN_LABEL, PRINT_LABEL]) assert.ok(!textOf(html).includes(t))
  })
  it('still lets an owner re-issue it, but not a service adviser', () => {
    assert.deepEqual(buttonTexts(html), [REISSUE_LABEL])
    assert.deepEqual(buttonTexts(panel({ role: 'service_adviser', passport: { token: TOKEN, active: false } })), [])
  })
})

describe('re-issue passport', () => {
  it('is shown to owner and manager only', () => {
    assert.ok(buttonTexts(panel({ role: 'owner' })).includes(REISSUE_LABEL))
    assert.ok(buttonTexts(panel({ role: 'manager' })).includes(REISSUE_LABEL))
    assert.ok(!buttonTexts(panel({ role: 'service_adviser' })).includes(REISSUE_LABEL))
    assert.ok(!textOf(panel({ role: 'service_adviser', confirming: true })).includes(REISSUE_WARNING))
  })
  it('is not offered before a passport exists', () => {
    assert.ok(!buttonTexts(panel({ passport: null })).includes(REISSUE_LABEL))
  })
  it('first tap state: warns that the old link and sticker stop working, with Cancel and a confirm button', () => {
    const h = panel({ confirming: true })
    assert.match(REISSUE_WARNING, /old link and the old sticker will stop working/)
    assert.ok(textOf(h).includes(REISSUE_WARNING))
    assert.deepEqual(buttonTexts(h), [COPY_LABEL, PRINT_LABEL, REISSUE_CANCEL_LABEL, REISSUE_CONFIRM_LABEL])
    assert.ok(!buttonTexts(h).includes(REISSUE_LABEL))
  })
  it('announces the result in a polite live region (always present, empty until there is a result)', () => {
    assert.match(panel(), /<p class="pp-live" aria-live="polite"><\/p>/)
    const h = panel({ announcement: REISSUED_ANNOUNCEMENT, passport: { token: NEW_TOKEN, active: true } })
    assert.match(h, /<p class="pp-live" aria-live="polite">New passport issued\. The old link no longer works\.<\/p>/)
    assert.ok(textOf(h).includes(passportAddress(BASE, NEW_TOKEN)))
    assert.ok(!h.includes(TOKEN))
  })
  it('is disabled with the reason when offline, in both states', () => {
    const first = panel({ online: false })
    assert.match(first, /<button[^>]*disabled=""[^>]*>Re-issue passport<\/button>/)
    assert.ok(textOf(first).includes(PANEL_OFFLINE_REASON))
    const second = panel({ online: false, confirming: true })
    assert.match(second, /<button[^>]*disabled=""[^>]*>Yes, re-issue passport<\/button>/)
    assert.ok(textOf(second).includes(PANEL_OFFLINE_REASON))
  })
  it('shows no offline reason to a service adviser who has no offline-disabled action', () => {
    assert.ok(!textOf(panel({ role: 'service_adviser', online: false })).includes(PANEL_OFFLINE_REASON))
  })
})

describe('friendly errors', () => {
  it('maps each error token to one sentence', () => {
    assert.equal(passportErrorMessage('reissue', { message: 'not_allowed' }), ERR_REISSUE_NOT_ALLOWED)
    assert.equal(ERR_REISSUE_NOT_ALLOWED, 'Only an owner or manager can re-issue a passport.')
    assert.equal(passportErrorMessage('reissue', { message: 'demo_passport_protected', code: 'P0001' }), ERR_SAMPLE_PROTECTED)
    assert.equal(passportErrorMessage('create', 'demo_passport_protected'), ERR_SAMPLE_PROTECTED)
    assert.equal(ERR_SAMPLE_PROTECTED, "The sample passport can't be changed.")
    assert.equal(passportErrorMessage('create', new Error('boom')), ERR_CREATE_FAILED)
    assert.equal(ERR_CREATE_FAILED, "We couldn't create the passport. Try again.")
    assert.equal(passportErrorMessage('reissue', { message: 'fetch failed' }), ERR_REISSUE_FAILED)
    assert.equal(ERR_REISSUE_FAILED, "We couldn't re-issue the passport. The old link still works.")
    assert.equal(passportErrorMessage('reissue', null), ERR_REISSUE_FAILED)
  })
  it('does not call not_allowed a re-issue problem when creating', () => {
    assert.equal(passportErrorMessage('create', { message: 'not_allowed' }), ERR_CREATE_FAILED)
  })
  it('never puts raw error text on the screen', () => {
    for (const kind of ['create', 'reissue'] as const) {
      const m = passportErrorMessage(kind, { message: 'permission denied for table vehicle_passports', code: '42501', details: 'SELECT secret_stack at line 12' })
      assert.ok(!/permission|42501|stack|SELECT|vehicle_passports/i.test(m), m)
    }
  })
  it('shows an error in an alert and nothing else changes', () => {
    const h = panel({ error: ERR_REISSUE_FAILED })
    assert.match(h, /<p class="pp-error" role="alert">We couldn&#x27;t re-issue the passport\. The old link still works\.<\/p>/)
    assert.ok(textOf(h).includes(ADDRESS))
  })
})

describe('the actions behind the buttons (fake functions, no network)', () => {
  const fakes = (over: Partial<PassportActions> = {}) => {
    const calls: string[] = []
    const actions: PassportActions = {
      create: async (v, w) => {
        calls.push(`create ${v} ${w}`)
        return { token: TOKEN, active: true }
      },
      reissue: async (v) => {
        calls.push(`reissue ${v}`)
        return NEW_TOKEN
      },
      copy: async (t) => {
        calls.push(`copy ${t}`)
      },
      print: () => calls.push('print'),
      ...over,
    }
    return { actions, calls }
  }
  it('create passes the vehicle and workshop and returns the passport', async () => {
    const { actions, calls } = fakes()
    const r = await runCreate(actions, { vehicleId: 'v1', workshopId: 'w1', role: 'service_adviser', online: true })
    assert.deepEqual(r, { ok: true, passport: { token: TOKEN, active: true }, error: null, announcement: null })
    assert.deepEqual(calls, ['create v1 w1'])
  })
  it('create refuses offline and for a mechanic without calling the backend', async () => {
    const { actions, calls } = fakes()
    assert.equal((await runCreate(actions, { vehicleId: 'v1', workshopId: 'w1', role: 'owner', online: false })).error, PANEL_OFFLINE_REASON)
    assert.equal((await runCreate(actions, { vehicleId: 'v1', workshopId: 'w1', role: 'mechanic', online: true })).ok, false)
    assert.deepEqual(calls, [])
  })
  it('create failure gives the friendly sentence and no passport', async () => {
    const { actions } = fakes({ create: async () => { throw { message: 'duplicate key value', code: '23505' } } })
    const r = await runCreate(actions, { vehicleId: 'v1', workshopId: 'w1', role: 'owner', online: true })
    assert.deepEqual(r, { ok: false, error: ERR_CREATE_FAILED, announcement: null })
  })
  it('re-issue returns the new active passport and the announcement', async () => {
    const { actions, calls } = fakes()
    const r = await runReissue(actions, { vehicleId: 'v1', role: 'manager', online: true })
    assert.deepEqual(r, { ok: true, passport: { token: NEW_TOKEN, active: true }, error: null, announcement: REISSUED_ANNOUNCEMENT })
    assert.equal(REISSUED_ANNOUNCEMENT, 'New passport issued. The old link no longer works.')
    assert.deepEqual(calls, ['reissue v1'])
  })
  it('re-issue is refused for a service adviser and offline, without calling the backend', async () => {
    const { actions, calls } = fakes()
    assert.equal((await runReissue(actions, { vehicleId: 'v1', role: 'service_adviser', online: true })).error, ERR_REISSUE_NOT_ALLOWED)
    assert.equal((await runReissue(actions, { vehicleId: 'v1', role: 'owner', online: false })).error, PANEL_OFFLINE_REASON)
    assert.deepEqual(calls, [])
  })
  it('re-issue maps not_allowed and the sample-passport error', async () => {
    const a = fakes({ reissue: async () => { throw { message: 'not_allowed' } } }).actions
    assert.equal((await runReissue(a, { vehicleId: 'v1', role: 'owner', online: true })).error, ERR_REISSUE_NOT_ALLOWED)
    const b = fakes({ reissue: async () => { throw { message: 'demo_passport_protected' } } }).actions
    const r = await runReissue(b, { vehicleId: 'v1', role: 'owner', online: true })
    assert.equal(r.error, ERR_SAMPLE_PROTECTED)
    assert.equal(r.passport, undefined)
    assert.equal(r.announcement, null)
  })
  it('re-issue failure says the old link still works', async () => {
    const a = fakes({ reissue: async () => { throw new Error('network') } }).actions
    assert.equal((await runReissue(a, { vehicleId: 'v1', role: 'owner', online: true })).error, ERR_REISSUE_FAILED)
  })
  it('copy sends the full address and announces it; a failure shows a friendly line', async () => {
    const { actions, calls } = fakes()
    const ok = await runCopy(actions, ADDRESS)
    assert.equal(ok.announcement, COPIED_ANNOUNCEMENT)
    assert.deepEqual(calls, [`copy ${ADDRESS}`])
    const bad = await runCopy({ copy: async () => { throw new Error('denied') } }, ADDRESS)
    assert.deepEqual(bad, { ok: false, error: ERR_COPY_FAILED, announcement: null })
  })
})

describe('Body_Type select', () => {
  const select = (role: Parameters<typeof BodyTypeSelect>[0]['role'], value: Parameters<typeof BodyTypeSelect>[0]['value'] = '') =>
    renderToStaticMarkup(createElement(BodyTypeSelect, { role, value }))
  it('has the label, option labels and values in order', () => {
    const h = select('owner')
    assert.match(h, /<label for="vehicle-body-type">Body type<\/label>/)
    assert.deepEqual(
      [...h.matchAll(/<option value="([^"]*)"[^>]*>([^<]*)<\/option>/g)].map((m) => [m[1], m[2]]),
      [['', 'Not set'], ['saloon', 'Saloon'], ['suv', 'SUV'], ['pickup', 'Pickup'], ['hatchback', 'Hatchback']],
    )
    assert.deepEqual(BODY_TYPE_OPTIONS.map((o) => o.value), ['', 'saloon', 'suv', 'pickup', 'hatchback'])
  })
  it('is shown to owner, manager and service adviser, and not to a mechanic or missing role', () => {
    for (const role of ['owner', 'manager', 'service_adviser'] as const) assert.ok(select(role).includes('<select'))
    assert.equal(select('mechanic'), '')
    assert.equal(select(null), '')
  })
  it('selects the current value and falls back to Not set for an unknown one', () => {
    assert.match(select('owner', 'pickup'), /<option value="pickup" selected="">Pickup<\/option>/)
    assert.equal(toBodyType('suv'), 'suv')
    assert.equal(toBodyType('van'), '')
    assert.equal(toBodyType(null), '')
  })
  it('uses the 48px select class', () => {
    assert.match(select('owner'), /class="auth-select pp-select"/)
  })
})

describe('look and feel rules', () => {
  const css = readFileSync(new URL('../src/styles/passport-panel.css', import.meta.url), 'utf8')
  const tsx = readFileSync(new URL('../src/components/PassportPanel.tsx', import.meta.url), 'utf8')
  const tsxSelect = readFileSync(new URL('../src/components/BodyTypeSelect.tsx', import.meta.url), 'utf8')
  const states: Array<Partial<PassportPanelViewProps>> = [
    { passport: null }, {}, { confirming: true }, { passport: { token: TOKEN, active: false } }, { online: false }, { role: 'service_adviser' },
  ]
  it('gives every button and link the 48px class', () => {
    for (const s of states) {
      const h = panel(s)
      const controls = [...h.matchAll(/<(button|a)\b[^>]*>/g)].map((m) => m[0])
      assert.ok(controls.length > 0)
      for (const c of controls) assert.match(c, /class="pp-btn( pp-btn--primary)?"/, c)
    }
    assert.match(css, /\.pp-btn \{[^}]*min-height: 48px/)
    assert.match(css, /\.pp-btn \{[^}]*min-width: 48px/)
    assert.match(css, /\.pp-select \{[^}]*min-height: 48px/)
  })
  it('uses the QR tokens, no hex colours, no animation and no transition', () => {
    assert.ok(tsx.includes("'var(--color-on-brand)'") && tsx.includes("'var(--color-on-volt)'"))
    for (const src of [css, tsx, tsxSelect]) assert.ok(!/#[0-9a-fA-F]{3,8}\b/.test(src), 'hex colour found')
    assert.ok(!/animation|transition|@keyframes/i.test(css.replace(/\/\*[\s\S]*?\*\//g, '')))
  })
  it('has the focus ring and print rules that keep only the sticker', () => {
    assert.match(css, /outline: 3px solid var\(--color-volt\); outline-offset: 2px/)
    assert.match(css, /@media print \{[\s\S]*body \* \{ visibility: hidden; \}[\s\S]*\.pp-sticker/)
  })
  it('uses no word from the design system "Never use" list in any visible text', () => {
    const never = /\b(DRS|ERS|undercut|overcut|scrub|marbles|parc ferm[eé])\b/i
    for (const s of states) assert.ok(!never.test(textOf(panel({ ...s, error: ERR_REISSUE_FAILED, announcement: REISSUED_ANNOUNCEMENT }))))
  })
})

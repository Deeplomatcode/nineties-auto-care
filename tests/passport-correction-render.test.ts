// service-passport task 15.1: render tests for the correction sheet and the locked labels
// (react-dom/server, no DOM, no network). Every name, date and number is invented.
// Requirements: 12.3, 12.4, 13.1 to 13.4, 13.15, 13.18, 13.19, 13.20
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { VehiclesListView } from '../src/components/Vehicles.tsx'
import { CorrectRecordSheetView, recordText, CORRECT_CONFIRM_LABEL, CORRECT_WITHDRAW_CONFIRM_LABEL, type CorrectRecordSheetViewProps } from '../src/components/CorrectRecordSheet.tsx'
import {
  LOCKED_LABEL, CORRECT_ACTION_LABEL, CORRECTED_LABEL, CORRECTED_ANNOUNCEMENT, CORRECTION_OFFLINE_REASON,
  ERR_REASON_INVALID, ERR_NOT_ALLOWED, ERR_NOT_CORRECTABLE, ERR_DETAILS_INVALID, ERR_RECORD_LOCKED, ERR_CORRECTION_FAILED,
  canCorrectRecords, isLockedRecord, detailsFromRecord, correctionErrorMessage, correctServiceRecord, correctedByLabel,
  type CorrectionRow, type CorrectionDetails,
} from '../src/lib/correction.ts'
import type { ServiceHistoryRow } from '../src/serviceRecords.ts'

const decode = (h: string) => h.replace(/&#x27;/g, "'").replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
const textOf = (h: string) => decode(h.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim()
const buttonTexts = (h: string) => [...h.matchAll(/<button\b[^>]*>(.*?)<\/button>/g)].map((m) => textOf(m[1]))

const VEHICLE = { id: 'v1', customer_id: 'c1', make: 'Demo', model: 'Saloon', plate_normalised: 'DEM101AA', vehicle_use: 'private', current_mileage: 50000 }
const LIVE: ServiceHistoryRow = {
  id: 'r1', service_type: 'Oil change', last_service_date: '2026-12-14', last_service_mileage: 61200,
  next_due_date: '2027-03-14', next_due_mileage: 64200, status: 'completed', replaced_at: null,
  service_interval_days: 90, mileage_interval: 3000,
}
const OLD: ServiceHistoryRow = { ...LIVE, id: 'r0', service_type: 'Brake check', status: 'cancelled', replaced_at: '2026-12-20T09:30:00Z' }
const CORRECTION: CorrectionRow = {
  record_id: 'r0', kind: 'replaced', reason: 'Wrong date typed', corrected_by: 'user-other', corrected_at: '2026-12-20T09:30:00Z',
}
const PASSPORTS = new Set(['v1'])

const list = (over: Record<string, unknown> = {}) =>
  renderToStaticMarkup(createElement(VehiclesListView, {
    vehicles: [VEHICLE], historyByVehicle: { v1: [LIVE, OLD] }, role: 'owner', passportVehicleIds: PASSPORTS,
    corrections: { r0: CORRECTION }, currentUserId: 'user-me', online: true, ...over,
  } as never))

describe('locked label and the action', () => {
  it('shows the locked label on a locked record and the action to owner and manager only', () => {
    for (const role of ['owner', 'manager'] as const) {
      const html = list({ role })
      assert.ok(textOf(html).includes(LOCKED_LABEL))
      assert.equal(LOCKED_LABEL, 'Locked: on the vehicle passport')
      assert.deepEqual(buttonTexts(html).filter((t) => t === CORRECT_ACTION_LABEL), [CORRECT_ACTION_LABEL])
      assert.equal(canCorrectRecords(role), true)
    }
  })
  it('shows the locked label read-only, with no action, to a service adviser and a mechanic', () => {
    for (const role of ['service_adviser', 'mechanic', null] as const) {
      const html = list({ role })
      assert.ok(textOf(html).includes(LOCKED_LABEL), String(role))
      assert.ok(!buttonTexts(html).includes(CORRECT_ACTION_LABEL), String(role))
      assert.equal(canCorrectRecords(role), false)
    }
  })
  it('does not lock a record of a vehicle with no passport, or one already replaced', () => {
    const noPassport = list({ passportVehicleIds: new Set<string>() })
    assert.ok(!textOf(noPassport).includes(LOCKED_LABEL))
    assert.ok(!buttonTexts(noPassport).includes(CORRECT_ACTION_LABEL))
    assert.equal(isLockedRecord(LIVE, true), true)
    assert.equal(isLockedRecord(LIVE, false), false)
    assert.equal(isLockedRecord(OLD, true), false)
    assert.equal(isLockedRecord({ status: 'cancelled', replaced_at: null }, true), false)
    // Exactly one label: the replaced record is not locked.
    assert.equal(textOf(list()).split(LOCKED_LABEL).length - 1, 1)
  })
  it('gives the action a 48 px target through the app tap class', () => {
    assert.match(list(), /<button type="button" id="correct-record-r1" class="app-tap auth-button"/)
    const css = readFileSync(new URL('../src/styles/global.css', import.meta.url), 'utf8')
    assert.match(css, /\.app-tap\s*\{[^}]*min-height:\s*48px/)
  })
})

describe('the Corrected label', () => {
  it('shows the label, reason, who and when to owner and manager on a replaced record', () => {
    for (const role of ['owner', 'manager'] as const) {
      const t = textOf(list({ role }))
      assert.ok(t.includes(CORRECTED_LABEL), role)
      assert.ok(t.includes('Reason: Wrong date typed.'), role)
      assert.ok(t.includes('Corrected by an owner or manager on'), role)
      assert.ok(/on \w{3} 20 Dec, 10:30\./.test(t), t)
    }
  })
  it('says "you" when the signed-in user made the correction', () => {
    const t = textOf(list({ corrections: { r0: { ...CORRECTION, corrected_by: 'user-me' } } }))
    assert.ok(t.includes('Corrected by you on'))
    assert.equal(correctedByLabel('user-me', 'user-me'), 'you')
    assert.equal(correctedByLabel('user-x', 'user-me'), 'an owner or manager')
    assert.equal(correctedByLabel(null, null), 'an owner or manager')
  })
  it('shows a plain Corrected label, with no reason, who or when, to a service adviser and a mechanic', () => {
    for (const role of ['service_adviser', 'mechanic', null] as const) {
      // Other roles get no corrections rows from the database; the label comes from replaced_at.
      const t = textOf(list({ role, corrections: {} }))
      assert.equal(t.split(CORRECTED_LABEL).length - 1, 1, String(role))
      assert.ok(t.includes('Brake check'), String(role))
      assert.ok(!t.includes('Reason:'), String(role))
      // Even if a corrections row were passed in, the details stay hidden.
      const leaked = textOf(list({ role, corrections: { r0: CORRECTION } }))
      assert.ok(leaked.includes(CORRECTED_LABEL), String(role))
      assert.ok(!leaked.includes('Wrong date typed'), String(role))
      assert.ok(!leaked.includes('Corrected by'), String(role))
      assert.ok(!leaked.includes('20 Dec, 10:30'), String(role))
      assert.ok(!t.includes('Wrong date typed'), String(role))
      assert.ok(!t.includes('Corrected by'), String(role))
    }
  })
  it('keeps the replaced record in the list and gives it no action', () => {
    const html = list()
    assert.ok(textOf(html).includes('Brake check'))
    assert.ok(!html.includes('correct-record-r0'))
  })
})

describe('offline and the announcement', () => {
  it('disables the action with the reason while offline', () => {
    const html = list({ online: false })
    assert.ok(textOf(html).includes(CORRECTION_OFFLINE_REASON))
    assert.equal(CORRECTION_OFFLINE_REASON, "You're offline.")
    assert.match(html, /<button[^>]*id="correct-record-r1"[^>]*disabled=""[^>]*aria-describedby="correct-offline-v1"/)
    assert.match(html, /<p id="correct-offline-v1"/)
  })
  it('shows no offline reason online, or to a role without the action', () => {
    assert.ok(!textOf(list()).includes(CORRECTION_OFFLINE_REASON))
    assert.ok(!textOf(list({ online: false, role: 'mechanic' })).includes(CORRECTION_OFFLINE_REASON))
  })
  it('puts "Record corrected." in a polite live region', () => {
    assert.equal(CORRECTED_ANNOUNCEMENT, 'Record corrected.')
    const html = list({ announcement: CORRECTED_ANNOUNCEMENT, announcementVehicleId: 'v1' })
    assert.match(html, /<p class="service-history__live" role="status" aria-live="polite">Record corrected\.<\/p>/)
    const other = list({ announcement: CORRECTED_ANNOUNCEMENT, announcementVehicleId: 'v2' })
    assert.ok(!textOf(other).includes(CORRECTED_ANNOUNCEMENT))
  })
})

const DETAILS: CorrectionDetails = detailsFromRecord(LIVE)
const sheet = (over: Partial<CorrectRecordSheetViewProps> = {}) =>
  renderToStaticMarkup(createElement(CorrectRecordSheetView, {
    recordText: recordText(LIVE), mode: 'replace', details: DETAILS, reason: '', offline: false, ...over,
  }))

describe('the sheet', () => {
  it('is a labelled modal dialog with a focusable title, a labelled reason and 48 px controls', () => {
    const html = sheet()
    assert.match(html, /role="dialog" aria-modal="true" aria-labelledby="correct-title"/)
    assert.match(html, /<h2[^>]*id="correct-title"[^>]*tabindex="-1"/)
    assert.match(html, /<label[^>]*for="correct-reason"[^>]*>Reason<\/label>/)
    assert.ok(textOf(html).includes('Oil change on 14 Dec 2026'))
    assert.match(html, /3 to 200 characters/)
    const css = readFileSync(new URL('../src/styles/pitwall.css', import.meta.url), 'utf8')
    assert.match(css, /\.reading-sheet__input\s*\{[^}]*min-height:\s*48px/)
    assert.match(css, /\.correct-sheet__choice\s*\{[^}]*min-height:\s*48px/)
  })
  it('prefills the corrected details from the record', () => {
    const html = sheet()
    assert.match(html, /id="correct-service-type"[^>]*value="Oil change"/)
    assert.match(html, /id="correct-date"[^>]*value="2026-12-14"/)
    assert.match(html, /id="correct-mileage"[^>]*value="61200"/)
    assert.match(html, /id="correct-mileage-interval"[^>]*value="3000"/)
    assert.match(html, /id="correct-interval-days"[^>]*value="90"/)
    assert.deepEqual(buttonTexts(html), [CORRECT_CONFIRM_LABEL, 'Cancel'])
  })
  it('offers a "Withdraw this record" choice that hides the detail fields', () => {
    const html = sheet()
    assert.match(html, /<input type="radio" name="correct-mode" value="withdraw"/)
    assert.ok(textOf(html).includes('Withdraw this record'))
    const w = sheet({ mode: 'withdraw' })
    assert.match(w, /<input type="radio" name="correct-mode" checked="" value="withdraw"/)
    assert.ok(!/value="replace" checked/.test(w) && !/checked="" value="replace"/.test(w))
    assert.ok(!w.includes('id="correct-service-type"'))
    assert.deepEqual(buttonTexts(w), [CORRECT_WITHDRAW_CONFIRM_LABEL, 'Cancel'])
  })
  it('shows the refusal in an alert, tied to the reason box', () => {
    const html = sheet({ error: ERR_REASON_INVALID })
    assert.match(html, /<p id="correct-error" class="reading-sheet__error" role="alert">Write a short reason, between 3 and 200 characters\.<\/p>/)
    assert.match(html, /aria-invalid="true"/)
    assert.match(html, /aria-describedby="correct-reason-hint correct-error"/)
  })
  it('disables saving offline and shows the reason', () => {
    const html = sheet({ offline: true })
    assert.ok(textOf(html).includes("You're offline."))
    assert.match(html, /<button type="submit"[^>]*disabled=""[^>]*aria-describedby="correct-offline-reason"/)
    assert.ok(!/<button type="submit"[^>]*disabled/.test(sheet()))
  })
  it('shows Saving while busy', () => {
    assert.ok(buttonTexts(sheet({ busy: true })).includes('Saving\u2026'))
  })
})

describe('the reason rule and the call', () => {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = []
  const client = (error: unknown = null) => ({
    rpc: async (name: string, args: Record<string, unknown>) => {
      calls.push({ name, args })
      return { data: null, error }
    },
  }) as never
  const base = { recordId: 'r1', withdraw: false, details: DETAILS }
  it('refuses a missing, short or long reason with the exact text and makes no call', async () => {
    calls.length = 0
    for (const reason of ['', '  ', 'ab', ' a ', 'x'.repeat(201)]) {
      const r = await correctServiceRecord(client(), { ...base, reason })
      assert.deepEqual(r, { ok: false, message: 'Write a short reason, between 3 and 200 characters.' })
    }
    assert.equal(calls.length, 0)
  })
  it('accepts 3 and 200 characters, trimmed', async () => {
    calls.length = 0
    assert.deepEqual(await correctServiceRecord(client(), { ...base, reason: '  abc  ' }), { ok: true })
    assert.deepEqual(await correctServiceRecord(client(), { ...base, reason: 'y'.repeat(200) }), { ok: true })
    assert.equal(calls[0].args.p_reason, 'abc')
    assert.equal(calls.length, 2)
  })
  it('sends the prefilled details for a replacement', async () => {
    calls.length = 0
    await correctServiceRecord(client(), { ...base, reason: 'Wrong date' })
    assert.equal(calls[0].name, 'correct_service_record')
    assert.deepEqual(calls[0].args, {
      p_record_id: 'r1', p_reason: 'Wrong date', p_withdraw: false, p_service_type: 'Oil change',
      p_last_service_date: '2026-12-14', p_last_service_mileage: 61200, p_service_interval_days: 90, p_mileage_interval: 3000,
    })
  })
  it('sends a withdrawal with no details', async () => {
    calls.length = 0
    await correctServiceRecord(client(), { ...base, reason: 'Entered twice', withdraw: true, details: { ...DETAILS, serviceType: '' } })
    assert.equal(calls[0].args.p_withdraw, true)
    assert.equal(calls[0].args.p_service_type, null)
    assert.equal(calls[0].args.p_last_service_date, null)
  })
  it('refuses blank details before calling', async () => {
    calls.length = 0
    const r = await correctServiceRecord(client(), { ...base, reason: 'Wrong type', details: { ...DETAILS, serviceType: ' ' } })
    assert.deepEqual(r, { ok: false, message: ERR_DETAILS_INVALID })
    assert.equal(calls.length, 0)
  })
})

describe('friendly errors', () => {
  const cases: Array<[string, string]> = [
    ['reason_invalid', ERR_REASON_INVALID],
    ['not_allowed', ERR_NOT_ALLOWED],
    ['not_correctable', ERR_NOT_CORRECTABLE],
    ['details_invalid', ERR_DETAILS_INVALID],
    ['record_locked', ERR_RECORD_LOCKED],
  ]
  for (const [token, text] of cases) {
    it(`maps ${token} to a sentence and never shows the raw error`, async () => {
      const raw = { message: token, code: 'P0001', details: 'secret detail 42', hint: null }
      assert.equal(correctionErrorMessage(raw), text)
      const r = await correctServiceRecord({ rpc: async () => ({ data: null, error: raw }) } as never, {
        recordId: 'r1', reason: 'A good reason', withdraw: false, details: DETAILS,
      })
      assert.deepEqual(r, { ok: false, message: text })
      assert.ok(!text.includes(token) && !text.includes('P0001'))
    })
  }
  it('shows the record_locked sentence exactly as the spec words it', () => {
    assert.equal(ERR_RECORD_LOCKED, "This record is on the vehicle passport, so it can't be edited. Use Correct this record.")
  })
  it('maps any other failure, thrown or returned, to one friendly sentence', async () => {
    const raw = 'duplicate key value violates unique constraint "x" at stack frame 0x1f'
    for (const err of [raw, { message: raw, code: '23505' }, new Error(raw), null, undefined, 42]) {
      const text = correctionErrorMessage(err)
      assert.equal(text, ERR_CORRECTION_FAILED)
      assert.ok(!/duplicate|constraint|0x1f|23505/.test(text))
    }
    const thrown = await correctServiceRecord({ rpc: async () => { throw new Error(raw) } } as never, {
      recordId: 'r1', reason: 'A good reason', withdraw: false, details: DETAILS,
    })
    assert.deepEqual(thrown, { ok: false, message: ERR_CORRECTION_FAILED })
  })
})

describe('words in the new files', () => {
  const files = ['src/lib/correction.ts', 'src/components/CorrectRecordSheet.tsx', 'src/components/Vehicles.tsx']
  it('never uses the words verified or verification', () => {
    for (const f of files) {
      const src = readFileSync(new URL(`../${f}`, import.meta.url), 'utf8')
      assert.ok(!/verif(y|ied|ication)/i.test(src), f)
    }
  })
})

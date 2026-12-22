// reply-capture-ai task 23.1: render tests for the reading history and the void sheet (react-dom/server,
// as the other render tests do), plus the void data function against the Local_Stack. Every name and
// number is invented.
// Requirements: 12.1, 12.2, 12.3, 12.10, 12.17, 15.5, 15.8
import { readFileSync } from 'node:fs'
import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  ReadingHistoryView, READING_VOIDED_ANNOUNCEMENT, READINGS_OFFLINE_REASON, VOID_ACTION_LABEL, VOIDED_LABEL, NO_READINGS_TEXT,
  voidedByLabel, sourceLabel, type ReadingHistoryViewProps,
} from '../src/components/ReadingHistory.tsx'
import { VoidReadingSheetView, VOID_OFFLINE_REASON, type VoidReadingSheetViewProps } from '../src/components/VoidReadingSheet.tsx'
import { canVoidReadings, voidReading, listReadings, VOID_NOT_ALLOWED, VOID_FAILED, VOID_ALREADY_DONE, type ReadingRow } from '../src/readings.ts'
import { validateVoidReason } from '../src/lib/readings.ts'
import { Cleanup, makeCustomer, makeVehicle, makeWorkshop, serviceClient, signUpUser, type TestUser } from './helpers.ts'

const decode = (h: string) => h.replace(/&#x27;/g, "'").replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
const textOf = (h: string) => decode(h.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ')

const REASON_REFUSAL = 'Write a short reason, between 3 and 200 characters.'
const ME = 'user-me'

const active: ReadingRow = {
  id: 'a1', reading_km: 61200, read_at: '2026-12-10T09:00:00Z', source: 'service_visit', voided_at: null, voided_by: null, void_reason: null,
}
const voided: ReadingRow = {
  id: 'b2', reading_km: 612000, read_at: '2026-12-12T09:00:00Z', source: 'customer_reply',
  voided_at: '2026-12-13T10:30:00Z', voided_by: ME, void_reason: 'Typed an extra zero',
}

const history = (over: Partial<ReadingHistoryViewProps> = {}) =>
  renderToStaticMarkup(createElement(ReadingHistoryView, {
    vehicleId: 'v1', vehicleLabel: 'Saloon DEM101AA', readings: [voided, active], canVoid: true, offline: false, currentUserId: ME, ...over,
  }))
const sheet = (over: Partial<VoidReadingSheetViewProps> = {}) =>
  renderToStaticMarkup(createElement(VoidReadingSheetView, { readingText: '61,200 km on 10 Dec 2026', reason: '', offline: false, ...over }))

describe('the "Void this reading" action', () => {
  it('shows for an owner and a manager only (12.1)', () => {
    for (const role of ['owner', 'manager', 'service_adviser', 'mechanic', null] as const) {
      const html = history({ canVoid: canVoidReadings(role) })
      const shown = textOf(html).includes(VOID_ACTION_LABEL)
      assert.equal(shown, role === 'owner' || role === 'manager', `role ${String(role)}`)
    }
  })

  it('shows on each active reading and not on a voided one', () => {
    const html = history({ readings: [voided, active, { ...active, id: 'a3', reading_km: 59000 }] })
    assert.equal((html.match(/Void this reading/g) ?? []).length, 2)
  })

  it('is disabled with the reason "You\'re offline." while offline (15.5)', () => {
    const html = history({ offline: true })
    assert.match(html, /<button[^>]*disabled=""[^>]*>Void this reading<\/button>/)
    assert.match(html, /aria-describedby="readings-offline-v1"/)
    assert.match(html, /id="readings-offline-v1"[^>]*>You&#x27;re offline\.</)
    assert.equal(READINGS_OFFLINE_REASON, "You're offline.")
    assert.doesNotMatch(history({ offline: false }), /disabled=""/)
  })
})

describe('voided readings stay listed (12.10)', () => {
  it('keeps the figure, marks it Voided, and shows the reason, who and when', () => {
    const t = textOf(history())
    assert.ok(t.includes('612,000 km on 12 Dec 2026'))
    assert.ok(t.includes(VOIDED_LABEL))
    assert.ok(t.includes('Reason: Typed an extra zero.'))
    assert.ok(t.includes('Voided by you on Sun 13 Dec, 11:30.'), t)
    assert.ok(t.includes('61,200 km on 10 Dec 2026'))
  })

  it('never shows a raw id: another user is "an owner or manager"', () => {
    const html = history({ readings: [{ ...voided, voided_by: 'f3b1c2d4-0000-4000-8000-123456789abc' }] })
    assert.doesNotMatch(html, /f3b1c2d4/)
    assert.ok(textOf(html).includes('Voided by an owner or manager'))
    assert.equal(voidedByLabel(null, ME), 'an owner or manager')
    assert.equal(voidedByLabel(ME, null), 'an owner or manager')
  })

  it('an active reading is not marked Voided, and a reading source is a readable label', () => {
    const t = textOf(history({ readings: [active] }))
    assert.ok(!t.includes('Voided'))
    assert.ok(t.includes('Service visit'))
    assert.equal(sourceLabel('customer_reply'), "Customer's reply")
    assert.equal(sourceLabel('something_new'), 'Other source')
    assert.equal(sourceLabel(null), 'Other source')
  })

  it('says so when there are no readings', () => {
    assert.ok(textOf(history({ readings: [] })).includes(NO_READINGS_TEXT))
  })
})

describe('the reason rule (12.2, 12.3)', () => {
  it('accepts 3 to 200 characters after trimming and refuses anything else with the exact wording', () => {
    for (const ok of ['abc', '  abc  ', 'x'.repeat(200)]) assert.equal(validateVoidReason(ok).ok, true, ok.slice(0, 5))
    for (const bad of ['', '  ', 'ab', ' ab ', 'x'.repeat(201)]) {
      const r = validateVoidReason(bad)
      assert.equal(r.ok, false)
      assert.equal(!r.ok && r.message, REASON_REFUSAL)
    }
  })

  it('the sheet is a labelled dialog with a labelled reason box and shows the refusal in an alert', () => {
    const html = sheet({ reason: 'ab', error: REASON_REFUSAL })
    assert.match(html, /role="dialog"[^>]*aria-modal="true"[^>]*aria-labelledby="void-title"/)
    assert.match(html, /<label[^>]*for="void-reason"[^>]*>Reason<\/label>/)
    assert.match(html, /<textarea id="void-reason"/)
    assert.match(html, /aria-invalid="true"/)
    assert.match(html, /role="alert"[^>]*>Write a short reason, between 3 and 200 characters\.</)
    assert.ok(!textOf(sheet()).includes(REASON_REFUSAL), 'no refusal before there is one')
  })

  it('the sheet does not stop typing past 200, so the refusal can be shown', () => {
    assert.doesNotMatch(sheet({ reason: 'x'.repeat(250) }), /maxlength/i)
  })

  it('the sheet submit is disabled with the reason "You\'re offline." while offline (15.5)', () => {
    const html = sheet({ offline: true })
    assert.match(html, /<button type="submit"[^>]*disabled=""/)
    assert.match(html, /aria-describedby="void-offline-reason"/)
    assert.ok(textOf(html).includes("You're offline."))
    assert.equal(VOID_OFFLINE_REASON, "You're offline.")
    assert.doesNotMatch(sheet({ offline: false }), /disabled=""/)
  })
})

describe('the announcement (12.17)', () => {
  it('"Reading voided." sits in an aria-live="polite" region that is always present', () => {
    assert.equal(READING_VOIDED_ANNOUNCEMENT, 'Reading voided.')
    assert.match(history({ announcement: READING_VOIDED_ANNOUNCEMENT }), /role="status" aria-live="polite">Reading voided\.</)
    assert.match(history(), /role="status" aria-live="polite"><\/p>/)
  })

  it('the stateful list sets that announcement only after a successful void', () => {
    const src = readFileSync(new URL('../src/components/ReadingHistory.tsx', import.meta.url), 'utf8')
    const afterOk = src.slice(src.indexOf('const res = await voidReading'))
    assert.ok(afterOk.indexOf('setAnnouncement(READING_VOIDED_ANNOUNCEMENT)') > afterOk.indexOf('if (!res.ok)'))
  })
})

describe('the void call against the Local_Stack', () => {
  const svc = serviceClient()
  const cleanup = new Cleanup()
  let owner: TestUser
  let adviser: TestUser
  let workshop: string
  let vehicle: string

  async function newReading(km: number): Promise<string> {
    const r = await svc.from('odometer_readings').insert({
      workshop_id: workshop, vehicle_id: vehicle, reading_km: km, source: 'service_visit', confirmed_by: 'reading-history-test',
    }).select('id').single()
    assert.equal(r.error, null, r.error?.message)
    return (r.data as { id: string }).id
  }

  before(async () => {
    owner = await signUpUser('owner-readhist')
    adviser = await signUpUser('adviser-readhist')
    cleanup.trackUser(owner.id)
    cleanup.trackUser(adviser.id)
    workshop = await makeWorkshop(owner, cleanup)
    const m = await svc.from('workshop_members').insert({ workshop_id: workshop, user_id: adviser.id, role: 'service_adviser' })
    if (m.error) throw new Error(`membership setup failed: ${m.error.message}`)
    const customer = await makeCustomer(owner, cleanup, workshop)
    vehicle = await makeVehicle(owner, cleanup, workshop, customer)
  })

  after(async () => {
    await cleanup.run()
  })

  it('voids through the user\'s client, keeps the row, and lists it as voided with the database time', async () => {
    const id = await newReading(40_000)
    const res = await voidReading(owner.client, 'owner', owner.id, id, '  Typed the wrong figure  ')
    assert.deepEqual(res, { ok: true })
    const list = await listReadings(owner.client, vehicle)
    assert.equal(list.error, null)
    const row = list.readings.find((r) => r.id === id)!
    assert.equal(row.reading_km, 40_000)
    assert.equal(row.voided_by, owner.id)
    assert.equal(row.void_reason, 'Typed the wrong figure')
    assert.ok(row.voided_at)
  })

  it('refuses a bad reason and a non-management role before any request, and a second void with a friendly message', async () => {
    const id = await newReading(41_000)
    for (const bad of ['', 'ab', 'x'.repeat(201)]) {
      assert.deepEqual(await voidReading(owner.client, 'owner', owner.id, id, bad), { ok: false, message: REASON_REFUSAL })
    }
    assert.deepEqual(await voidReading(adviser.client, 'service_adviser', adviser.id, id, 'Wrong car'), { ok: false, message: VOID_NOT_ALLOWED })
    // The database refuses too if the role check were skipped: no row comes back.
    const forced = await voidReading(adviser.client, 'owner', adviser.id, id, 'Wrong car')
    assert.deepEqual(forced, { ok: false, message: VOID_ALREADY_DONE })
    assert.equal((await svc.from('odometer_readings').select('voided_at').eq('id', id).single()).data?.voided_at, null)

    assert.deepEqual(await voidReading(owner.client, 'owner', owner.id, id, 'Wrong car'), { ok: true })
    const again = await voidReading(owner.client, 'owner', owner.id, id, 'Another reason')
    assert.equal(again.ok, false)
    assert.ok(!again.ok && [VOID_ALREADY_DONE, VOID_FAILED].includes(again.message))
  })
})

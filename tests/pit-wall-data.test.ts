// Spec 4a tasks 8.1 and 8.2: the Pit Wall data layer (src/pitWall.ts) against the local stack.
// One test workshop holds a car in every status; each write helper is then exercised for real,
// with M2 (consent at send) and M1/M4 behind them. The mechanic boundary replays the exact reads.
import { readFileSync } from 'node:fs'
import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { buildPitWall, type QueueRow } from '../src/lib/pitWall.ts'
import {
  book, bookLost, CONSENT_MISSING, loadPitWall, markLost, markSent, PIT_WALL_READS, readAll, readWhatsAppConsent,
  REOPENED_NOT_BOOKED, reopen, type PitWallClient,
} from '../src/pitWall.ts'
import {
  Cleanup, makeCustomer, makeReminder, makeServiceRecord, makeVehicle, makeWorkshop, serviceClient, signUpUser, type TestUser,
} from './helpers.ts'

const svc = serviceClient()
const DAY = 86_400_000
const dateIn = (d: number) => new Date(Date.now() + 3_600_000 + d * DAY).toISOString().slice(0, 10)
const ago = (d: number) => new Date(Date.now() - d * DAY).toISOString()

describe('Pit Wall data layer', () => {
  const cleanup = new Cleanup()
  let owner: TestUser
  let mechanic: TestUser
  let workshop: string
  const cars: Record<string, { customer: string; vehicle: string; record: string; reminder: string }> = {}

  async function car(label: string, dueIn: number, reminder: Record<string, unknown>, consent: 'given' | 'withdrawn' = 'given') {
    const customer = await makeCustomer(owner, cleanup, workshop, { full_name: `Test ${label}`, whatsapp_e164: '+2348000000150' })
    const statuses = consent === 'withdrawn' ? ['given', 'withdrawn'] : ['given']
    for (const status of statuses) {
      const r = await svc.from('consents').insert({
        workshop_id: workshop, customer_id: customer, channel: 'whatsapp', purpose: 'service_reminders', status,
        captured_by: 'system', source: 'test-pit-wall-data',
      })
      assert.equal(r.error, null, r.error?.message)
    }
    const vehicle = await makeVehicle(owner, cleanup, workshop, customer, { make: 'Demo', model: 'Saloon', plate_normalised: `DEM${label.slice(0, 3).toUpperCase()}` })
    const record = await makeServiceRecord(owner, cleanup, workshop, vehicle, {
      status: 'completed', last_service_date: dateIn(dueIn - 90), service_interval_days: 90,
    })
    const id = await makeReminder(cleanup, workshop, vehicle, record, { trigger: 'date', due_on: dateIn(dueIn), ...reminder })
    cars[label] = { customer, vehicle, record, reminder: id }
  }

  before(async () => {
    owner = await signUpUser('pw-data-owner')
    cleanup.trackUser(owner.id)
    mechanic = await signUpUser('pw-data-mechanic')
    cleanup.trackUser(mechanic.id)
    workshop = await makeWorkshop(owner, cleanup, 'Pit Wall Data Test Workshop')
    const m = await svc.from('workshop_members').insert({ workshop_id: workshop, user_id: mechanic.id, role: 'mechanic' })
    assert.equal(m.error, null, m.error?.message)
    await car('overdue', -10, { lead_days: 0, status: 'queued' })
    await car('duesoon', 5, { lead_days: 7, status: 'queued' })
    await car('contacted', 3, { lead_days: 7, status: 'sent', channel: 'whatsapp', sent_at: ago(2) })
    await car('booked', 7, { lead_days: 7, status: 'booked', channel: 'whatsapp', sent_at: ago(3), booked_for: new Date(Date.now() + 2 * DAY).toISOString() })
    await car('marked', -25, { lead_days: 0, status: 'sent', channel: 'whatsapp', sent_at: ago(24), outcome: 'not_returned' })
    await car('noresponse', -28, { lead_days: 0, status: 'sent', channel: 'whatsapp', sent_at: ago(20) })
    await car('withdrawn', 4, { lead_days: 7, status: 'queued' }, 'withdrawn')
  })
  after(async () => {
    await cleanup.run()
  })

  const loadRows = async (): Promise<QueueRow[]> => {
    const res = await loadPitWall(owner.client as PitWallClient, workshop, 'owner')
    assert.equal(res.kind, 'ok')
    return buildPitWall((res as Extract<typeof res, { kind: 'ok' }>).input, new Date())
  }
  const rowFor = (rows: QueueRow[], label: string) => rows.find((r) => r.vehicleId === cars[label].vehicle)
  const reminderRow = async (id: string) =>
    (await svc.from('reminders').select('status, outcome, channel, sent_at, booked_for').eq('id', id).single()).data as Record<string, string | null>

  it('8.1: the loaded rows become one row per car with the expected statuses', async () => {
    const rows = await loadRows()
    const expected: Record<string, [string, string | null]> = {
      overdue: ['overdue', null], duesoon: ['due_soon', null], contacted: ['contacted', null], booked: ['booked', null],
      marked: ['lost', 'marked'], noresponse: ['lost', 'no_response'], withdrawn: ['due_soon', null],
    }
    assert.equal(rows.length, Object.keys(expected).length)
    for (const [label, [status, lostKind]] of Object.entries(expected)) {
      const row = rowFor(rows, label)
      assert.ok(row, `${label} has a row`)
      assert.equal(row.status, status, label)
      assert.equal(row.lostKind, lostKind, label)
    }
    assert.equal(rowFor(rows, 'withdrawn')?.whatsappConsentGiven, false)
    assert.equal(rowFor(rows, 'overdue')?.whatsappConsentGiven, true)
    assert.deepEqual(rows.map((r) => r.status), [...rows].map((r) => r.status).sort(
      (a, b) => ['overdue', 'due_soon', 'contacted', 'booked', 'lost'].indexOf(a) - ['overdue', 'due_soon', 'contacted', 'booked', 'lost'].indexOf(b)),
      'rows come back in status order')
  })

  it('8.1: readWhatsAppConsent reads the latest decision fresh', async () => {
    assert.deepEqual(await readWhatsAppConsent(owner.client as PitWallClient, workshop, cars.overdue.customer), { given: true, error: null })
    assert.deepEqual(await readWhatsAppConsent(owner.client as PitWallClient, workshop, cars.withdrawn.customer), { given: false, error: null })
  })

  it('8.1: markSent marks the reminder sent on WhatsApp; with consent withdrawn it is refused and nothing changes', async () => {
    const ok = await markSent(owner.client as PitWallClient, cars.overdue.reminder)
    assert.deepEqual(ok, { ok: true })
    const after = await reminderRow(cars.overdue.reminder)
    assert.equal(after.status, 'sent')
    assert.equal(after.channel, 'whatsapp')
    assert.ok(after.sent_at)
    assert.equal(rowFor(await loadRows(), 'overdue')?.status, 'contacted')

    const refused = await markSent(owner.client as PitWallClient, cars.withdrawn.reminder)
    assert.deepEqual(refused, { ok: false, message: CONSENT_MISSING })
    assert.equal((await reminderRow(cars.withdrawn.reminder)).status, 'queued')
  })

  it('8.1: book sets status booked and booked_for; booking again replaces the time', async () => {
    const first = '2030-03-04T10:00:00+01:00'
    const second = '2030-03-05T15:30:00+01:00'
    assert.deepEqual(await book(owner.client as PitWallClient, cars.duesoon.reminder, first), { ok: true })
    assert.equal(Date.parse((await reminderRow(cars.duesoon.reminder)).booked_for!), Date.parse(first))
    assert.deepEqual(await book(owner.client as PitWallClient, cars.duesoon.reminder, second), { ok: true })
    const row = await reminderRow(cars.duesoon.reminder)
    assert.equal(row.status, 'booked')
    assert.equal(Date.parse(row.booked_for!), Date.parse(second))
  })

  it('8.1: Mark lost then Reopen leaves every reminder of the cycle pending', async () => {
    const { vehicle, record } = cars.contacted
    const extra = await makeReminder(cleanup, workshop, vehicle, record, { lead_days: 0, status: 'queued' })
    const ids = [cars.contacted.reminder, extra]
    assert.deepEqual(await markLost(owner.client as PitWallClient, ids), { ok: true })
    for (const id of ids) assert.equal((await reminderRow(id)).outcome, 'not_returned')
    assert.equal(rowFor(await loadRows(), 'contacted')?.lostKind, 'marked')
    assert.deepEqual(await reopen(owner.client as PitWallClient, ids), { ok: true })
    for (const id of ids) assert.equal((await reminderRow(id)).outcome, 'pending')
    assert.notEqual(rowFor(await loadRows(), 'contacted')?.status, 'lost')
  })

  it('8.1: booking a marked-lost row reopens it and books it', async () => {
    const when = '2030-04-01T09:00:00+01:00'
    assert.deepEqual(await bookLost(owner.client as PitWallClient, [cars.marked.reminder], cars.marked.reminder, when), { ok: true })
    const row = await reminderRow(cars.marked.reminder)
    assert.equal(row.outcome, 'pending')
    assert.equal(row.status, 'booked')
    assert.equal(rowFor(await loadRows(), 'marked')?.status, 'booked')
  })

  it('8.1: if the booking half fails, the row stays reopened and the message says so', async () => {
    const r = await svc.from('reminders').update({ outcome: 'not_returned' }).eq('id', cars.noresponse.reminder)
    assert.equal(r.error, null)
    const res = await bookLost(owner.client as PitWallClient, [cars.noresponse.reminder], '00000000-0000-4000-8000-000000000000', '2030-04-01T09:00:00+01:00')
    assert.deepEqual(res, { ok: false, message: REOPENED_NOT_BOOKED })
    assert.equal((await reminderRow(cars.noresponse.reminder)).outcome, 'pending')
  })

  it('8.1: src/pitWall.ts never names costs or any customer field beyond name and WhatsApp number', () => {
    const src = readFileSync(new URL('../src/pitWall.ts', import.meta.url), 'utf8').replace(/^\s*\/\/.*$/gm, '')
    for (const banned of ['service_costs', 'phone_e164', 'email', 'address', 'notes', 'vin', 'technician', "from('consents')"]) {
      assert.equal(src.includes(banned), false, `src/pitWall.ts must not name ${banned}`)
    }
  })

  it('8.2: a mechanic\'s client reads zero reminders, customers, consents and replies with the Pit Wall\'s own queries', async () => {
    for (const table of ['reminders', 'customers', 'current_consents', 'customer_replies'] as (keyof typeof PIT_WALL_READS)[]) {
      let rows: unknown[] = []
      try {
        rows = await readAll(mechanic.client as PitWallClient, table, workshop)
      } catch {
        rows = []
      }
      assert.equal(rows.length, 0, `mechanic must read no ${table}`)
    }
  })

  it('8.2: loadPitWall issues no request at all for a mechanic', async () => {
    let calls = 0
    const spy = { from: () => { calls++; throw new Error('must not be called') } } as unknown as PitWallClient
    assert.deepEqual(await loadPitWall(spy, workshop, 'mechanic'), { kind: 'not_allowed' })
    assert.deepEqual(await loadPitWall(spy, workshop, null), { kind: 'not_allowed' })
    assert.equal(calls, 0)
  })

  it('8.2: a mechanic\'s reminder update changes nothing', async () => {
    const before = await reminderRow(cars.booked.reminder)
    const res = await (mechanic.client as PitWallClient).from('reminders').update({ outcome: 'not_returned' }).eq('id', cars.booked.reminder).select('id')
    assert.ok(res.error || (res.data?.length ?? 0) === 0)
    assert.deepEqual(await reminderRow(cars.booked.reminder), before)
    assert.equal((await markLost(mechanic.client as PitWallClient, [cars.booked.reminder])).ok, true, 'RLS filters the row: no error, no change')
    assert.deepEqual(await reminderRow(cars.booked.reminder), before)
  })
})

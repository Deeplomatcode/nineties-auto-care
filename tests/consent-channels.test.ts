// Bug fix (Spec 4a Checkpoint E browser check): a consent decision recorded on the customer page
// must reach the WhatsApp channel, because readWhatsAppConsent, the M2 send rule and the nightly job
// all check channel 'whatsapp' (D31: consent per channel). recordConsent now writes one row per
// channel in a single insert; getCurrentConsents still shows one status per purpose.
import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { CONSENT_CHANNELS, getCurrentConsents, recordConsent } from '../src/customers.ts'
import { CONSENT_MISSING, markSent, readWhatsAppConsent, type PitWallClient } from '../src/pitWall.ts'
import {
  Cleanup, makeCustomer, makeReminder, makeServiceRecord, makeVehicle, makeWorkshop, serviceClient, signUpUser, type TestUser,
} from './helpers.ts'

const svc = serviceClient()
const DAY = 86_400_000
const dateIn = (d: number) => new Date(Date.now() + 3_600_000 + d * DAY).toISOString().slice(0, 10)

describe('consent recorded on the customer page reaches WhatsApp', () => {
  const cleanup = new Cleanup()
  let owner: TestUser
  let workshop: string
  let customer: string
  let vehicle: string
  let record: string

  const newQueuedReminder = (leadDays: number) =>
    makeReminder(cleanup, workshop, vehicle, record, { trigger: 'date', due_on: dateIn(4), lead_days: leadDays, status: 'queued' })
  const reminderStatus = async (id: string) => {
    const { data, error } = await svc.from('reminders').select('status').eq('id', id).single()
    assert.equal(error, null, error?.message)
    return (data as { status: string }).status
  }

  before(async () => {
    owner = await signUpUser('consent-channels-owner')
    cleanup.trackUser(owner.id)
    workshop = await makeWorkshop(owner, cleanup, 'Consent Channels Test Workshop')
    customer = await makeCustomer(owner, cleanup, workshop, { full_name: 'Test Consent Channels', whatsapp_e164: '+2348000000160' })
    vehicle = await makeVehicle(owner, cleanup, workshop, customer, { make: 'Demo', model: 'Saloon', plate_normalised: 'DEMCCH1' })
    record = await makeServiceRecord(owner, cleanup, workshop, vehicle, {
      status: 'completed', last_service_date: dateIn(-86), service_interval_days: 90,
    })
  })
  after(async () => { await cleanup.run() })

  it('one decision is written as one row per channel (whatsapp, sms, email), same purpose, status and source', async () => {
    assert.deepEqual([...CONSENT_CHANNELS], ['whatsapp', 'sms', 'email'])
    assert.deepEqual(await recordConsent(owner.client, workshop, customer, 'service_reminders', 'given', 'app'), { error: null })
    const { data, error } = await svc.from('consents').select('channel, purpose, status, source').eq('customer_id', customer)
    assert.equal(error, null, error?.message)
    const rows = (data ?? []) as { channel: string; purpose: string; status: string; source: string }[]
    assert.deepEqual(rows.map((r) => r.channel).sort(), ['email', 'sms', 'whatsapp'])
    for (const r of rows) assert.deepEqual([r.purpose, r.status, r.source], ['service_reminders', 'given', 'app'])
    assert.deepEqual(await readWhatsAppConsent(owner.client as PitWallClient, workshop, customer), { given: true, error: null })
  })

  it('(1) recording withdrawn makes readWhatsAppConsent return not given, and the page shows one status per purpose', async () => {
    assert.deepEqual(await recordConsent(owner.client, workshop, customer, 'service_reminders', 'withdrawn', 'app'), { error: null })
    assert.deepEqual(await readWhatsAppConsent(owner.client as PitWallClient, workshop, customer), { given: false, error: null })
    const current = await getCurrentConsents(owner.client, customer)
    assert.equal(current.error, null)
    const reminders = current.consents.filter((c) => c.purpose === 'service_reminders')
    assert.equal(reminders.length, 1, 'three channel rows must collapse to one status for the purpose')
    assert.equal(reminders[0].status, 'withdrawn')
  })

  it('(2) the local database then refuses markSent for that customer with channel_consent_required', async () => {
    const reminder = await newQueuedReminder(7)
    const raw = await owner.client.from('reminders')
      .update({ status: 'sent', channel: 'whatsapp', sent_at: new Date().toISOString() })
      .eq('id', reminder)
      .select('id')
    assert.ok(raw.error, 'the send must be refused')
    assert.match(raw.error.message, /channel_consent_required/)
    assert.deepEqual(await markSent(owner.client as PitWallClient, reminder), { ok: false, message: CONSENT_MISSING })
    assert.equal(await reminderStatus(reminder), 'queued')
  })

  it('(3) recording given again allows the send', async () => {
    assert.deepEqual(await recordConsent(owner.client, workshop, customer, 'service_reminders', 'given', 'app'), { error: null })
    assert.deepEqual(await readWhatsAppConsent(owner.client as PitWallClient, workshop, customer), { given: true, error: null })
    const reminder = await newQueuedReminder(14)
    assert.deepEqual(await markSent(owner.client as PitWallClient, reminder), { ok: true })
    assert.equal(await reminderStatus(reminder), 'sent')
    const current = await getCurrentConsents(owner.client, customer)
    assert.deepEqual(current.consents.filter((c) => c.purpose === 'service_reminders').map((c) => c.status), ['given'])
  })

  it('an older decision on another channel (the earlier "app" rows) never outvotes the latest one', async () => {
    const other = await makeCustomer(owner, cleanup, workshop, { full_name: 'Test Consent Legacy', whatsapp_e164: '+2348000000161' })
    const legacy = await svc.from('consents').insert({
      workshop_id: workshop, customer_id: other, channel: 'app', purpose: 'service_reminders', status: 'given',
      captured_by: 'system', source: 'test-consent-channels',
    })
    assert.equal(legacy.error, null, legacy.error?.message)
    assert.deepEqual(await recordConsent(owner.client, workshop, other, 'service_reminders', 'withdrawn', 'app'), { error: null })
    assert.deepEqual(await recordConsent(owner.client, workshop, other, 'marketing', 'given', 'app'), { error: null })
    const current = await getCurrentConsents(owner.client, other)
    assert.equal(current.error, null)
    const byPurpose = Object.fromEntries(current.consents.map((c) => [c.purpose, c.status]))
    assert.equal(current.consents.length, 2)
    assert.deepEqual(byPurpose, { service_reminders: 'withdrawn', marketing: 'given' })
  })
})

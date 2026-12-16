// Bug fix (Spec 4a Checkpoint E browser check): an imported row with consent Y must count as
// WhatsApp consent, because readWhatsAppConsent and the M2 send rule check channel 'whatsapp'
// (D31: consent per channel). importOneRow now writes one row per channel in a single insert.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { importOneRow } from '../src/importRows.ts'
import { validateRow } from '../src/lib/validateRow.ts'
import { readWhatsAppConsent, type PitWallClient } from '../src/pitWall.ts'
import { Cleanup, makeWorkshop, serviceClient, signUpUser } from './helpers.ts'

const FIXED_TODAY = new Date('2025-12-01T00:00:00Z')

test('an imported row with consent given makes readWhatsAppConsent return given, with one row per channel', async () => {
  const cleanup = new Cleanup()
  const svc = serviceClient()
  try {
    const adviser = await signUpUser('import-consent-channels-adviser')
    cleanup.trackUser(adviser.id)
    const workshopId = await makeWorkshop(adviser, cleanup, 'Import Consent Channels Workshop')
    const record = {
      'customer name': 'Test Import Consent', phone: '0800 000 0918', whatsapp: '0800 000 0918', email: '',
      plate: 'DEM 118 CC', VIN: '', make: 'Demo', model: 'Saloon', year: '',
      'vehicle use': 'private', 'last service date': '15/11/2025', 'last service mileage': '52000',
      'service type': 'Oil change', 'interval days': '', 'interval km': '', consent: 'Y',
    }
    const result = validateRow(record, FIXED_TODAY)
    assert.equal(result.ok, true)
    if (!result.ok) return
    assert.equal(result.row.consentGiven, true)

    const outcome = await importOneRow(adviser.client, workshopId, result.row, 'none', null, null)
    if (outcome.kind === 'imported' || outcome.kind === 'imported-service-error') {
      cleanup.trackCustomer(outcome.customerId)
      if (outcome.vehicleId) {
        cleanup.trackVehicle(outcome.vehicleId)
        const { data: records } = await svc.from('service_records').select('id').eq('vehicle_id', outcome.vehicleId)
        for (const r of records ?? []) cleanup.trackServiceRecord((r as { id: string }).id)
      }
    }
    assert.equal(outcome.kind, 'imported', JSON.stringify(outcome))
    if (outcome.kind !== 'imported') return

    assert.deepEqual(
      await readWhatsAppConsent(adviser.client as PitWallClient, workshopId, outcome.customerId),
      { given: true, error: null },
    )
    const { data, error } = await svc.from('consents').select('channel, purpose, status, source').eq('customer_id', outcome.customerId)
    assert.equal(error, null, error?.message)
    const rows = (data ?? []) as { channel: string; purpose: string; status: string; source: string }[]
    assert.deepEqual(rows.map((r) => r.channel).sort(), ['email', 'sms', 'whatsapp'])
    for (const r of rows) assert.deepEqual([r.purpose, r.status, r.source], ['service_reminders', 'given', 'import (from workshop records)'])
  } finally {
    await cleanup.run()
  }
})

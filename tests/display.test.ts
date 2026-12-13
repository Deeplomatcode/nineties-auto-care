import { test } from 'node:test'
import assert from 'node:assert/strict'
import { toLocalPhoneFormat, formatDisplayDate, currencySymbolFor } from '../src/lib/display.ts'

test('toLocalPhoneFormat: E.164 -> workshop country local format; stored value is unaffected (pure display)', () => {
  assert.equal(toLocalPhoneFormat('+2348031234567', 'NG'), '0803 123 4567')
  assert.equal(toLocalPhoneFormat('+447700900123', 'GB'), '0770 090 0123')
  // A number from a different country than the workshop's own is shown as-is, not reinterpreted.
  assert.equal(toLocalPhoneFormat('+447911123456', 'NG'), '+447911123456')
  assert.equal(toLocalPhoneFormat(null, 'NG'), '')
  assert.equal(toLocalPhoneFormat('', 'NG'), '')
})

test('formatDisplayDate: "13 Dec 2026" style everywhere; null/invalid -> plain placeholder, not an error', () => {
  assert.equal(formatDisplayDate('2026-12-13'), '13 Dec 2026')
  assert.equal(formatDisplayDate(null), 'no date')
  assert.equal(formatDisplayDate(undefined), 'no date')
  assert.equal(formatDisplayDate('not-a-date'), 'no date')
})

test('currencySymbolFor: one symbol per supported country', () => {
  assert.equal(currencySymbolFor('NG'), '\u20a6')
  assert.equal(currencySymbolFor('GB'), '\u00a3')
  assert.equal(currencySymbolFor('US'), '$')
  assert.equal(currencySymbolFor('zz'), '')
})

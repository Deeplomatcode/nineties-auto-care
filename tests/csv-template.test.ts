// CSV_Template: columns match docs/product-spec.md section 7 exactly, in order, and the built
// template round-trips through parseCsv/validateRow cleanly for its own example row.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildCsvTemplate, CSV_COLUMNS } from '../src/lib/csvTemplate.ts'
import { parseCsv, rowsToRecords } from '../src/lib/parseCsv.ts'
import { validateRow } from '../src/lib/validateRow.ts'

test('CSV_COLUMNS matches product-spec.md section 7, in order', () => {
  assert.deepEqual(CSV_COLUMNS, [
    'customer name', 'phone', 'whatsapp', 'email', 'plate', 'VIN', 'make', 'model', 'year',
    'vehicle use', 'last service date', 'last service mileage', 'service type', 'interval days',
    'interval km', 'consent',
  ])
})

test('buildCsvTemplate produces a header row and one placeholder example row that validateRow accepts', () => {
  const text = buildCsvTemplate()
  const parsed = parseCsv(text)
  assert.deepEqual(parsed.header, [...CSV_COLUMNS])
  assert.equal(parsed.rows.length, 1)
  const [record] = rowsToRecords(parsed)
  const result = validateRow(record, new Date('2025-06-15T00:00:00Z'))
  assert.equal(result.ok, true, result.ok ? '' : JSON.stringify((result as { errors: unknown }).errors))
})

test("the example row's model is \"Saloon\", not a car brand or \"Sedan\"", () => {
  const text = buildCsvTemplate()
  assert.match(text, /Saloon/)
  assert.doesNotMatch(text, /Sedan/)
})

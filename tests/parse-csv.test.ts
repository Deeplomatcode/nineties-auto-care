// parseCsv: handles a UTF-8 BOM and a semicolon-delimited file (both produced by Excel,
// depending on locale), plus quoted fields containing the delimiter.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { detectDelimiter, parseCsv, rowsToRecords, stripBom } from '../src/lib/parseCsv.ts'

test('stripBom removes a leading UTF-8 BOM, leaves text without one unchanged', () => {
  assert.equal(stripBom('\uFEFFhello'), 'hello')
  assert.equal(stripBom('hello'), 'hello')
})

test('detectDelimiter picks semicolon when the header has more semicolons than commas', () => {
  assert.equal(detectDelimiter('a;b;c'), ';')
  assert.equal(detectDelimiter('a,b,c'), ',')
  assert.equal(detectDelimiter('a;b,c'), ',')
})

test('parseCsv handles a comma-delimited file with a leading BOM (Excel "CSV UTF-8" export)', () => {
  const text = '\uFEFFname,phone\nJane,0801\n'
  const parsed = parseCsv(text)
  assert.deepEqual(parsed.header, ['name', 'phone'])
  assert.deepEqual(parsed.rows, [['Jane', '0801']])
})

test('parseCsv handles a semicolon-delimited file (Excel, non-US locale export)', () => {
  const text = 'name;phone\nJane;0801\n'
  const parsed = parseCsv(text)
  assert.deepEqual(parsed.header, ['name', 'phone'])
  assert.deepEqual(parsed.rows, [['Jane', '0801']])
})

test('parseCsv handles a BOM and semicolons together', () => {
  const text = '\uFEFFname;phone\nJane;0801\n'
  const parsed = parseCsv(text)
  assert.deepEqual(parsed.header, ['name', 'phone'])
  assert.deepEqual(parsed.rows, [['Jane', '0801']])
})

test('parseCsv handles a quoted field containing the delimiter and an escaped quote', () => {
  const text = 'name,notes\n"Jane, A","He said ""hi"""\n'
  const parsed = parseCsv(text)
  assert.deepEqual(parsed.rows, [['Jane, A', 'He said "hi"']])
})

test('parseCsv skips blank lines', () => {
  const text = 'name,phone\n\nJane,0801\n\n'
  const parsed = parseCsv(text)
  assert.equal(parsed.rows.length, 1)
})

test('rowsToRecords keys each row by the (trimmed) header names', () => {
  const parsed = parseCsv('name,phone\nJane,0801\n')
  const records = rowsToRecords(parsed)
  assert.deepEqual(records, [{ name: 'Jane', phone: '0801' }])
})

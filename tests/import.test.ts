// Example tests for the Import_Preview and Import_Summary screens (task 18).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ImportPreviewView, ImportSummaryView, ImportUploadView } from '../src/components/Import.tsx'
import type { PreviewRowView } from '../src/components/Import.tsx'
import type { ImportRowOutcome } from '../src/importRows.ts'
import { CONSENT_COLUMN_NOTE } from '../src/lib/csvTemplate.ts'

test('ImportUploadView shows the template download link and the consent note', () => {
  const html = renderToStaticMarkup(createElement(ImportUploadView, { templateHref: 'data:text/csv,x' }))
  assert.match(html, /<a[^>]*data-testid="import-template-link"[^>]*>Download the CSV template<\/a>/)
  assert.match(html, new RegExp(CONSENT_COLUMN_NOTE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
})

const okRow = (over: Partial<PreviewRowView> = {}): PreviewRowView => ({
  rowNumber: 1,
  ok: true,
  errors: [],
  fullName: 'Jane',
  phone: '+2348012345678',
  isPhoneNormalised: true,
  plate: 'ABC123XY',
  vehicleUseAssumed: false,
  match: null,
  resolution: 'none',
  ...over,
})

test('ImportPreviewView shows a per-row error message for a row with validation errors', () => {
  const rows: PreviewRowView[] = [{
    rowNumber: 2, ok: false, errors: [{ field: 'phone', message: "We couldn't read this phone number." }],
    fullName: '', phone: '', isPhoneNormalised: false, plate: '', match: null, resolution: 'none',
  }]
  const html = renderToStaticMarkup(createElement(ImportPreviewView, { rows }))
  assert.match(html, /We couldn&#x27;t read this phone number\./)
})

test('ImportPreviewView shows the file\u2019s own raw name, phone and plate for an error row, not a dash', () => {
  const rows: PreviewRowView[] = [{
    rowNumber: 4, ok: false, errors: [{ field: 'plate', message: "This plate doesn't look right." }],
    fullName: 'Uche Anyanwu', phone: '08000000027', isPhoneNormalised: false, plate: '***', match: null, resolution: 'none',
  }]
  const html = renderToStaticMarkup(createElement(ImportPreviewView, { rows }))
  assert.match(html, /Uche Anyanwu/)
  assert.match(html, /08000000027/)
  assert.match(html, /\*\*\*/)
  assert.doesNotMatch(html, /<td>\u2014<\/td>/)
})

test('ImportPreviewView shows a successfully normalised phone in the workshop\u2019s local format', () => {
  const rows: PreviewRowView[] = [okRow({ phone: '+2348012345678', isPhoneNormalised: true })]
  const html = renderToStaticMarkup(createElement(ImportPreviewView, { rows, countryCode: 'NG' }))
  assert.match(html, /0801 234 5678/)
  assert.doesNotMatch(html, /\+2348012345678/)
})

test('ImportPreviewView names the matched existing record, "Matches <name> \u00b7 <phone>"', () => {
  const rows: PreviewRowView[] = [
    okRow({ match: { field: 'phone', side: 'existing', existingId: 'cust-1', fileRowNumber: null, label: 'Matches Adeola Fagbenle \u00b7 0800 000 0101', differentPhoneFromOwner: false } }),
  ]
  const html = renderToStaticMarkup(createElement(ImportPreviewView, { rows }))
  assert.match(html, /Matches Adeola Fagbenle \u00b7 0800 000 0101/)
  assert.match(html, />Skip<\/button>/)
  assert.match(html, />Link to existing<\/button>/)
})

test('ImportPreviewView names an in-file match "Same phone as row N" and offers "Add to row N\u2019s customer"', () => {
  const rows: PreviewRowView[] = [
    okRow({ rowNumber: 21, match: { field: 'phone', side: 'file', existingId: null, fileRowNumber: 1, label: 'Same phone as row 1', differentPhoneFromOwner: false } }),
  ]
  const html = renderToStaticMarkup(createElement(ImportPreviewView, { rows }))
  assert.match(html, /Same phone as row 1/)
  assert.match(html, />Add to row 1&#x27;s customer<\/button>/)
})

test('ImportPreviewView warns when a plate/VIN match\u2019s phone differs from the current owner\u2019s', () => {
  const rows: PreviewRowView[] = [
    okRow({
      phone: '+2348000000917',
      plate: 'DEM101AA',
      match: { field: 'plate', side: 'existing', existingId: 'veh-1', fileRowNumber: null, label: 'Matches Demo Saloon \u00b7 owner Adeola Fagbenle \u00b7 0800 000 0101', differentPhoneFromOwner: true },
    }),
  ]
  const html = renderToStaticMarkup(createElement(ImportPreviewView, { rows }))
  assert.match(html, /Different phone from the current owner\. Check before linking\./)
})

test('ImportPreviewView shows no mismatch warning when the row\u2019s phone matches the owner\u2019s', () => {
  const rows: PreviewRowView[] = [
    okRow({
      match: { field: 'plate', side: 'existing', existingId: 'veh-1', fileRowNumber: null, label: 'Matches Demo Saloon \u00b7 owner Adeola Fagbenle \u00b7 0800 000 0101', differentPhoneFromOwner: false },
    }),
  ]
  const html = renderToStaticMarkup(createElement(ImportPreviewView, { rows }))
  assert.doesNotMatch(html, /Different phone from the current owner/)
})

test('ImportPreviewView shows "assumed private" for a row with no explicit vehicle use', () => {
  const rows: PreviewRowView[] = [okRow({ vehicleUseAssumed: true })]
  const html = renderToStaticMarkup(createElement(ImportPreviewView, { rows }))
  assert.match(html, /Assumed private/)
})

test('ImportPreviewView disables the confirm button while a flagged duplicate is unresolved', () => {
  const rows: PreviewRowView[] = [okRow({ match: { field: 'phone', side: 'existing', existingId: 'cust-1', fileRowNumber: null, label: 'Matches Jane \u00b7 x', differentPhoneFromOwner: false }, resolution: 'none' })]
  const html = renderToStaticMarkup(createElement(ImportPreviewView, { rows }))
  assert.match(html, /<button[^>]*disabled[^>]*>Import/)
})

test('ImportPreviewView enables the confirm button once every flagged duplicate is resolved', () => {
  const rows: PreviewRowView[] = [okRow({ match: { field: 'phone', side: 'existing', existingId: 'cust-1', fileRowNumber: null, label: 'Matches Jane \u00b7 x', differentPhoneFromOwner: false }, resolution: 'skip' })]
  const html = renderToStaticMarkup(createElement(ImportPreviewView, { rows }))
  assert.doesNotMatch(html, /<button[^>]*disabled[^>]*>Import/)
})

test('ImportSummaryView reports all five plain-word outcomes with counts', () => {
  const outcomes: ImportRowOutcome[] = [
    { kind: 'imported', customerId: 'c1', vehicleId: 'v1' },
    { kind: 'imported', customerId: 'c2', vehicleId: 'v2' },
    { kind: 'imported-service-error', reason: "We couldn't save this row's service history.", customerId: 'c3', vehicleId: 'v3' },
    { kind: 'linked-to-vehicle', vehicleId: 'v4' },
    { kind: 'skipped' },
    { kind: 'failed', reason: 'Enter the plate number.' },
  ]
  const rows = [
    { rowNumber: 1, fullName: 'Jane' },
    { rowNumber: 2, fullName: 'Chidi' },
    { rowNumber: 3, fullName: 'Amaka' },
    { rowNumber: 4, fullName: 'Tunde' },
    { rowNumber: 5, fullName: 'Kemi' },
    { rowNumber: 6, fullName: 'Bola' },
  ]
  const html = renderToStaticMarkup(createElement(ImportSummaryView, { outcomes, rows }))
  assert.match(html, /Imported: 2/)
  assert.match(html, /Imported, service history not saved: 1/)
  assert.match(html, /Linked to existing vehicle: 1/)
  assert.match(html, /Skipped: 1/)
  assert.match(html, /Failed: 1/)
  assert.match(html, /We couldn&#x27;t save this row&#x27;s service history\./)
  assert.match(html, /Enter the plate number\./)
})

test('ImportSummaryView names the row number and customer for every skipped or failed row', () => {
  const outcomes: ImportRowOutcome[] = [
    { kind: 'skipped' },
    { kind: 'failed', reason: "This plate doesn't look right." },
  ]
  const rows = [
    { rowNumber: 21, fullName: 'Ngozi Eze' },
    { rowNumber: 28, fullName: 'Uche Anyanwu' },
  ]
  const html = renderToStaticMarkup(createElement(ImportSummaryView, { outcomes, rows }))
  assert.match(html, /Row 21 \(Ngozi Eze\): skipped/)
  assert.match(html, /Row 28 \(Uche Anyanwu\): This plate doesn&#x27;t look right\./)
})

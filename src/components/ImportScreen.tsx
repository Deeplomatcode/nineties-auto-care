import { useState } from 'react'
import { getBackend } from '../backend'
import { getSessionCountryCode, getSessionRole, getSessionWorkshop } from '../session'
import { parseCsv, rowsToRecords } from '../lib/parseCsv'
import { validateRow, type NormalisedRow } from '../lib/validateRow'
import { findDuplicate, MAX_IMPORT_ROWS, type InFileRow, type Match } from '../lib/findDuplicate'
import { fetchExistingRecords, importOneRow, type ImportRowOutcome, type RowResolution } from '../importRows'
import { buildCsvTemplate } from '../lib/csvTemplate'
import { ImportPreviewView, ImportSummaryView, ImportUploadView, type PreviewRowView } from './Import'

interface PreparedRow {
  rowNumber: number
  result: ReturnType<typeof validateRow>
  match: Match | null
  resolution: RowResolution
}

function toPreviewRow(p: PreparedRow): PreviewRowView {
  if (!p.result.ok) {
    return {
      rowNumber: p.rowNumber,
      ok: false,
      errors: p.result.errors,
      fullName: p.result.raw.fullName,
      phone: p.result.raw.phone,
      isPhoneNormalised: false,
      plate: p.result.raw.plate,
      match: null,
      resolution: p.resolution,
    }
  }
  return {
    rowNumber: p.rowNumber,
    ok: true,
    errors: [],
    fullName: p.result.row.fullName,
    phone: p.result.row.phone,
    isPhoneNormalised: true,
    plate: p.result.row.plate,
    vehicleUseAssumed: p.result.row.vehicleUseAssumed,
    match: p.match,
    resolution: p.resolution,
  }
}

/** Container for #/import (Requirement 9, 10): upload -> client-side parse and validate ->
 * preview with duplicate resolution -> confirmed rows written one at a time, in file order ->
 * summary. Rows are imported in order so that a row matching an earlier row in the same file
 * ("Add to row N's customer") can reuse the id row N's own import just created. */
export default function ImportScreen() {
  const workshop = getSessionWorkshop()
  const role = getSessionRole()
  const [step, setStep] = useState<'upload' | 'preview' | 'summary'>('upload')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [prepared, setPrepared] = useState<PreparedRow[]>([])
  const [outcomes, setOutcomes] = useState<ImportRowOutcome[]>([])

  if (!workshop) return <p role="status" aria-live="polite">Loading…</p>

  // CSV import writes customers and vehicles the same way the Customers/Vehicles screens do, so
  // it is restricted to the same three roles; RLS enforces this too, but a mechanic's client
  // should never reach a screen that can only error for them (same pattern as CustomersScreen).
  if (role === 'mechanic') {
    return (
      <section className="auth" aria-labelledby="import-no-access-title">
        <h1 id="import-no-access-title">Not available</h1>
        <p>This screen is not available for your role. Try the <a className="auth-link" href="#/mechanic">mechanic view</a>.</p>
      </section>
    )
  }

  const workshopId = workshop.id
  const countryCode = getSessionCountryCode()

  async function handleFile(file: File) {
    setBusy(true)
    setError(null)
    try {
      const text = await file.text()
      const parsed = parseCsv(text)
      if (parsed.rows.length > MAX_IMPORT_ROWS) {
        setError(`This file has more than ${MAX_IMPORT_ROWS} rows. Split it and import in batches.`)
        setBusy(false)
        return
      }
      const records = rowsToRecords(parsed)
      const results = records.map((r) => validateRow(r))

      const { existing, error: fetchError } = await fetchExistingRecords(getBackend(), workshopId)
      if (fetchError) {
        setError(fetchError)
        setBusy(false)
        return
      }

      // Only an earlier row can be the "original" a later one duplicates (Checkpoint G
      // Chrome-check fix): walk the file top to bottom, checking each ok row only against rows
      // already seen before it, never against rows still to come.
      const seen: InFileRow[] = []
      const matches = new Map<number, Match | null>()
      results.forEach((result, i) => {
        if (!result.ok) return
        matches.set(i, findDuplicate(result.row, existing, seen, countryCode))
        seen.push({ rowNumber: i + 1, row: result.row })
      })

      const preparedRows: PreparedRow[] = results.map((result, i) => ({
        rowNumber: i + 1,
        result,
        match: matches.get(i) ?? null,
        resolution: 'none',
      }))
      setPrepared(preparedRows)
      setStep('preview')
    } catch {
      setError("We couldn't read this file. Make sure it's a CSV exported from the template.")
    } finally {
      setBusy(false)
    }
  }

  function resolveRow(rowNumber: number, resolution: 'skip' | 'link') {
    setPrepared((rows) => rows.map((r) => (r.rowNumber === rowNumber ? { ...r, resolution } : r)))
  }

  async function confirmImport() {
    setBusy(true)
    setError(null)
    const results: ImportRowOutcome[] = []
    // Row number -> the ids its own import produced, so a later row linking to it ("Add to row
    // N's customer") can reuse them without a round trip back to the database.
    const createdByRow = new Map<number, { customerId: string; vehicleId: string }>()

    for (const p of prepared) {
      if (!p.result.ok) {
        results.push({ kind: 'failed', reason: p.result.errors.map((e) => e.message).join(' ') })
        continue
      }
      // Match.field tells us which side was matched: 'phone' is always a customer match;
      // 'plate'/'vin' are always a vehicle match (findDuplicate.ts). "Link to existing"/"Add to
      // row N's customer" only reuses the id on the side that actually matched — the other side
      // is never inserted new for a vehicle match (Checkpoint G Chrome-check fix: importOneRow
      // now writes only service history to the existing vehicle, no customer or vehicle insert).
      const isCustomerMatch = p.match?.field === 'phone'
      const isVehicleMatch = p.match?.field === 'plate' || p.match?.field === 'vin'
      let linkedCustomerId: string | null = null
      let linkedVehicleId: string | null = null
      if (p.resolution === 'link' && p.match) {
        if (p.match.side === 'existing') {
          if (isCustomerMatch) linkedCustomerId = p.match.existingId
          if (isVehicleMatch) linkedVehicleId = p.match.existingId
        } else if (p.match.fileRowNumber !== null) {
          const created = createdByRow.get(p.match.fileRowNumber)
          if (isCustomerMatch) linkedCustomerId = created?.customerId ?? null
          if (isVehicleMatch) linkedVehicleId = created?.vehicleId ?? null
        }
      }
      const outcome = await importOneRow(getBackend(), workshopId, p.result.row, p.resolution === 'none' ? 'none' : p.resolution, linkedCustomerId, linkedVehicleId)
      results.push(outcome)
      if (outcome.kind === 'imported' || outcome.kind === 'imported-service-error') {
        createdByRow.set(p.rowNumber, { customerId: outcome.customerId, vehicleId: outcome.vehicleId })
      }
    }
    setOutcomes(results)
    setBusy(false)
    setStep('summary')
  }

  if (step === 'upload') {
    return (
      <ImportUploadView
        templateHref={csvTemplateDataUrl()}
        busy={busy}
        error={error}
        onFileSelected={(file) => void handleFile(file)}
      />
    )
  }

  if (step === 'preview') {
    return (
      <ImportPreviewView
        rows={prepared.map(toPreviewRow)}
        countryCode={countryCode}
        busy={busy}
        error={error}
        onResolve={resolveRow}
        onConfirm={() => void confirmImport()}
        onCancel={() => setStep('upload')}
      />
    )
  }

  return (
    <ImportSummaryView
      outcomes={outcomes}
      rows={prepared.map((p) => ({ rowNumber: p.rowNumber, fullName: p.result.ok ? p.result.row.fullName : p.result.raw.fullName }))}
      onDone={() => {
        setStep('upload')
        setPrepared([])
        setOutcomes([])
      }}
    />
  )
}

/** The CSV_Template's own text, built once for the download link's `href` (a data: URL, since
 * this is a static SPA with no server-side file to point at). */
export function csvTemplateDataUrl(): string {
  return `data:text/csv;charset=utf-8,${encodeURIComponent(buildCsvTemplate())}`
}

import { CONSENT_COLUMN_NOTE } from '../lib/csvTemplate'
import { toLocalPhoneFormat } from '../lib/display'
import type { FieldError } from '../lib/validateRow'
import type { Match } from '../lib/findDuplicate'
import type { ImportRowOutcome } from '../importRows'

export interface PreviewRowView {
  /** 1-based row number as it appears in the file (excluding the header), for a plain-English
   * reference in the preview and any error message. */
  rowNumber: number
  ok: boolean
  errors: FieldError[]
  fullName: string
  /** Stored E.164, or the file's own raw text when the row failed before it could be normalised
   * (Checkpoint G Chrome-check fix: an error row still shows what was actually typed). */
  phone: string
  isPhoneNormalised: boolean
  plate: string
  vehicleUseAssumed?: boolean
  match: Match | null
  resolution: 'none' | 'skip' | 'link'
}

export interface ImportUploadViewProps {
  templateHref: string
  busy?: boolean
  error?: string | null
  onFileSelected?: (file: File) => void
}

/** The upload step: download the template, choose a file. Parsing happens entirely client-side
 * once a file is chosen (Requirement 9.2); nothing is sent to a server before that. */
export function ImportUploadView({ templateHref, busy, error, onFileSelected }: ImportUploadViewProps) {
  return (
    <section className="auth auth-wide" aria-labelledby="import-title">
      <h1 id="import-title">Import customers and vehicles</h1>
      <p>
        Download the template, fill it in with your workshop's records, then upload it here.
        You can check everything before anything is saved.
      </p>
      <p className="auth-note">{CONSENT_COLUMN_NOTE}</p>
      <a className="app-tap auth-button" download="customer-import-template.csv" href={templateHref} id="import-template-link" data-testid="import-template-link">
        Download the CSV template
      </a>
      <div className="auth-field">
        <label htmlFor="import-file">Choose a CSV file</label>
        <input
          id="import-file" name="file" type="file" accept=".csv,text/csv"
          disabled={busy}
          onChange={(e) => {
            const file = e.target.files?.[0]
            if (file) onFileSelected?.(file)
          }}
        />
      </div>
      {busy && <p role="status" aria-live="polite">Reading your file…</p>}
      {error && <p className="auth-error" role="alert">{error}</p>}
    </section>
  )
}

export interface ImportPreviewViewProps {
  rows: PreviewRowView[]
  /** The workshop's own country, so a successfully normalised phone number is shown in its
   * familiar local format (Checkpoint G Chrome-check fix), the same as every other screen. An
   * error row's own raw, un-normalised text is shown as typed regardless of this setting. */
  countryCode?: string
  busy?: boolean
  error?: string | null
  onResolve?: (rowNumber: number, resolution: 'skip' | 'link') => void
  onConfirm?: () => void
  onCancel?: () => void
}

function displayPhone(row: PreviewRowView, countryCode: string): string {
  if (!row.phone) return '—'
  return row.isPhoneNormalised ? toLocalPhoneFormat(row.phone, countryCode) : row.phone
}

/** The resolution buttons' labels depend on which side the match is against: a match against an
 * existing record always offers "Link to existing"; a match against an earlier file row offers
 * "Add to row N's customer" only for a phone match (the clearest case — the same person, a
 * second vehicle), and "Link to existing" for a plate/VIN match once that row is itself imported. */
function linkLabel(match: Match): string {
  if (match.side === 'existing') return 'Link to existing'
  if (match.field === 'phone') return `Add to row ${match.fileRowNumber}'s customer`
  return 'Link to existing'
}

/** Lists every CSV_Row with its validation result and Duplicate_Match status, before any write
 * happens (Requirement 9.8, 10.2). Import is blocked while any flagged row is still unresolved. */
export function ImportPreviewView({ rows, countryCode = 'NG', busy, error, onResolve, onConfirm, onCancel }: ImportPreviewViewProps) {
  const errorRows = rows.filter((r) => !r.ok)
  const unresolved = rows.filter((r) => r.ok && r.match && r.resolution === 'none')
  const readyCount = rows.filter((r) => r.ok && (!r.match || r.resolution !== 'none')).length - unresolved.length
  const canConfirm = unresolved.length === 0 && errorRows.length < rows.length

  return (
    <section className="auth auth-wide" aria-labelledby="import-preview-title">
      <h1 id="import-preview-title">Check your file before importing</h1>
      <p data-testid="import-preview-summary">
        {rows.length} row{rows.length === 1 ? '' : 's'} found. {errorRows.length} with errors, {rows.filter((r) => r.match).length} possible duplicate(s).
      </p>
      <table className="import-table">
        <thead>
          <tr>
            <th scope="col">Row</th>
            <th scope="col">Customer</th>
            <th scope="col">Phone</th>
            <th scope="col">Plate</th>
            <th scope="col">Status</th>
            <th scope="col">Action</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.rowNumber} data-testid={`import-row-${r.rowNumber}`}>
              <td>{r.rowNumber}</td>
              <td>{r.fullName || '—'}</td>
              <td>{displayPhone(r, countryCode)}</td>
              <td>{r.plate || '—'}</td>
              <td>
                {!r.ok && (
                  <span className="import-status import-status--error">
                    {r.errors.map((e) => e.message).join(' ')}
                  </span>
                )}
                {r.ok && r.match && (
                  <>
                    <span className="import-status import-status--duplicate" data-testid={`import-duplicate-${r.rowNumber}`}>
                      {r.match.label}
                    </span>
                    {r.match.differentPhoneFromOwner && (
                      <p className="import-status import-status--note" data-testid={`import-different-phone-${r.rowNumber}`}>
                        Different phone from the current owner. Check before linking.
                      </p>
                    )}
                  </>
                )}
                {r.ok && !r.match && r.vehicleUseAssumed && (
                  <span className="import-status import-status--note">Assumed private</span>
                )}
                {r.ok && !r.match && !r.vehicleUseAssumed && (
                  <span className="import-status import-status--ok">Ready</span>
                )}
              </td>
              <td>
                {r.ok && r.match && (
                  <div style={{ display: 'flex', gap: 'var(--space-2)' }}>
                    <button
                      type="button" className="app-tap auth-button"
                      aria-pressed={r.resolution === 'skip'}
                      onClick={() => onResolve?.(r.rowNumber, 'skip')}
                    >
                      Skip
                    </button>
                    <button
                      type="button" className="app-tap auth-button"
                      aria-pressed={r.resolution === 'link'}
                      onClick={() => onResolve?.(r.rowNumber, 'link')}
                    >
                      {linkLabel(r.match)}
                    </button>
                  </div>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {unresolved.length > 0 && (
        <p className="auth-note" role="status">
          {unresolved.length} row{unresolved.length === 1 ? '' : 's'} still need{unresolved.length === 1 ? 's' : ''} "Skip" or "{unresolved.length === 1 ? linkLabel(unresolved[0].match!) : 'Link to existing'}" before you can import.
        </p>
      )}
      {error && <p className="auth-error" role="alert">{error}</p>}
      <button type="button" className="app-tap auth-button auth-button--primary" disabled={busy || !canConfirm} onClick={onConfirm}>
        {busy ? 'Importing…' : `Import ${readyCount >= 0 ? readyCount : ''} row${readyCount === 1 ? '' : 's'}`}
      </button>
      <button type="button" className="app-tap auth-button" disabled={busy} onClick={onCancel}>
        Cancel
      </button>
    </section>
  )
}

export interface ImportSummaryViewProps {
  outcomes: ImportRowOutcome[]
  /** Which row each outcome came from, by position, so the summary can name the row number and
   * customer for every skipped or failed row (Checkpoint G Chrome-check fix) — never only a
   * count. */
  rows: Pick<PreviewRowView, 'rowNumber' | 'fullName'>[]
  onDone?: () => void
}

function describeRow(outcome: ImportRowOutcome, row: Pick<PreviewRowView, 'rowNumber' | 'fullName'>): string {
  const who = row.fullName || `row ${row.rowNumber}`
  if (outcome.kind === 'skipped') return `Row ${row.rowNumber} (${who}): skipped`
  if (outcome.kind === 'failed') return `Row ${row.rowNumber} (${who}): ${outcome.reason}`
  return ''
}

/** Reports counts of rows imported, skipped and in error (Requirement 10.5), in plain words with
 * five outcomes: Imported / Imported, service history not saved / Linked to existing vehicle /
 * Skipped / Failed. Every skipped or failed row is also listed by row number, customer name and
 * reason. */
export function ImportSummaryView({ outcomes, rows, onDone }: ImportSummaryViewProps) {
  const imported = outcomes.filter((o) => o.kind === 'imported').length
  const importedServiceError = outcomes
    .map((o, i) => ({ o, i }))
    .filter((x): x is { o: Extract<ImportRowOutcome, { kind: 'imported-service-error' }>; i: number } => x.o.kind === 'imported-service-error')
  const linkedToVehicle = outcomes.filter((o) => o.kind === 'linked-to-vehicle').length
  const skippedRows = outcomes
    .map((o, i) => ({ o, i }))
    .filter((x) => x.o.kind === 'skipped')
  const failedRows = outcomes
    .map((o, i) => ({ o, i }))
    .filter((x): x is { o: Extract<ImportRowOutcome, { kind: 'failed' }>; i: number } => x.o.kind === 'failed')

  return (
    <section className="auth auth-wide" aria-labelledby="import-summary-title">
      <h1 id="import-summary-title">Import finished</h1>
      <ul className="auth-form" style={{ listStyle: 'none', padding: 0, margin: 0 }} data-testid="import-summary-list">
        <li>Imported: {imported}</li>
        <li>
          Imported, service history not saved: {importedServiceError.length}
          {importedServiceError.length > 0 && (
            <ul>
              {importedServiceError.map(({ o, i }) => (
                <li key={i}>{describeRow(o, rows[i]) || `Row ${rows[i].rowNumber} (${rows[i].fullName || 'unnamed'}): ${o.reason}`}</li>
              ))}
            </ul>
          )}
        </li>
        <li>Linked to existing vehicle: {linkedToVehicle}</li>
        <li>
          Skipped: {skippedRows.length}
          {skippedRows.length > 0 && (
            <ul>
              {skippedRows.map(({ o, i }) => (
                <li key={i}>{describeRow(o, rows[i])}</li>
              ))}
            </ul>
          )}
        </li>
        <li>
          Failed: {failedRows.length}
          {failedRows.length > 0 && (
            <ul>
              {failedRows.map(({ o, i }) => (
                <li key={i}>{describeRow(o, rows[i])}</li>
              ))}
            </ul>
          )}
        </li>
      </ul>
      <button type="button" className="app-tap auth-button auth-button--primary" onClick={onDone}>
        Done
      </button>
    </section>
  )
}

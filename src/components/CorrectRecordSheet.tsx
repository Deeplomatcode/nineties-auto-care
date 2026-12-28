// Correction sheet (service-passport task 15; Requirements 13.2 to 13.4, 13.18 to 13.20): a labelled dialog
// that asks for a reason of 3 to 200 characters and then either the corrected service details or a
// withdrawal of the record. CorrectRecordSheetView draws every state from plain props so it can be
// rendered and tested without a backend; CorrectRecordSheet holds the state and calls
// correct_service_record. Built like VoidReadingSheet.
import { useEffect, useRef, useState } from 'react'
import { formatDisplayDate } from '../lib/display'
import {
  CORRECTION_OFFLINE_REASON, correctServiceRecord, detailsFromRecord,
  type CorrectionDetails, type CorrectionOutcome, type CorrectionRequest,
} from '../lib/correction'
import { VOID_REASON_MAX } from '../lib/readings'
import type { ServiceHistoryRow, ServiceRecordClient } from '../serviceRecords'

export const CORRECT_TITLE = 'Correct this record'
export const CORRECT_REASON_LABEL = 'Reason'
export const CORRECT_MODE_LEGEND = 'What do you want to do?'
export const CORRECT_REPLACE_LABEL = 'Enter the corrected details'
export const CORRECT_WITHDRAW_LABEL = 'Withdraw this record'
export const CORRECT_CONFIRM_LABEL = 'Save correction'
export const CORRECT_WITHDRAW_CONFIRM_LABEL = 'Withdraw record'
export const CORRECT_CANCEL_LABEL = 'Cancel'
export const CORRECT_SAVING_TEXT = 'Saving\u2026'
export const CORRECT_KEEP_NOTE = 'The old record stays in the service history, marked Corrected. A correction cannot be undone.'
export const CORRECT_WITHDRAW_NOTE = 'The record stays in the service history, marked Corrected. Nothing replaces it.'

export const FIELD_SERVICE_TYPE = 'Type of service'
export const FIELD_DATE = 'Date of service'
export const FIELD_MILEAGE = 'Mileage at service (km)'
export const FIELD_MILEAGE_INTERVAL = 'Next service after (km)'
export const FIELD_INTERVAL_DAYS = 'Next service after (days)'

export type CorrectionMode = 'replace' | 'withdraw'

/** What is being corrected, for example "Oil change on 14 Dec 2026". */
export function recordText(row: Pick<ServiceHistoryRow, 'service_type' | 'last_service_date'>): string {
  return `${row.service_type ?? 'Service'} on ${formatDisplayDate(row.last_service_date)}`
}

export interface CorrectRecordSheetViewProps {
  recordText: string
  mode: CorrectionMode
  onMode?: (mode: CorrectionMode) => void
  details: CorrectionDetails
  onDetails?: (next: CorrectionDetails) => void
  reason: string
  onReason?: (text: string) => void
  /** The refusal for the form, or a failure from saving, in plain words. */
  error?: string | null
  busy?: boolean
  offline: boolean
  onSubmit?: () => void
  onClose?: () => void
}

export function CorrectRecordSheetView(props: CorrectRecordSheetViewProps) {
  const titleRef = useRef<HTMLHeadingElement>(null)
  useEffect(() => titleRef.current?.focus(), [])
  const errorId = 'correct-error'
  const hintId = 'correct-reason-hint'
  const offlineId = 'correct-offline-reason'
  const withdraw = props.mode === 'withdraw'
  const d = props.details
  const set = (k: keyof CorrectionDetails) => (e: React.ChangeEvent<HTMLInputElement>) =>
    props.onDetails?.({ ...d, [k]: e.target.value })
  return (
    <div className="reading-sheet-layer">
      <div className="reading-sheet-backdrop" aria-hidden="true" onClick={props.onClose} />
      <div
        className="reading-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="correct-title"
        onKeyDown={(e) => {
          if (e.key === 'Escape') props.onClose?.()
        }}
      >
        <h2 className="reading-sheet__title" id="correct-title" tabIndex={-1} ref={titleRef}>{CORRECT_TITLE}</h2>
        <p className="reading-sheet__reading">{props.recordText}</p>
        <form
          className="reading-sheet__form"
          noValidate
          onSubmit={(e) => {
            e.preventDefault()
            props.onSubmit?.()
          }}
        >
          <label className="reading-sheet__label" htmlFor="correct-reason">{CORRECT_REASON_LABEL}</label>
          <textarea
            id="correct-reason"
            className="reading-sheet__input"
            rows={3}
            value={props.reason}
            disabled={props.busy}
            onChange={(e) => props.onReason?.(e.target.value)}
            aria-describedby={[hintId, props.error ? errorId : null].filter(Boolean).join(' ')}
            aria-invalid={props.error ? true : undefined}
          />
          <p id={hintId} className="reading-sheet__hint">3 to {VOID_REASON_MAX} characters. {CORRECT_KEEP_NOTE}</p>
          <fieldset className="correct-sheet__choices" disabled={props.busy}>
            <legend className="reading-sheet__label">{CORRECT_MODE_LEGEND}</legend>
            <label className="correct-sheet__choice">
              <input type="radio" name="correct-mode" value="replace" checked={!withdraw} onChange={() => props.onMode?.('replace')} />
              {CORRECT_REPLACE_LABEL}
            </label>
            <label className="correct-sheet__choice">
              <input type="radio" name="correct-mode" value="withdraw" checked={withdraw} onChange={() => props.onMode?.('withdraw')} />
              {CORRECT_WITHDRAW_LABEL}
            </label>
          </fieldset>
          {withdraw ? (
            <p className="reading-sheet__hint">{CORRECT_WITHDRAW_NOTE}</p>
          ) : (
            <>
              <label className="reading-sheet__label" htmlFor="correct-service-type">{FIELD_SERVICE_TYPE}</label>
              <input id="correct-service-type" className="reading-sheet__input" type="text" value={d.serviceType} disabled={props.busy} onChange={set('serviceType')} />
              <label className="reading-sheet__label" htmlFor="correct-date">{FIELD_DATE}</label>
              <input id="correct-date" className="reading-sheet__input" type="date" value={d.lastServiceDate} disabled={props.busy} onChange={set('lastServiceDate')} />
              <label className="reading-sheet__label" htmlFor="correct-mileage">{FIELD_MILEAGE}</label>
              <input id="correct-mileage" className="reading-sheet__input" type="number" inputMode="numeric" value={d.lastServiceMileage} disabled={props.busy} onChange={set('lastServiceMileage')} />
              <label className="reading-sheet__label" htmlFor="correct-mileage-interval">{FIELD_MILEAGE_INTERVAL}</label>
              <input id="correct-mileage-interval" className="reading-sheet__input" type="number" inputMode="numeric" value={d.mileageInterval} disabled={props.busy} onChange={set('mileageInterval')} />
              <label className="reading-sheet__label" htmlFor="correct-interval-days">{FIELD_INTERVAL_DAYS}</label>
              <input id="correct-interval-days" className="reading-sheet__input" type="number" inputMode="numeric" value={d.serviceIntervalDays} disabled={props.busy} onChange={set('serviceIntervalDays')} />
            </>
          )}
          {props.error && <p id={errorId} className="reading-sheet__error" role="alert">{props.error}</p>}
          {props.offline && <p id={offlineId} className="reading-sheet__reason" role="status">{CORRECTION_OFFLINE_REASON}</p>}
          <div className="reading-sheet__actions">
            <button
              type="submit"
              className="app-tap auth-button auth-button--primary"
              disabled={props.busy || props.offline}
              aria-describedby={props.offline ? offlineId : undefined}
            >
              {props.busy ? CORRECT_SAVING_TEXT : withdraw ? CORRECT_WITHDRAW_CONFIRM_LABEL : CORRECT_CONFIRM_LABEL}
            </button>
            <button type="button" className="app-tap auth-button" onClick={props.onClose}>{CORRECT_CANCEL_LABEL}</button>
          </div>
        </form>
      </div>
    </div>
  )
}

export interface CorrectRecordSheetProps {
  row: ServiceHistoryRow
  client: Pick<ServiceRecordClient, 'rpc'>
  online: boolean
  /** Called after a correction has saved. */
  onCorrected: () => void
  onClose: () => void
  /** Replaceable in tests; the default calls correct_service_record. */
  correct?: (client: Pick<ServiceRecordClient, 'rpc'>, req: CorrectionRequest) => Promise<CorrectionOutcome>
}

export default function CorrectRecordSheet(props: CorrectRecordSheetProps) {
  const { row, client, online, correct = correctServiceRecord } = props
  const [mode, setMode] = useState<CorrectionMode>('replace')
  const [details, setDetails] = useState<CorrectionDetails>(() => detailsFromRecord(row))
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const submit = async () => {
    if (!online || busy) return
    setError(null)
    setBusy(true)
    const res = await correct(client, { recordId: row.id, reason, withdraw: mode === 'withdraw', details })
    if (!res.ok) {
      setError(res.message)
      setBusy(false)
      return
    }
    props.onCorrected()
  }
  return (
    <CorrectRecordSheetView
      recordText={recordText(row)}
      mode={mode}
      onMode={(m) => {
        setMode(m)
        setError(null)
      }}
      details={details}
      onDetails={(d) => {
        setDetails(d)
        setError(null)
      }}
      reason={reason}
      onReason={(t) => {
        setReason(t)
        setError(null)
      }}
      error={error}
      busy={busy}
      offline={!online}
      onSubmit={() => void submit()}
      onClose={props.onClose}
    />
  )
}

// Void sheet (reply-capture-ai, Requirements 12.2, 12.3, 15.5, 15.8): a labelled dialog that asks for a
// reason of 3 to 200 characters before a reading is voided. VoidReadingSheetView draws every state from
// plain props so it can be rendered and tested without a backend; the history list holds the state.
import { useEffect, useRef } from 'react'
import { VOID_REASON_MAX } from '../lib/readings'

export const VOID_TITLE = 'Void this reading'
export const VOID_REASON_LABEL = 'Reason'
export const VOID_CONFIRM_LABEL = 'Void this reading'
export const VOID_CANCEL_LABEL = 'Cancel'
export const VOID_OFFLINE_REASON = "You're offline."
export const VOID_SAVING_TEXT = 'Saving\u2026'
export const VOID_KEEP_NOTE = 'The reading stays in the list, marked Voided.'

export interface VoidReadingSheetViewProps {
  /** What is being voided, for example "61,200 km on 14 Dec 2026". */
  readingText: string
  reason: string
  onReason?: (text: string) => void
  /** The refusal for the reason box, or a failure from saving, in plain words. */
  error?: string | null
  busy?: boolean
  offline: boolean
  onSubmit?: () => void
  onClose?: () => void
}

export function VoidReadingSheetView(props: VoidReadingSheetViewProps) {
  const titleRef = useRef<HTMLHeadingElement>(null)
  useEffect(() => titleRef.current?.focus(), [])
  const errorId = 'void-reason-error'
  const hintId = 'void-reason-hint'
  const offlineId = 'void-offline-reason'
  return (
    <div className="reading-sheet-layer">
      <div className="reading-sheet-backdrop" aria-hidden="true" onClick={props.onClose} />
      <div
        className="reading-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="void-title"
        onKeyDown={(e) => {
          if (e.key === 'Escape') props.onClose?.()
        }}
      >
        <h2 className="reading-sheet__title" id="void-title" tabIndex={-1} ref={titleRef}>{VOID_TITLE}</h2>
        <p className="reading-sheet__reading">{props.readingText}</p>
        <form
          className="reading-sheet__form"
          noValidate
          onSubmit={(e) => {
            e.preventDefault()
            props.onSubmit?.()
          }}
        >
          <label className="reading-sheet__label" htmlFor="void-reason">{VOID_REASON_LABEL}</label>
          <textarea
            id="void-reason"
            className="reading-sheet__input"
            rows={3}
            value={props.reason}
            disabled={props.busy}
            onChange={(e) => props.onReason?.(e.target.value)}
            aria-describedby={[hintId, props.error ? errorId : null].filter(Boolean).join(' ')}
            aria-invalid={props.error ? true : undefined}
          />
          <p id={hintId} className="reading-sheet__hint">3 to {VOID_REASON_MAX} characters. {VOID_KEEP_NOTE}</p>
          {props.error && <p id={errorId} className="reading-sheet__error" role="alert">{props.error}</p>}
          {props.offline && <p id={offlineId} className="reading-sheet__reason" role="status">{VOID_OFFLINE_REASON}</p>}
          <div className="reading-sheet__actions">
            <button
              type="submit"
              className="app-tap auth-button auth-button--primary"
              disabled={props.busy || props.offline}
              aria-describedby={props.offline ? offlineId : undefined}
            >
              {props.busy ? VOID_SAVING_TEXT : VOID_CONFIRM_LABEL}
            </button>
            <button type="button" className="app-tap auth-button" onClick={props.onClose}>{VOID_CANCEL_LABEL}</button>
          </div>
        </form>
      </div>
    </div>
  )
}

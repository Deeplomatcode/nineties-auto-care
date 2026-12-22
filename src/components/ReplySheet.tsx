// Reply sheet (reply-capture-ai, Requirements 1, 5.11, 8, 10.8-10.10, 11.8, 11.9, 11.13, 15): a
// labelled bottom dialog where staff paste a customer's reply, sort it, check the AI's suggestion in
// the Why panel (or pick a Category themselves) and confirm. ReplySheetView draws every state from
// plain props, so each can be rendered and tested without a backend. ReplySheet (the default export)
// holds the state and runs the saves through src/replies.ts, which refuses a mechanic before any
// request is made.
import { useEffect, useRef, useState } from 'react'
import { charsLeft } from '../lib/replyInput'
import { categoryLabel, type ReplyCategory } from '../lib/replyUi'
import type { QueueRow, ReplyRow } from '../lib/pitWall'
import {
  captureReply, confirmReply, sortReply, type MileageOutcome, type ReplyClient,
} from '../replies'
import type { WorkshopRole } from '../workshops'
import WhyPanel, {
  confirmTap, initialChoice, initialMileageText, parseMileageField, type WhyResult,
} from './WhyPanel'

export const ADD_REPLY_LABEL = "Add customer's reply"
export const REPLY_BOX_LABEL = "Customer's reply"
export const SORT_LABEL = 'Sort this reply'
export const CANCEL_LABEL = 'Cancel'
export const CLOSE_LABEL = 'Close'
export const READING_TEXT = 'Reading the reply\u2026'
export const SAVING_TEXT = 'Saving\u2026'
export const SHEET_OFFLINE_REASON = "You're offline."
export const REVIEW_TITLE = 'Sort this reply'
export const REPLY_FROM_LABEL = 'What the customer wrote'

export const sortedAs = (category: ReplyCategory) => `Reply sorted as: ${categoryLabel(category)}.`

export type SheetPhase = 'compose' | 'storing' | 'sorting' | 'review' | 'saving' | 'done'

/** What the sheet says after a decision is saved, and whether the Book_Sheet opens next
 * (Requirements 8.4, 8.17, 11.8, 11.9, 11.13). */
export function afterConfirm(category: ReplyCategory, mileage: MileageOutcome): { lines: string[]; openBook: boolean } {
  const lines = [sortedAs(category)]
  if (mileage.kind === 'saved') lines.push(mileage.message)
  if (mileage.kind === 'refused') lines.push(mileage.note, mileage.message)
  return { lines, openBook: category === 'book' }
}

/** The characters-left line under the Reply_Box (Requirement 1.5). */
export function counterText(text: string): string {
  const left = charsLeft(text)
  return left >= 0 ? `${left} characters left` : `${-left} characters over the limit`
}

export interface ReplySheetViewProps {
  row: Pick<QueueRow, 'customerName' | 'vehicleLabel' | 'plate'>
  phase: SheetPhase
  offline: boolean
  text: string
  onText?: (text: string) => void
  /** A refusal or failure while storing the reply, in plain words. */
  error?: string | null
  /** The stored reply, shown while the user checks the suggestion. */
  storedText?: string | null
  /** The AI's validated result, or null for the Manual_Picker. */
  result: WhyResult | null
  /** The message above the Manual_Picker when the AI could not be used. */
  notice?: string | null
  selected?: ReplyCategory | null
  onSelect?: (category: ReplyCategory) => void
  mileage: string
  onMileage?: (text: string) => void
  mileageError?: string | null
  stopArmed?: boolean
  confirmError?: string | null
  /** What was saved, shown once the decision is in (phase "done"). */
  doneMessages?: readonly string[]
  onSort?: () => void
  onConfirm?: () => void
  onClose?: () => void
}

export function ReplySheetView(props: ReplySheetViewProps) {
  const { phase, offline, row } = props
  const titleRef = useRef<HTMLHeadingElement>(null)
  useEffect(() => titleRef.current?.focus(), [])
  const working = phase === 'storing' || phase === 'sorting'
  const showOfflineReason = offline && phase === 'compose'
  const live =
    working ? READING_TEXT : phase === 'saving' ? SAVING_TEXT : phase === 'done' ? (props.doneMessages?.[0] ?? '') : ''
  const errorId = 'pw-reply-error'
  const counterId = 'pw-reply-counter'
  const offlineId = 'pw-reply-offline'
  const describedBy = [props.text.length > 0 ? counterId : null, props.error ? errorId : null].filter(Boolean).join(' ') || undefined
  return (
    <div className="pw-sheet-layer">
      <div className="pw-sheet-backdrop" aria-hidden="true" onClick={props.onClose} />
      <div
        className="pw-sheet pw-reply-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="pw-reply-title"
        onKeyDown={(e) => {
          if (e.key === 'Escape') props.onClose?.()
        }}
      >
        <h2 className="pw-h2" id="pw-reply-title" tabIndex={-1} ref={titleRef}>
          {phase === 'compose' || working ? ADD_REPLY_LABEL : REVIEW_TITLE}
        </h2>
        <p className="pw-sheet__to">{row.customerName} {'\u00b7'} {row.vehicleLabel} {row.plate}</p>
        <p className="pw-sheet__status" role="status" aria-live="polite">{live}</p>

        {(phase === 'compose' || working) && (
          <form
            className="pw-sheet__form"
            onSubmit={(e) => {
              e.preventDefault()
              props.onSort?.()
            }}
          >
            <label className="pw-field" htmlFor="pw-reply-box">
              <span className="pw-field__label">{REPLY_BOX_LABEL}</span>
            </label>
            <textarea
              id="pw-reply-box"
              className="pw-input pw-reply-box"
              rows={6}
              value={props.text}
              disabled={working}
              onChange={(e) => props.onText?.(e.target.value)}
              aria-describedby={describedBy}
              aria-invalid={props.error ? true : undefined}
            />
            {props.text.length > 0 && <p id={counterId} className="pw-reply-counter">{counterText(props.text)}</p>}
            {props.error && <p id={errorId} className="pw-sheet__error" role="alert">{props.error}</p>}
            {showOfflineReason && <p id={offlineId} className="pw-sheet__reason" role="status">{SHEET_OFFLINE_REASON}</p>}
            <div className="pw-sheet__actions">
              <button
                type="submit"
                className="pw-action pw-action--primary"
                disabled={working || offline}
                aria-describedby={offline ? offlineId : undefined}
              >
                {working ? READING_TEXT : SORT_LABEL}
              </button>
              <button type="button" className="pw-action" onClick={props.onClose}>{CANCEL_LABEL}</button>
            </div>
          </form>
        )}

        {(phase === 'review' || phase === 'saving') && (
          <>
            {props.storedText && (
              <div className="pw-reply-stored">
                <p className="pw-field__label">{REPLY_FROM_LABEL}</p>
                <p className="pw-sheet__message">{props.storedText}</p>
              </div>
            )}
            <WhyPanel
              result={props.result}
              notice={props.notice}
              selected={props.selected}
              onSelect={props.onSelect}
              mileage={props.mileage}
              onMileage={props.onMileage}
              mileageError={props.mileageError}
              stopArmed={props.stopArmed}
              busy={phase === 'saving'}
              offline={offline}
              error={props.confirmError}
              onConfirm={props.onConfirm}
            />
            <div className="pw-sheet__actions">
              <button type="button" className="pw-action" onClick={props.onClose}>{CLOSE_LABEL}</button>
            </div>
          </>
        )}

        {phase === 'done' && (
          <>
            <ul className="pw-reply-done">
              {(props.doneMessages ?? []).map((m, i) => (
                <li key={i} className="pw-reply-done__line">{m}</li>
              ))}
            </ul>
            <div className="pw-sheet__actions">
              <button type="button" className="pw-action pw-action--primary" onClick={props.onClose}>{CLOSE_LABEL}</button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}

/** An AI result read from a stored reply row, or null when the row has none. */
export function storedResult(reply: ReplyRow): WhyResult | null {
  if (!reply.ai_category) return null
  const confidence = Number(reply.ai_confidence)
  if (reply.ai_confidence === null || !Number.isFinite(confidence)) return null
  return { category: reply.ai_category, confidence, key_words: reply.ai_key_words ?? [] }
}

export interface ReplySheetProps {
  row: QueueRow
  workshopId: string
  role: WorkshopRole | null
  client: ReplyClient
  offline: boolean
  /** A stored reply that is not sorted yet; the sheet opens on its Why panel. */
  existing?: ReplyRow | null
  /** Tells the screen to read the queue again, because something was saved. */
  onChanged?: () => void
  /** A polite announcement for the screen's live region. */
  onAnnounce?: (message: string) => void
  /** The decision was `book`: the screen closes this sheet and opens the Book_Sheet. */
  onBook?: (row: QueueRow) => void
  onClose?: () => void
}

export default function ReplySheet(props: ReplySheetProps) {
  const { row, existing } = props
  const existingResult = existing ? storedResult(existing) : null
  const [phase, setPhase] = useState<SheetPhase>(existing ? 'review' : 'compose')
  const [text, setText] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [replyId, setReplyId] = useState<string | null>(existing?.id ?? null)
  const [storedText, setStoredText] = useState<string | null>(existing?.reply_text ?? null)
  const [result, setResult] = useState<WhyResult | null>(existingResult)
  const [notice, setNotice] = useState<string | null>(null)
  const [selected, setSelected] = useState<ReplyCategory | null | undefined>(undefined)
  const [mileage, setMileage] = useState(initialMileageText(existing?.ai_extracted_mileage))
  const [mileageError, setMileageError] = useState<string | null>(null)
  const [stopArmed, setStopArmed] = useState(false)
  const [confirmError, setConfirmError] = useState<string | null>(null)
  const [doneMessages, setDoneMessages] = useState<string[]>([])
  const changed = useRef(false)

  const close = () => {
    if (changed.current) props.onChanged?.()
    props.onClose?.()
  }

  const sort = async () => {
    if (props.offline) return
    setError(null)
    setPhase('storing')
    const stored = await captureReply(props.client, props.role, {
      workshopId: props.workshopId, reminderId: row.leadReminderId, text, method: 'paste',
    })
    if (!stored.ok) {
      setError(stored.message)
      setPhase('compose')
      return
    }
    changed.current = true
    setReplyId(stored.replyId)
    setStoredText(text)
    setPhase('sorting')
    const out = await sortReply(props.client, props.role, stored.replyId)
    if (out.kind === 'sorted') {
      setResult({ category: out.result.category, confidence: out.result.confidence, key_words: out.result.key_words })
      setMileage(initialMileageText(out.result.mileage_km))
      setNotice(null)
    } else {
      setResult(null)
      setNotice(out.message)
    }
    setPhase('review')
  }

  const chosen = selected === undefined ? initialChoice(result) : selected

  const confirm = async () => {
    if (props.offline || !replyId || chosen === null) return
    const field = parseMileageField(mileage)
    if (!field.ok) {
      setMileageError(field.message)
      return
    }
    setMileageError(null)
    const tap = confirmTap(chosen, stopArmed)
    setStopArmed(tap.armed)
    if (!tap.fire) return
    setConfirmError(null)
    setPhase('saving')
    const res = await confirmReply(props.client, props.role, replyId, chosen, field.km)
    if (!res.ok) {
      setConfirmError(res.message)
      setPhase('review')
      return
    }
    changed.current = true
    const { lines, openBook } = afterConfirm(chosen, res.mileage)
    props.onAnnounce?.(lines[0])
    if (openBook) {
      props.onChanged?.()
      props.onBook?.(row)
      return
    }
    setDoneMessages(lines)
    setPhase('done')
  }

  return (
    <ReplySheetView
      row={row}
      phase={phase}
      offline={props.offline}
      text={text}
      onText={(t) => {
        setText(t)
        setError(null)
      }}
      error={error}
      storedText={storedText}
      result={result}
      notice={notice}
      selected={selected}
      onSelect={(c) => {
        setSelected(c)
        setStopArmed(false)
        setConfirmError(null)
      }}
      mileage={mileage}
      onMileage={(m) => {
        setMileage(m)
        setMileageError(null)
      }}
      mileageError={mileageError}
      stopArmed={stopArmed}
      confirmError={confirmError}
      doneMessages={doneMessages}
      onSort={() => void sort()}
      onConfirm={() => void confirm()}
      onClose={close}
    />
  )
}

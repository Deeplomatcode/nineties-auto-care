// "Why the AI decided" panel (reply-capture-ai, Requirements 4.5-4.7, 6.13, 7, 8.3, 8.5, 15.5, 15.12).
// It also serves as the Manual_Picker: with no AI result it shows the same five choices, the mileage
// field and "Confirm", without the AI block. Presentation only; ReplySheet holds the state and saves.
//
// Everything the AI supplied (the Key_Words) is drawn as plain React text, which React escapes. No
// raw-markup property is used anywhere in this file (Requirement 6.13).
import { CATEGORIES, categoryLabel, suggestedCategory, type ReplyCategory } from '../lib/replyUi'
import { MAX_READING_KM, readingMessage } from '../lib/readings'
import { CategoryIcon } from './icons'

export const WHY_HEADING = 'Why the AI decided'
export const AI_ONLY_SUGGESTS = 'The AI only suggests. You decide what the customer meant.'
export const NOT_SURE_TEXT = "AI isn't sure"
export const NO_KEY_WORDS = 'No clear words picked out.'
export const CHOOSE_PROMPT = 'Choose what the customer meant.'
export const MILEAGE_LABEL = 'Mileage from reply (km)'
export const MILEAGE_HINT = 'Leave this empty if the customer gave no mileage.'
export const MILEAGE_NOT_A_NUMBER = 'Write the mileage as a whole number of km, for example 48000.'
export const CONFIRM_LABEL = 'Confirm'
export const STOP_CONFIRM_LABEL = 'Tap again to stop all messages to this customer'
export const WHY_OFFLINE_REASON = "You're offline."
export const KEY_WORDS_LABEL = 'Words the AI relied on'
export const CHOICE_GROUP_LABEL = 'What did the customer mean?'

export interface WhyResult {
  category: ReplyCategory
  confidence: number
  key_words: readonly string[]
}

/** "82%": the confidence as a whole-number percentage. */
export function confidencePercent(confidence: number): string {
  return `${Math.round(confidence * 100)}%`
}

/** The choice that starts selected: the AI's Category at 0.6 and above, nothing below it, nothing
 * for the Manual_Picker (Requirements 7.3, 7.4). */
export function initialChoice(result: WhyResult | null): ReplyCategory | null {
  return result ? suggestedCategory(result) : null
}

/** The mileage box text to start from: the AI's figure when it gave one, otherwise empty. */
export function initialMileageText(aiKm: number | null | undefined): string {
  return typeof aiKm === 'number' && Number.isInteger(aiKm) ? String(aiKm) : ''
}

export type MileageField = { ok: true; km: number | null } | { ok: false; message: string }

/** Reads the mileage box. Empty means no reading (Requirement 11.2). Commas and spaces are allowed
 * as digit separators; anything else that is not a whole number is refused in plain words. */
export function parseMileageField(text: string): MileageField {
  const compact = text.replace(/[,\s]/g, '')
  if (compact === '') return { ok: true, km: null }
  if (!/^\d+$/.test(compact)) return { ok: false, message: MILEAGE_NOT_A_NUMBER }
  const km = Number(compact)
  if (km < 1 || km > MAX_READING_KM) return { ok: false, message: readingMessage({ ok: false, code: 'reading_out_of_range' }) }
  return { ok: true, km }
}

/** Requirement 8.5: a `stop` decision needs a second tap. The first tap arms it, the second fires.
 * Any other Category fires at once. */
export function confirmTap(category: ReplyCategory, armed: boolean): { armed: boolean; fire: boolean } {
  if (category !== 'stop') return { armed: false, fire: true }
  return armed ? { armed: false, fire: true } : { armed: true, fire: false }
}

export interface WhyPanelProps {
  /** The AI's validated result, or null for the Manual_Picker. */
  result: WhyResult | null
  /** A short message above the choices when the AI could not be used (Requirements 5.11, 10.8). */
  notice?: string | null
  /** The chosen Category. Leave undefined to start from the suggestion rule. */
  selected?: ReplyCategory | null
  onSelect?: (category: ReplyCategory) => void
  mileage: string
  onMileage?: (text: string) => void
  mileageError?: string | null
  /** True after the first tap on a `stop` decision. */
  stopArmed?: boolean
  busy?: boolean
  offline: boolean
  /** A failed save, in plain words. */
  error?: string | null
  onConfirm?: () => void
}

export default function WhyPanel(props: WhyPanelProps) {
  const { result, notice, offline } = props
  const chosen = props.selected === undefined ? initialChoice(result) : props.selected
  const unsure = result !== null && suggestedCategory(result) === null
  const armed = Boolean(props.stopArmed) && chosen === 'stop'
  const confirmDisabled = chosen === null || Boolean(props.busy) || offline
  const hintId = 'pw-why-choose'
  const offlineId = 'pw-why-offline'
  const mileageErrorId = 'pw-why-mileage-error'
  const describedBy = [chosen === null ? hintId : null, offline ? offlineId : null].filter(Boolean).join(' ') || undefined
  return (
    <section className="pw-why" aria-labelledby={result ? 'pw-why-title' : undefined} aria-label={result ? undefined : CHOICE_GROUP_LABEL}>
      {notice && <p className="pw-why__notice" role="status">{notice}</p>}
      {result && (
        <div className="pw-why__ai">
          <h3 className="pw-why__title" id="pw-why-title">{WHY_HEADING}</h3>
          <p className="pw-why__suggests">{AI_ONLY_SUGGESTS}</p>
          {unsure ? (
            <p className="pw-why__unsure">{NOT_SURE_TEXT}</p>
          ) : null}
          <p className="pw-why__guess">
            <span className="pw-why__guess-icon"><CategoryIcon category={result.category} size={20} /></span>
            <span className="pw-why__guess-label">{categoryLabel(result.category)}</span>
            <span className="pw-why__confidence">Confidence {confidencePercent(result.confidence)}</span>
          </p>
          {result.key_words.length === 0 ? (
            <p className="pw-why__words-none">{NO_KEY_WORDS}</p>
          ) : (
            <div className="pw-why__words">
              <p className="pw-why__words-label">{KEY_WORDS_LABEL}</p>
              <ul className="pw-why__word-list">
                {result.key_words.map((w, i) => (
                  <li key={i} className="pw-why__word">{w}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
      <fieldset className="pw-why__choices">
        <legend className="pw-why__legend">{CHOICE_GROUP_LABEL}</legend>
        {CATEGORIES.map((c) => (
          <label key={c} className={`pw-choice${chosen === c ? ' pw-choice--selected' : ''}`}>
            <input
              type="radio"
              className="pw-choice__input"
              name="pw-reply-category"
              value={c}
              checked={chosen === c}
              onChange={() => props.onSelect?.(c)}
            />
            <span className="pw-choice__icon"><CategoryIcon category={c} size={24} /></span>
            <span className="pw-choice__label">{categoryLabel(c)}</span>
          </label>
        ))}
      </fieldset>
      {chosen === null && <p id={hintId} className="pw-why__hint">{CHOOSE_PROMPT}</p>}
      <label className="pw-field">
        <span className="pw-field__label">{MILEAGE_LABEL}</span>
        <input
          className="pw-input"
          type="text"
          inputMode="numeric"
          autoComplete="off"
          value={props.mileage}
          onChange={(e) => props.onMileage?.(e.target.value)}
          aria-describedby={props.mileageError ? mileageErrorId : undefined}
          aria-invalid={props.mileageError ? true : undefined}
        />
        <span className="pw-field__hint">{MILEAGE_HINT}</span>
      </label>
      {props.mileageError && <p id={mileageErrorId} className="pw-sheet__error" role="alert">{props.mileageError}</p>}
      {props.error && <p className="pw-sheet__error" role="alert">{props.error}</p>}
      {offline && <p id={offlineId} className="pw-sheet__reason" role="status">{WHY_OFFLINE_REASON}</p>}
      <div className="pw-sheet__actions">
        <button
          type="button"
          className={`pw-action pw-action--primary${armed ? ' pw-action--confirm' : ''}`}
          disabled={confirmDisabled}
          aria-describedby={describedBy}
          onClick={props.onConfirm}
        >
          {props.busy ? 'Saving\u2026' : armed ? STOP_CONFIRM_LABEL : CONFIRM_LABEL}
        </button>
      </div>
    </section>
  )
}

// Book sheet (design-system §5 "Book action", Spec 4a Requirement 8): a labelled bottom dialog with
// a day and a time, each at least 48px tall. Presentation only; PitWallScreen validates and saves.
import { useEffect, useRef } from 'react'
import type { QueueRow } from '../lib/pitWall'

export default function BookSheet({
  row,
  date,
  time,
  onDate,
  onTime,
  error,
  busy,
  offline,
  onSave,
  onClose,
}: {
  row: QueueRow
  date: string
  time: string
  onDate?: (v: string) => void
  onTime?: (v: string) => void
  error: string | null
  busy: boolean
  offline: boolean
  onSave?: () => void
  onClose?: () => void
}) {
  const titleRef = useRef<HTMLHeadingElement>(null)
  useEffect(() => titleRef.current?.focus(), [])
  const changing = row.status === 'booked'
  return (
    <div className="pw-sheet-layer">
      <div className="pw-sheet-backdrop" aria-hidden="true" onClick={onClose} />
      <div
        className="pw-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="pw-book-title"
        onKeyDown={(e) => {
          if (e.key === 'Escape') onClose?.()
        }}
      >
        <h2 className="pw-h2" id="pw-book-title" tabIndex={-1} ref={titleRef}>
          {changing ? 'Change booking' : 'Book'}
        </h2>
        <p className="pw-sheet__to">{row.customerName} {'\u00b7'} {row.vehicleLabel} {row.plate}</p>
        <form
          className="pw-sheet__form"
          onSubmit={(e) => {
            e.preventDefault()
            onSave?.()
          }}
        >
          <label className="pw-field">
            <span className="pw-field__label">Day</span>
            <input className="pw-input" type="date" value={date} onChange={(e) => onDate?.(e.target.value)} />
          </label>
          <label className="pw-field">
            <span className="pw-field__label">Time</span>
            <input className="pw-input" type="time" value={time} onChange={(e) => onTime?.(e.target.value)} />
          </label>
          {error && <p className="pw-sheet__error" role="alert">{error}</p>}
          {offline && <p className="pw-sheet__reason" role="status">You're offline.</p>}
          <div className="pw-sheet__actions">
            <button type="submit" className="pw-action pw-action--primary" disabled={busy || offline}>
              {busy ? 'Saving\u2026' : 'Save booking'}
            </button>
            <button type="button" className="pw-action" onClick={onClose}>Close</button>
          </div>
        </form>
      </div>
    </div>
  )
}

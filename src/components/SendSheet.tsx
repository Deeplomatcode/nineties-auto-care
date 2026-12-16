// Send sheet (design-system §5 "Send button", Spec 4a Requirements 5–7): a labelled bottom dialog
// with the message preview ("Pit board — Message preview") and the final "Send on WhatsApp".
// Presentation only; PitWallScreen reads consent fresh when it opens and runs the send.
import { useEffect, useRef } from 'react'
import type { QueueRow } from '../lib/pitWall'
import { messageForRow, sendBlockReason, type ConsentState } from '../lib/pitWallActions'
import { ChatIcon } from './icons'

export const OPEN_WHATSAPP = 'Open WhatsApp'

export default function SendSheet({
  row,
  workshopName,
  consent,
  offline,
  busy,
  error,
  fallbackUrl,
  onSend,
  onClose,
}: {
  row: QueueRow
  workshopName: string
  consent: ConsentState
  offline: boolean
  busy: boolean
  error: string | null
  /** Set once the reminder is saved as sent; shown as "Open WhatsApp" if the page did not leave. */
  fallbackUrl: string | null
  onSend?: () => void
  onClose?: () => void
}) {
  const titleRef = useRef<HTMLHeadingElement>(null)
  useEffect(() => titleRef.current?.focus(), [])
  const block = sendBlockReason(row, consent, offline)
  const message = messageForRow(row, workshopName)
  const reasonId = 'pw-send-reason'
  return (
    <div className="pw-sheet-layer">
      <div className="pw-sheet-backdrop" aria-hidden="true" onClick={onClose} />
      <div
        className="pw-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="pw-send-title"
        onKeyDown={(e) => {
          if (e.key === 'Escape') onClose?.()
        }}
      >
        <h2 className="pw-h2" id="pw-send-title" tabIndex={-1} ref={titleRef}>
          <span className="pw-eyebrow">Pit board</span>
          <span>Message preview</span>
        </h2>
        <p className="pw-sheet__to">To {row.customerName}</p>
        <p className="pw-sheet__message">{message}</p>
        {block && (
          <p id={reasonId} className="pw-sheet__reason" role="status">
            {block.text}{' '}
            {block.linkToCustomer && <a href={`#/customers/${row.customerId}`}>Open the customer's page</a>}
          </p>
        )}
        {error && <p className="pw-sheet__error" role="alert">{error}</p>}
        {fallbackUrl && (
          <p className="pw-sheet__fallback">
            <a className="pw-action" href={fallbackUrl}>{OPEN_WHATSAPP}</a>
          </p>
        )}
        <div className="pw-sheet__actions">
          <button
            type="button"
            className="pw-action pw-action--primary"
            disabled={block !== null || busy || fallbackUrl !== null}
            aria-describedby={block ? reasonId : undefined}
            onClick={onSend}
          >
            <ChatIcon size={20} />
            <span>{busy ? 'Saving\u2026' : 'Send on WhatsApp'}</span>
          </button>
          <button type="button" className="pw-action" onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  )
}

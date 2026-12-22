// One Pit Wall row (design-system §5 "Reminder row", Spec 4a Requirement 4). Customer and car
// first, then the plain reason and signed delta, the status chip (icon + label, never colour
// alone), and at most two visible actions: the primary action for the status and "More".
//
// The actions are live when the container passes their callbacks (Checkpoint E): the primary action
// opens the Send sheet (Overdue, Due soon) or the Book sheet (Contacted, Booked); "More" expands the
// row in place with Book or Change booking, two-tap Mark lost, Reopen (marked-lost rows only) and
// Open customer. Every action is disabled with a reason while offline.
import type { QueueRow, QueueStatus } from '../lib/pitWall'
import { MARK_LOST_CONFIRM_LABEL, MARK_LOST_LABEL } from '../lib/pitWallActions'
import { formatWholeNumber } from '../lib/display'
import { categoryLabel } from '../lib/replyUi'
import { ADD_REPLY_LABEL } from './ReplySheet'
import { CallIcon, CategoryIcon, ChatIcon, ChevronIcon, StatusIcon } from './icons'

export const NEEDS_CALL_LABEL = 'Needs a call'
export const WANTS_ANOTHER_DAY_LABEL = 'Wants another day'
export const CALL_DONE_LABEL = 'Call done'
export const CHECK_REPLY_LABEL = 'Check this reply'
export const REPLY_NOT_SORTED = 'Customer replied. Not sorted yet.'
export const replySummary = (category: Parameters<typeof categoryLabel>[0]) => `Customer replied: ${categoryLabel(category)}`

export const STATUS_LABEL: Record<QueueStatus, string> = {
  overdue: 'Overdue',
  due_soon: 'Due soon',
  contacted: 'Contacted',
  booked: 'Booked',
  lost: 'Lost',
}

export const OFFLINE_REASON = "You're offline."

/** Requirement 4.5: the primary action for each status, with its eyebrow where one applies. */
export function primaryActionFor(status: QueueStatus): { label: string; eyebrow?: string; chat: boolean } | null {
  switch (status) {
    case 'overdue':
      return { label: 'Bring customer in now', eyebrow: 'Box, box', chat: true }
    case 'due_soon':
      return { label: 'Send on WhatsApp', chat: true }
    case 'contacted':
      return { label: 'Book', chat: false }
    case 'booked':
      return { label: 'Change booking', chat: false }
    case 'lost':
      return null
  }
}

export default function ReminderRow({
  row,
  expanded,
  onToggleExpand,
  offline,
  actionsReady,
  onPrimary,
  onBook,
  onMarkLost,
  onReopen,
  canReply = false,
  onAddReply,
  onCheckReply,
  onCallDone,
  markLostArmed = false,
  busy = false,
  message,
}: {
  row: QueueRow
  expanded: boolean
  onToggleExpand?: () => void
  offline: boolean
  /** Defaults to true when the action callbacks are passed. */
  actionsReady?: boolean
  /** Opens the Send sheet (Overdue, Due soon) or the Book sheet (Contacted, Booked); gets the button
   * so focus can return to it when the sheet closes. */
  onPrimary?: (opener: HTMLElement) => void
  onBook?: (opener: HTMLElement) => void
  onMarkLost?: () => void
  onReopen?: () => void
  /** True only for a Staff_Role user. A mechanic gets no reply control and no reply text
   * (Requirement 15.2). */
  canReply?: boolean
  /** Opens the Reply sheet; gets the button so focus can return to it when the sheet closes. */
  onAddReply?: (opener: HTMLElement) => void
  /** Opens the Reply sheet on the newest reply that is not sorted yet. */
  onCheckReply?: (opener: HTMLElement) => void
  /** Clears the call-back flag ("Call done"). */
  onCallDone?: () => void
  /** True after the first tap on Mark lost (Requirement 9.1). */
  markLostArmed?: boolean
  busy?: boolean
  /** A failed action's plain message, shown on this row (Requirement 13.7). */
  message?: string | null
}) {
  const primary = primaryActionFor(row.status)
  const ready = actionsReady ?? Boolean(onPrimary || onBook || onMarkLost || onReopen || onAddReply || onCheckReply || onCallDone)
  const actionsDisabled = offline || !ready || busy
  const reasonId = `pw-row-${row.vehicleId}-offline`
  const detailsId = `pw-row-${row.vehicleId}-more`
  const newestReply = canReply ? row.newestReply : null
  const unsorted = newestReply !== null && newestReply.final_category === null
  const vehicleLine = [row.vehicleLabel, row.plate, row.mileageKm !== null ? `about ${formatWholeNumber(row.mileageKm)} km` : null]
    .filter(Boolean)
    .join(' \u00b7 ')
  return (
    <li className={`pw-row pw-row--${row.status}`}>
      <span className="pw-row__bar" aria-hidden="true" />
      <div className="pw-row__content">
        <div className="pw-row__top">
          <p className="pw-row__rank">
            <span className="pw-eyebrow">P{row.rank}</span>
            <span className="pw-label">Priority {row.rank}</span>
          </p>
          <span className="pw-chip">
            <StatusIcon status={row.status} />
            <span>{STATUS_LABEL[row.status]}</span>
          </span>
        </div>
        <p className="pw-row__customer">{row.customerName}</p>
        <p className="pw-row__vehicle">{vehicleLine}</p>
        <p className="pw-row__reason">
          <span>{row.reason}</span>
          {row.delta && <span className="pw-row__delta">{row.delta}</span>}
        </p>
        {canReply && (row.needsCall || row.wantsAnotherDay) && (
          <p className="pw-row__tags">
            {row.needsCall && (
              <span className="pw-chip pw-chip--call">
                <CallIcon />
                <span>{NEEDS_CALL_LABEL}</span>
              </span>
            )}
            {row.wantsAnotherDay && (
              <span className="pw-chip pw-chip--another-day">
                <CategoryIcon category="reschedule" size={16} />
                <span>{WANTS_ANOTHER_DAY_LABEL}</span>
              </span>
            )}
          </p>
        )}
        <div className="pw-row__actions">
          {primary && (
            <button
              type="button"
              className="pw-action pw-action--primary"
              disabled={actionsDisabled}
              aria-describedby={offline ? reasonId : undefined}
              onClick={(e) => onPrimary?.(e.currentTarget)}
            >
              {primary.chat && <ChatIcon size={20} />}
              <span className="pw-action__text">
                {primary.eyebrow && <span className="pw-eyebrow">{primary.eyebrow}</span>}
                <span>{primary.label}</span>
              </span>
            </button>
          )}
          <button
            type="button"
            className="pw-action pw-action--more"
            aria-expanded={expanded}
            aria-controls={detailsId}
            onClick={onToggleExpand}
          >
            <span>More</span>
            <ChevronIcon />
          </button>
        </div>
        {offline && (
          <p id={reasonId} className="pw-row__note">
            {OFFLINE_REASON}
          </p>
        )}
        {message && (
          <p className="pw-row__error" role="alert">
            {message}
          </p>
        )}
        <div id={detailsId} className="pw-row__more" hidden={!expanded}>
          {canReply && (
            <button
              type="button"
              className="pw-action"
              disabled={actionsDisabled}
              aria-describedby={offline ? reasonId : undefined}
              onClick={(e) => onAddReply?.(e.currentTarget)}
            >
              {ADD_REPLY_LABEL}
            </button>
          )}
          {newestReply && (
            <p className="pw-row__reply">
              {newestReply.final_category ? replySummary(newestReply.final_category) : REPLY_NOT_SORTED}
            </p>
          )}
          {unsorted && (
            <button
              type="button"
              className="pw-action"
              disabled={actionsDisabled}
              aria-describedby={offline ? reasonId : undefined}
              onClick={(e) => onCheckReply?.(e.currentTarget)}
            >
              {CHECK_REPLY_LABEL}
            </button>
          )}
          {canReply && row.needsCall && (
            <button type="button" className="pw-action" disabled={actionsDisabled} onClick={onCallDone}>
              {CALL_DONE_LABEL}
            </button>
          )}
          <button type="button" className="pw-action" disabled={actionsDisabled} onClick={(e) => onBook?.(e.currentTarget)}>
            {row.status === 'booked' ? 'Change booking' : 'Book'}
          </button>
          {row.status !== 'lost' && (
            <button
              type="button"
              className={`pw-action${markLostArmed ? ' pw-action--confirm' : ''}`}
              disabled={actionsDisabled}
              onClick={onMarkLost}
            >
              {markLostArmed ? MARK_LOST_CONFIRM_LABEL : MARK_LOST_LABEL}
            </button>
          )}
          {row.status === 'lost' && row.lostKind === 'marked' && (
            <button type="button" className="pw-action" disabled={actionsDisabled} onClick={onReopen}>Reopen</button>
          )}
          <a className="pw-action pw-action--link" href={`#/customers/${row.customerId}`}>Open customer</a>
        </div>
      </div>
    </li>
  )
}

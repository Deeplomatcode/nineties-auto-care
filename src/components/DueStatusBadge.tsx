import type { DueStatusInput } from '../lib/dueStatus'
import { computeDueStatus } from '../lib/dueStatus'

const LABELS: Record<ReturnType<typeof computeDueStatus>['kind'], string> = {
  overdue: 'Overdue',
  'due-soon': 'Due soon',
  ok: 'OK',
}

// Icons reuse the shapes Landing.tsx's hero card already established for the same two statuses
// (flag for overdue, clock for due soon); OK gets a plain checkmark. 24px stroke icons, 2px
// stroke, no fill — design-system §5 "Icons".
const ICON_PATHS: Record<ReturnType<typeof computeDueStatus>['kind'], React.ReactNode> = {
  overdue: (
    <>
      <path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z" />
      <line x1="4" x2="4" y1="22" y2="15" />
    </>
  ),
  'due-soon': (
    <>
      <circle cx="12" cy="12" r="10" />
      <polyline points="12 6 12 12 16 14" />
    </>
  ),
  ok: <path d="M20 6 9 17l-5-5" />,
}

// Overdue -> --status-overdue, Due soon -> --status-due (design-system §3). OK reuses
// --status-booked (the only token that reads positively): §3's table has no "OK" row of its own,
// since it covers the reminder workflow's states, not a vehicle's raw due status.
const COLOR_VARS: Record<ReturnType<typeof computeDueStatus>['kind'], string> = {
  overdue: 'var(--status-overdue-text)',
  'due-soon': 'var(--status-due-text)',
  ok: 'var(--status-booked)',
}

export interface DueStatusBadgeProps {
  due: DueStatusInput
  /** Injectable for tests; defaults to now. */
  today?: Date
}

/** Icon + text label + (when one applies) a plain-English reason — never colour alone
 * (design-system §3: "Every status always shows icon + text label + position"). */
export function DueStatusBadge({ due, today }: DueStatusBadgeProps) {
  const status = computeDueStatus(due, today)
  return (
    <span className="due-status-badge" style={{ color: COLOR_VARS[status.kind] }}>
      <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        {ICON_PATHS[status.kind]}
      </svg>
      <span className="due-status-badge__label">{LABELS[status.kind]}</span>
      {status.reason && <span className="due-status-badge__reason">{status.reason}</span>}
    </span>
  )
}

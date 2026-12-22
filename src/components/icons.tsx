// Inline icons for the Pit Wall (Spec 4a). Every shape is from Lucide (ISC licence, see
// THIRD_PARTY_NOTICES), drawn inline with fill="none" and stroke="currentColor", the same way
// Header.tsx and ThemeToggle.tsx already draw theirs, so no icon package is added. Icons are
// always aria-hidden: the text beside them carries the meaning.
import type { ReactNode } from 'react'
import type { QueueStatus } from '../lib/pitWall'
import type { ReplyCategory } from '../lib/replyUi'

function Svg({ size = 24, children }: { size?: number; children: ReactNode }) {
  return (
    <svg aria-hidden="true" focusable="false" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      {children}
    </svg>
  )
}

const STATUS_PATHS: Record<QueueStatus, ReactNode> = {
  // Lucide "flag"
  overdue: (
    <>
      <path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z" />
      <line x1="4" x2="4" y1="22" y2="15" />
    </>
  ),
  // Lucide "clock"
  due_soon: (
    <>
      <circle cx="12" cy="12" r="10" />
      <polyline points="12 6 12 12 16 14" />
    </>
  ),
  // Lucide "send" (paper plane)
  contacted: (
    <>
      <path d="m22 2-7 20-4-9-9-4Z" />
      <path d="M22 2 11 13" />
    </>
  ),
  // Lucide "check"
  booked: <path d="M20 6 9 17l-5-5" />,
  // Lucide "minus"
  lost: <path d="M5 12h14" />,
}

export function StatusIcon({ status, size = 16 }: { status: QueueStatus; size?: number }) {
  return <Svg size={size}>{STATUS_PATHS[status]}</Svg>
}

/** The project's own neutral chat icon: Lucide "message-square", a rectangular speech bubble.
 * Stroke only, in the current text colour; never the WhatsApp mark, its green, or a phone shape. */
export function ChatIcon({ size = 24 }: { size?: number }) {
  return (
    <Svg size={size}>
      <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
    </Svg>
  )
}

/** Lucide "chevron-down"; rotated by CSS when its control is expanded. */
export function ChevronIcon({ size = 20 }: { size?: number }) {
  return (
    <Svg size={size}>
      <path d="m6 9 6 6 6-6" />
    </Svg>
  )
}

const CATEGORY_PATHS: Record<ReplyCategory, ReactNode> = {
  // Lucide "calendar-check"
  book: (
    <>
      <path d="M8 2v4" />
      <path d="M16 2v4" />
      <rect width="18" height="18" x="3" y="4" rx="2" />
      <path d="M3 10h18" />
      <path d="m9 16 2 2 4-4" />
    </>
  ),
  // Lucide "refresh-cw"
  reschedule: (
    <>
      <path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" />
      <path d="M21 3v5h-5" />
      <path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16" />
      <path d="M8 16H3v5" />
    </>
  ),
  // Lucide "frown"
  unhappy: (
    <>
      <circle cx="12" cy="12" r="10" />
      <path d="M16 16s-1.5-2-4-2-4 2-4 2" />
      <line x1="9" x2="9.01" y1="9" y2="9" />
      <line x1="15" x2="15.01" y1="9" y2="9" />
    </>
  ),
  // Lucide "ban"
  stop: (
    <>
      <circle cx="12" cy="12" r="10" />
      <path d="m4.9 4.9 14.2 14.2" />
    </>
  ),
  // Lucide "circle-help"
  other: (
    <>
      <circle cx="12" cy="12" r="10" />
      <path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" />
      <path d="M12 17h.01" />
    </>
  ),
}

/** One icon for each reply Category; always shown beside its label, never alone. */
export function CategoryIcon({ category, size = 24 }: { category: ReplyCategory; size?: number }) {
  return <Svg size={size}>{CATEGORY_PATHS[category]}</Svg>
}

/** Lucide "phone", for the "Needs a call" chip. */
export function CallIcon({ size = 16 }: { size?: number }) {
  return (
    <Svg size={size}>
      <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z" />
    </Svg>
  )
}

/** Lucide "wifi-off". */
export function OfflineIcon({ size = 20 }: { size?: number }) {
  return (
    <Svg size={size}>
      <path d="M12 20h.01" />
      <path d="M8.5 16.429a5 5 0 0 1 7 0" />
      <path d="M5 12.859a10 10 0 0 1 5.17-2.69" />
      <path d="M19 12.859a10 10 0 0 0-2.007-1.523" />
      <path d="M2 8.82a15 15 0 0 1 4.177-2.643" />
      <path d="M22 8.82a15 15 0 0 0-11.288-3.764" />
      <path d="m2 2 20 20" />
    </Svg>
  )
}

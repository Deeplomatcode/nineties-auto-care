// Inline icons for the Pit Wall (Spec 4a). Every shape is from Lucide (ISC licence, see
// THIRD_PARTY_NOTICES), drawn inline with fill="none" and stroke="currentColor", the same way
// Header.tsx and ThemeToggle.tsx already draw theirs, so no icon package is added. Icons are
// always aria-hidden: the text beside them carries the meaning.
import type { ReactNode } from 'react'
import type { QueueStatus } from '../lib/pitWall'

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

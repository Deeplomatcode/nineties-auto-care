// Container for #/app (Spec 4a): loads the queue with the signed-in user's own session, builds the
// rows and health numbers with the pure functions, and runs the actions (Checkpoint E): the Send
// sheet (consent read fresh on open, save first, then the wa.me link in the same tab), the Book
// sheet, two-tap Mark lost and Reopen. Presentation is in PitWall.tsx, SendSheet.tsx and
// BookSheet.tsx. A mechanic never reaches this screen (App.tsx sends them to #/mechanic), and
// loadPitWall refuses the mechanic role before any request.
import { useCallback, useEffect, useRef, useState } from 'react'
import { getBackend } from '../backend'
import { buildPitWall, cycleOutcomes, type QueueRow, type ReplyRow } from '../lib/pitWall'
import { aiAgreement } from '../lib/aiAgreement'
import { mileageAccuracy, returnRate } from '../lib/workshopHealth'
import {
  announce, bookingPrefill, markLostTap, runBook, runSend, type ConsentState,
} from '../lib/pitWallActions'
import {
  book, bookLost, loadPitWall, LOAD_FAILED, markLost, markSent, readWhatsAppConsent, reopen,
} from '../pitWall'
import { canUseReplies, markCallDone, type ReplyClient } from '../replies'
import { getSessionRole, getSessionWorkshop, isDemoSession } from '../session'
import PitWall, { type PitWallState } from './PitWall'
import type { QueueFilter } from './RaceControlStrip'
import SendSheet from './SendSheet'
import BookSheet from './BookSheet'
import ReplySheet from './ReplySheet'

/** How long the Send sheet waits for the browser to leave for WhatsApp before offering the link. */
const FALLBACK_DELAY_MS = 1500

function isOnline(): boolean {
  return typeof navigator === 'undefined' ? true : navigator.onLine !== false
}

type Sheet =
  | { kind: 'send'; row: QueueRow; consent: ConsentState; busy: boolean; error: string | null; fallbackUrl: string | null }
  | { kind: 'reply'; row: QueueRow; existing: ReplyRow | null }
  | { kind: 'book'; row: QueueRow; date: string; time: string; busy: boolean; error: string | null }

export default function PitWallScreen() {
  const workshop = getSessionWorkshop()
  const role = getSessionRole()
  const [state, setState] = useState<PitWallState>({ kind: 'loading' })
  const [filter, setFilter] = useState<QueueFilter>('all')
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set())
  const [lostOpen, setLostOpen] = useState(false)
  const [online, setOnline] = useState(isOnline)
  const [sheet, setSheet] = useState<Sheet | null>(null)
  const [armedLost, setArmedLost] = useState<string | null>(null)
  const [busyRow, setBusyRow] = useState<string | null>(null)
  const [rowMessages, setRowMessages] = useState<Record<string, string>>({})
  const [announcement, setAnnouncement] = useState('')
  const [refreshFailed, setRefreshFailed] = useState(false)
  const hasList = useRef(false)
  hasList.current = state.kind === 'ready'
  const opener = useRef<HTMLElement | null>(null)

  const load = useCallback(async (quiet = false) => {
    if (!workshop) return
    if (!quiet) setState({ kind: 'loading' })
    const res = await loadPitWall(getBackend(), workshop.id, role)
    if (res.kind === 'ok') {
      setRefreshFailed(false)
      const now = new Date()
      setState({
        kind: 'ready',
        rows: buildPitWall(res.input, now),
        vehicleCount: res.vehicleCount,
        returnRate: returnRate(cycleOutcomes(res.input, now)),
        accuracy: mileageAccuracy(res.input.readings, now),
        agreement: aiAgreement(res.input.replies ?? []),
      })
    } else if (!quiet || !hasList.current) {
      setRefreshFailed(false)
      setState({ kind: 'error', message: res.kind === 'error' ? res.message : LOAD_FAILED })
    } else {
      // A quiet refresh failed behind a list that is already on screen: keep the list, say it may be out of date.
      setRefreshFailed(true)
    }
  }, [workshop?.id, role])

  useEffect(() => {
    if (isOnline()) void load()
  }, [load])

  useEffect(() => {
    const goOnline = () => {
      setOnline(true)
      // Nothing on screen yet: load now that the connection is back.
      if (!hasList.current) void load()
    }
    const goOffline = () => setOnline(false)
    window.addEventListener('online', goOnline)
    window.addEventListener('offline', goOffline)
    return () => {
      window.removeEventListener('online', goOnline)
      window.removeEventListener('offline', goOffline)
    }
  }, [load])

  const setRowMessage = (vehicleId: string, message: string | null) =>
    setRowMessages((prev) => {
      const next = { ...prev }
      if (message) next[vehicleId] = message
      else delete next[vehicleId]
      return next
    })

  /** Close the sheet and give focus back to the button that opened it (Requirement 15.5). */
  const closeSheet = () => {
    setSheet(null)
    const el = opener.current
    opener.current = null
    setTimeout(() => el?.focus(), 0)
  }

  const openSend = async (row: QueueRow, el: HTMLElement) => {
    if (!workshop) return
    opener.current = el
    setArmedLost(null)
    setSheet({ kind: 'send', row, consent: 'checking', busy: false, error: null, fallbackUrl: null })
    if (!isOnline() || !row.whatsappE164) return
    // Requirement 6.1: read consent fresh, never from the list loaded earlier.
    const c = await readWhatsAppConsent(getBackend(), workshop.id, row.customerId)
    setSheet((s) => (s && s.kind === 'send' && s.row.vehicleId === row.vehicleId
      ? { ...s, consent: c.error ? 'error' : c.given ? 'given' : 'not_given' }
      : s))
  }

  const openBook = (row: QueueRow, el: HTMLElement) => {
    opener.current = el
    setArmedLost(null)
    setSheet({ kind: 'book', row, ...bookingPrefill(row.status === 'booked' ? row.bookedFor : null), busy: false, error: null })
  }

  const openReply = (row: QueueRow, el: HTMLElement, existing: ReplyRow | null) => {
    opener.current = el
    setArmedLost(null)
    setSheet({ kind: 'reply', row, existing })
  }

  const tapCallDone = async (row: QueueRow) => {
    if (!row.callbackReplyId) return
    setBusyRow(row.vehicleId)
    setRowMessage(row.vehicleId, null)
    const res = await markCallDone(getBackend() as unknown as ReplyClient, role, row.callbackReplyId)
    setBusyRow(null)
    if (!res.ok) return setRowMessage(row.vehicleId, res.message)
    setAnnouncement(`Call marked as done for ${row.customerName}.`)
    void load(true)
  }

  const send = async () => {
    if (!sheet || sheet.kind !== 'send' || !workshop) return
    const row = sheet.row
    setSheet({ ...sheet, busy: true, error: null })
    const res = await runSend(row, workshop.name, {
      markSent: (id) => markSent(getBackend(), id),
      navigate: (url) => window.location.assign(url),
    })
    if (!res.ok) {
      // Refused (consent withdrawn a moment ago) or failed: the link was never opened.
      setSheet((s) => (s && s.kind === 'send' ? { ...s, busy: false, error: res.message } : s))
      return
    }
    setAnnouncement(announce.sent(row.customerName))
    void load(true)
    // Same-tab hand-off: if the page is still here after a moment, offer the link to tap.
    setTimeout(() => {
      setSheet((s) => (s && s.kind === 'send' && s.row.vehicleId === row.vehicleId
        ? { ...s, busy: false, fallbackUrl: res.url }
        : s))
    }, FALLBACK_DELAY_MS)
  }

  const saveBooking = async () => {
    if (!sheet || sheet.kind !== 'book') return
    const row = sheet.row
    setSheet({ ...sheet, busy: true, error: null })
    const res = await runBook(row, sheet.date, sheet.time, new Date(), {
      book: (id, when) => book(getBackend(), id, when),
      bookLost: (ids, lead, when) => bookLost(getBackend(), ids, lead, when),
    })
    if (!res.ok) {
      setSheet((s) => (s && s.kind === 'book' ? { ...s, busy: false, error: res.message } : s))
      // A marked-lost row may have been reopened before the booking half failed (Requirement 8.9).
      if (row.lostKind === 'marked') void load(true)
      return
    }
    setAnnouncement(announce.booked(row.customerName, res.bookedFor as string))
    closeSheet()
    void load(true)
  }

  const tapMarkLost = async (row: QueueRow) => {
    const t = markLostTap(armedLost, row.vehicleId)
    setArmedLost(t.armed)
    if (!t.fire) return
    setBusyRow(row.vehicleId)
    setRowMessage(row.vehicleId, null)
    const res = await markLost(getBackend(), row.cycleReminderIds)
    setBusyRow(null)
    if (!res.ok) return setRowMessage(row.vehicleId, res.message)
    setAnnouncement(announce.lost(row.customerName))
    void load(true)
  }

  const tapReopen = async (row: QueueRow) => {
    setArmedLost(null)
    setBusyRow(row.vehicleId)
    setRowMessage(row.vehicleId, null)
    const res = await reopen(getBackend(), row.cycleReminderIds)
    setBusyRow(null)
    if (!res.ok) return setRowMessage(row.vehicleId, res.message)
    setAnnouncement(announce.reopened(row.customerName))
    void load(true)
  }

  const offline = !online
  const sheetNode = sheet?.kind === 'send' ? (
    <SendSheet
      row={sheet.row}
      workshopName={workshop?.name ?? ''}
      consent={sheet.consent}
      offline={offline}
      busy={sheet.busy}
      error={sheet.error}
      fallbackUrl={sheet.fallbackUrl}
      onSend={() => void send()}
      onClose={closeSheet}
    />
  ) : sheet?.kind === 'reply' && workshop ? (
    <ReplySheet
      row={sheet.row}
      workshopId={workshop.id}
      role={role}
      client={getBackend() as unknown as ReplyClient}
      offline={offline}
      existing={sheet.existing && sheet.existing.final_category === null ? sheet.existing : null}
      onChanged={() => void load(true)}
      onAnnounce={setAnnouncement}
      onBook={(row) => openBook(row, opener.current as HTMLElement)}
      onClose={closeSheet}
    />
  ) : sheet?.kind === 'book' ? (
    <BookSheet
      row={sheet.row}
      date={sheet.date}
      time={sheet.time}
      onDate={(date) => setSheet((s) => (s && s.kind === 'book' ? { ...s, date, error: null } : s))}
      onTime={(time) => setSheet((s) => (s && s.kind === 'book' ? { ...s, time, error: null } : s))}
      error={sheet.error}
      busy={sheet.busy}
      offline={offline}
      onSave={() => void saveBooking()}
      onClose={closeSheet}
    />
  ) : null

  return (
    <PitWall
      state={state}
      filter={filter}
      onFilter={setFilter}
      expandedVehicleIds={expanded}
      onToggleExpand={(id) =>
        setExpanded((prev) => {
          const next = new Set(prev)
          if (next.has(id)) next.delete(id)
          else next.add(id)
          return next
        })
      }
      lostOpen={lostOpen}
      onToggleLost={() => setLostOpen((o) => !o)}
      offline={offline}
      demo={isDemoSession()}
      onRetry={() => void load()}
      refreshFailed={refreshFailed}
      onRefresh={() => void load(true)}
      announcement={announcement}
      sheet={sheetNode}
      rowActions={(row) => ({
        onPrimary: (el) => (row.status === 'overdue' || row.status === 'due_soon' ? void openSend(row, el) : openBook(row, el)),
        onBook: (el) => openBook(row, el),
        onMarkLost: () => void tapMarkLost(row),
        onReopen: () => void tapReopen(row),
        canReply: canUseReplies(role),
        onAddReply: (el) => openReply(row, el, null),
        onCheckReply: (el) => openReply(row, el, row.newestReply),
        onCallDone: () => void tapCallDone(row),
        markLostArmed: armedLost === row.vehicleId,
        busy: busyRow === row.vehicleId,
        message: rowMessages[row.vehicleId] ?? null,
      })}
    />
  )
}

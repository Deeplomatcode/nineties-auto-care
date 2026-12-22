// Reading history (reply-capture-ai, Requirements 12.1, 12.10, 12.17, 15.5): a vehicle's mileage
// readings, latest first. An owner or manager sees "Void this reading" on each active reading. A voided
// reading stays in the list, marked "Voided", with its reason, who voided it and when. ReadingHistoryView
// draws everything from plain props; ReadingHistory (the default export) loads the readings, holds the
// void sheet and announces "Reading voided." in a polite live region.
import { useCallback, useEffect, useRef, useState } from 'react'
import { formatDisplayDate, formatLagosDateTime, formatWholeNumber } from '../lib/display'
import { validateVoidReason } from '../lib/readings'
import { canVoidReadings, listReadings, voidReading, type ReadingRow, type ReadingsClient } from '../readings'
import type { WorkshopRole } from '../workshops'
import { VoidReadingSheetView } from './VoidReadingSheet'

export const READINGS_HEADING = 'Mileage readings'
export const NO_READINGS_TEXT = 'No mileage readings yet.'
export const VOID_ACTION_LABEL = 'Void this reading'
export const VOIDED_LABEL = 'Voided'
export const READING_VOIDED_ANNOUNCEMENT = 'Reading voided.'
export const READINGS_OFFLINE_REASON = "You're offline."
export const LOADING_READINGS_TEXT = 'Loading\u2026'

const SOURCE_LABELS: Record<string, string> = {
  service_visit: 'Service visit',
  staff: 'Staff reading',
  customer_reply: "Customer's reply",
}

/** A readable source for a reading. An unknown source is shown as "Other source", never the raw code. */
export function sourceLabel(source: string | null): string {
  return (source && SOURCE_LABELS[source]) || 'Other source'
}

/**
 * Who voided a reading. The app has no names for workshop users, and a user can read only their own
 * membership row, so the label is "you" for the signed-in user. Anyone else is "an owner or manager",
 * which is true because the database lets only those roles void. A raw id is never shown.
 */
export function voidedByLabel(voidedBy: string | null, currentUserId: string | null): string {
  if (voidedBy && currentUserId && voidedBy === currentUserId) return 'you'
  return 'an owner or manager'
}

export function readingText(r: Pick<ReadingRow, 'reading_km' | 'read_at'>): string {
  return `${formatWholeNumber(r.reading_km)} km on ${formatDisplayDate(r.read_at)}`
}

export interface ReadingHistoryViewProps {
  vehicleId: string
  vehicleLabel: string
  readings: readonly ReadingRow[]
  loading?: boolean
  error?: string | null
  /** True for an owner or manager only. */
  canVoid: boolean
  offline: boolean
  currentUserId: string | null
  /** What the polite live region says, for example "Reading voided." once a void has saved. */
  announcement?: string
  onVoid?: (reading: ReadingRow) => void
}

export function ReadingHistoryView(props: ReadingHistoryViewProps) {
  const headingId = `readings-title-${props.vehicleId.replace(/\W+/g, '-')}`
  const reasonId = `readings-offline-${props.vehicleId.replace(/\W+/g, '-')}`
  const hasActive = props.readings.some((r) => r.voided_at == null)
  return (
    <section className="reading-history" aria-labelledby={headingId}>
      <h3 id={headingId} className="reading-history__title">{READINGS_HEADING} {'\u00b7'} {props.vehicleLabel}</h3>
      <p className="reading-history__status" role="status" aria-live="polite">{props.announcement ?? ''}</p>
      {props.error && <p className="auth-error" role="alert">{props.error}</p>}
      {props.loading && <p className="reading-history__loading">{LOADING_READINGS_TEXT}</p>}
      {!props.loading && !props.error && props.readings.length === 0 && <p className="auth-note">{NO_READINGS_TEXT}</p>}
      {props.canVoid && props.offline && hasActive && (
        <p id={reasonId} className="reading-history__reason">{READINGS_OFFLINE_REASON}</p>
      )}
      <ul className="reading-history__list">
        {props.readings.map((r) => {
          const voided = r.voided_at != null
          return (
            <li key={r.id} className={voided ? 'reading-history__item reading-history__item--voided' : 'reading-history__item'}>
              <p className="reading-history__figure">
                {readingText(r)} {'\u00b7'} {sourceLabel(r.source)}
                {voided && <span className="reading-history__mark"> {'\u00b7'} {VOIDED_LABEL}</span>}
              </p>
              {voided && (
                <p className="reading-history__void-note">
                  Reason: {r.void_reason}. Voided by {voidedByLabel(r.voided_by, props.currentUserId)} on {formatLagosDateTime(r.voided_at)}.
                </p>
              )}
              {!voided && props.canVoid && (
                <button
                  type="button"
                  id={`reading-void-${r.id}`}
                  className="app-tap auth-button"
                  disabled={props.offline}
                  aria-describedby={props.offline ? reasonId : undefined}
                  onClick={() => props.onVoid?.(r)}
                >
                  {VOID_ACTION_LABEL}
                </button>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}

function isOnline(): boolean {
  return typeof navigator === 'undefined' ? true : navigator.onLine !== false
}

export interface ReadingHistoryProps {
  vehicleId: string
  vehicleLabel: string
  client: ReadingsClient
  role: WorkshopRole | null
  userId: string | null
}

export default function ReadingHistory(props: ReadingHistoryProps) {
  const { vehicleId, client, role, userId } = props
  const [readings, setReadings] = useState<ReadingRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [online, setOnline] = useState(isOnline)
  const [target, setTarget] = useState<ReadingRow | null>(null)
  const [reason, setReason] = useState('')
  const [sheetError, setSheetError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [announcement, setAnnouncement] = useState('')
  const openerId = useRef<string | null>(null)

  const load = useCallback(async () => {
    const r = await listReadings(client, vehicleId)
    setReadings(r.readings)
    setError(r.error)
    setLoading(false)
  }, [client, vehicleId])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    const goOnline = () => setOnline(true)
    const goOffline = () => setOnline(false)
    window.addEventListener('online', goOnline)
    window.addEventListener('offline', goOffline)
    return () => {
      window.removeEventListener('online', goOnline)
      window.removeEventListener('offline', goOffline)
    }
  }, [])

  // Focus goes back to the control that opened the sheet (Requirement 15.8), or to the list heading
  // when that control is gone because the reading is now voided.
  const closeSheet = (returnTo: string | null) => {
    setTarget(null)
    setReason('')
    setSheetError(null)
    setBusy(false)
    if (returnTo) setTimeout(() => document.getElementById(returnTo)?.focus(), 0)
  }

  const submit = async () => {
    if (!target || !online) return
    const checked = validateVoidReason(reason)
    if (!checked.ok) {
      setSheetError(checked.message)
      return
    }
    setSheetError(null)
    setBusy(true)
    const res = await voidReading(client, role, userId, target.id, checked.reason)
    if (!res.ok) {
      setSheetError(res.message)
      setBusy(false)
      return
    }
    setAnnouncement(READING_VOIDED_ANNOUNCEMENT)
    closeSheet(null)
    await load()
  }

  return (
    <>
      <ReadingHistoryView
        vehicleId={vehicleId}
        vehicleLabel={props.vehicleLabel}
        readings={readings}
        loading={loading}
        error={error}
        canVoid={canVoidReadings(role)}
        offline={!online}
        currentUserId={userId}
        announcement={announcement}
        onVoid={(r) => {
          setAnnouncement('')
          openerId.current = `reading-void-${r.id}`
          setTarget(r)
        }}
      />
      {target && (
        <VoidReadingSheetView
          readingText={readingText(target)}
          reason={reason}
          onReason={(t) => {
            setReason(t)
            setSheetError(null)
          }}
          error={sheetError}
          busy={busy}
          offline={!online}
          onSubmit={() => void submit()}
          onClose={() => closeSheet(openerId.current)}
        />
      )}
    </>
  )
}

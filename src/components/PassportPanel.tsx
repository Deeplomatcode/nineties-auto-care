// Staff Passport_Panel (service-passport task 14; Requirements 9.7, 10.1 to 10.11, 11.1 to 11.3, 11.6,
// 11.12, 11.13, 14.11). It sits on the vehicle screen for owner, manager and service adviser only and
// shows nothing to a mechanic. PassportPanelView draws every state from plain props so it can be
// rendered and tested without a backend; PassportPanel holds the state and calls three injectable
// actions (create, re-issue, copy), whose defaults use the backend client and the clipboard.
//
// The print block holds only the QR code, the line "Scan for service history" and the masked plate.
// The panel never receives the owner's name, phone number, the full plate or any cost.
import { useEffect, useRef, useState } from 'react'
import { getBackend } from '../backend'
import { passportAddress } from '../lib/passportLinks'
import { qrMatrix, qrPath } from '../lib/qr'
import type { WorkshopRole } from '../workshops'

// ---- words (plain Nigerian English; checked by the render tests) -------------------------------
export const PANEL_TITLE = 'Service passport'
export const LOCK_WARNING =
  'Completed service records for this vehicle will be locked once you create a passport. After that, they can only be changed by a correction.'
export const CREATE_LABEL = 'Create passport'
export const CREATING_TEXT = 'Creating\u2026'
export const COPY_LABEL = 'Copy link'
export const OPEN_LABEL = 'Open passport'
export const PRINT_LABEL = 'Print sticker'
export const REISSUE_LABEL = 'Re-issue passport'
export const REISSUING_TEXT = 'Re-issuing\u2026'
export const REISSUE_CONFIRM_LABEL = 'Yes, re-issue passport'
export const REISSUE_CANCEL_LABEL = 'Cancel'
export const REISSUE_WARNING = 'The old link and the old sticker will stop working. Print a new sticker after this.'
export const SWITCHED_OFF_TEXT = 'Passport is switched off'
export const SWITCHED_OFF_HELP = 'The link and the QR code do not open anything until the passport is switched on.'
export const STICKER_LINE = 'Scan for service history'
export const QR_LABEL = 'QR code for this passport'
export const PANEL_OFFLINE_REASON = "You're offline."
export const REISSUED_ANNOUNCEMENT = 'New passport issued. The old link no longer works.'
export const COPIED_ANNOUNCEMENT = 'Link copied.'
export const ERR_REISSUE_NOT_ALLOWED = 'Only an owner or manager can re-issue a passport.'
export const ERR_SAMPLE_PROTECTED = "The sample passport can't be changed."
export const ERR_CREATE_FAILED = "We couldn't create the passport. Try again."
export const ERR_REISSUE_FAILED = "We couldn't re-issue the passport. The old link still works."
export const ERR_COPY_FAILED = "We couldn't copy the link. Press and hold the address to copy it."

// ---- roles --------------------------------------------------------------------------------------
export type PanelRole = WorkshopRole | null | undefined

/** Staff roles may see the panel; a mechanic (or no role) sees nothing (Requirement 10.1, 10.2). */
export function isPassportStaff(role: PanelRole): boolean {
  return role === 'owner' || role === 'manager' || role === 'service_adviser'
}
/** Only owner and manager may re-issue (Requirement 11.1, 11.2); the database refuses anyone else too. */
export function canReissuePassport(role: PanelRole): boolean {
  return role === 'owner' || role === 'manager'
}

// ---- data shapes and the pure error mapping -----------------------------------------------------
export interface PassportInfo {
  token: string
  active: boolean
}
export type PassportErrorKind = 'create' | 'reissue'

function errorText(err: unknown): string {
  if (typeof err === 'string') return err
  if (err && typeof err === 'object') {
    const e = err as Record<string, unknown>
    return ['message', 'code', 'details', 'hint'].map((k) => (typeof e[k] === 'string' ? (e[k] as string) : '')).join(' ')
  }
  return ''
}
/** One friendly sentence per error token; the raw error text is never shown (Requirement 15.13). */
export function passportErrorMessage(kind: PassportErrorKind, err: unknown): string {
  const text = errorText(err)
  if (text.includes('demo_passport_protected')) return ERR_SAMPLE_PROTECTED
  if (kind === 'reissue') return text.includes('not_allowed') ? ERR_REISSUE_NOT_ALLOWED : ERR_REISSUE_FAILED
  return ERR_CREATE_FAILED
}

// ---- actions (injectable) and the handlers that use them ----------------------------------------
export interface PassportActions {
  /** Inserts the passport for the vehicle and returns it with its token. Throws when it fails. */
  create(vehicleId: string, workshopId: string): Promise<PassportInfo>
  /** Replaces the token and switches the passport on; returns the new token. Throws when it fails. */
  reissue(vehicleId: string): Promise<string>
  copy(text: string): Promise<void>
  print(): void
}

interface PassportBackend {
  from(table: 'vehicle_passports'): {
    insert(row: { vehicle_id: string; workshop_id: string; active: boolean }): PromiseLike<{ error: unknown }>
    select(columns: string): {
      eq(column: string, value: string): { maybeSingle(): PromiseLike<{ data: unknown; error: unknown }> }
    }
  }
  rpc(name: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: unknown }>
}

export const defaultPassportActions: PassportActions = {
  async create(vehicleId, workshopId) {
    const db = getBackend() as unknown as PassportBackend
    // The existing grant lets staff insert (vehicle_id, workshop_id, active); the database makes the token.
    const inserted = await db.from('vehicle_passports').insert({ vehicle_id: vehicleId, workshop_id: workshopId, active: true })
    if (inserted.error) throw inserted.error
    const read = await db.from('vehicle_passports').select('public_token, active').eq('vehicle_id', vehicleId).maybeSingle()
    if (read.error) throw read.error
    const row = read.data as { public_token?: unknown; active?: unknown } | null
    if (!row || typeof row.public_token !== 'string' || row.public_token === '') throw new Error('passport_unreadable')
    return { token: row.public_token, active: row.active !== false }
  },
  async reissue(vehicleId) {
    const db = getBackend() as unknown as PassportBackend
    const { data, error } = await db.rpc('reissue_vehicle_passport', { p_vehicle_id: vehicleId })
    if (error) throw error
    if (typeof data !== 'string' || data === '') throw new Error('passport_unreadable')
    return data
  },
  async copy(text) {
    if (typeof navigator === 'undefined' || !navigator.clipboard) throw new Error('clipboard_unavailable')
    await navigator.clipboard.writeText(text)
  },
  print() {
    if (typeof window !== 'undefined') window.print()
  },
}

export interface PanelOutcome {
  ok: boolean
  /** Set when a create or re-issue succeeded. */
  passport?: PassportInfo
  error: string | null
  announcement: string | null
}

export async function runCreate(
  actions: Pick<PassportActions, 'create'>,
  args: { vehicleId: string; workshopId: string; role: PanelRole; online: boolean },
): Promise<PanelOutcome> {
  if (!isPassportStaff(args.role)) return { ok: false, error: ERR_CREATE_FAILED, announcement: null }
  if (!args.online) return { ok: false, error: PANEL_OFFLINE_REASON, announcement: null }
  try {
    const passport = await actions.create(args.vehicleId, args.workshopId)
    return { ok: true, passport, error: null, announcement: null }
  } catch (err) {
    return { ok: false, error: passportErrorMessage('create', err), announcement: null }
  }
}

export async function runReissue(
  actions: Pick<PassportActions, 'reissue'>,
  args: { vehicleId: string; role: PanelRole; online: boolean },
): Promise<PanelOutcome> {
  if (!canReissuePassport(args.role)) return { ok: false, error: ERR_REISSUE_NOT_ALLOWED, announcement: null }
  if (!args.online) return { ok: false, error: PANEL_OFFLINE_REASON, announcement: null }
  try {
    const token = await actions.reissue(args.vehicleId)
    return { ok: true, passport: { token, active: true }, error: null, announcement: REISSUED_ANNOUNCEMENT }
  } catch (err) {
    return { ok: false, error: passportErrorMessage('reissue', err), announcement: null }
  }
}

export async function runCopy(actions: Pick<PassportActions, 'copy'>, address: string): Promise<PanelOutcome> {
  try {
    await actions.copy(address)
    return { ok: true, error: null, announcement: COPIED_ANNOUNCEMENT }
  } catch {
    return { ok: false, error: ERR_COPY_FAILED, announcement: null }
  }
}

// ---- helpers ------------------------------------------------------------------------------------
function isOnline(): boolean {
  return typeof navigator === 'undefined' ? true : navigator.onLine !== false
}
/** True while the browser has a connection; updates on the browser's online and offline events. */
export function useOnline(): boolean {
  const [online, setOnline] = useState(isOnline)
  useEffect(() => {
    const on = () => setOnline(true)
    const off = () => setOnline(false)
    window.addEventListener('online', on)
    window.addEventListener('offline', off)
    return () => {
      window.removeEventListener('online', on)
      window.removeEventListener('offline', off)
    }
  }, [])
  return online
}
/** The address a QR code opens: origin + path, then the hash route (Requirement 10.5). */
export function currentPassportBase(): string {
  return typeof location === 'undefined' ? '' : location.origin + location.pathname
}

/** One `<svg role="img">`: a light background and one path for all dark modules, 4-module quiet zone. */
export function PassportQr({ address }: { address: string }) {
  const { path, size } = qrPath(qrMatrix(address), 4)
  return (
    <svg className="pp-qr" role="img" aria-label={QR_LABEL} viewBox={`0 0 ${size} ${size}`} shapeRendering="crispEdges">
      <rect x="0" y="0" width={size} height={size} style={{ fill: 'var(--color-on-brand)' }} />
      <path d={path} style={{ fill: 'var(--color-on-volt)' }} />
    </svg>
  )
}

// ---- the view -----------------------------------------------------------------------------------
export interface PassportPanelViewProps {
  vehicleId: string
  role: PanelRole
  /** Null until a passport has been created for this vehicle. */
  passport: PassportInfo | null
  online: boolean
  /** origin + path (no hash); the address is built from it and the token. */
  base: string
  /** The plate with all but the last three characters hidden, for the sticker. Never the full plate. */
  maskedPlate?: string | null
  confirming?: boolean
  busy?: 'create' | 'reissue' | null
  /** True only while this panel's sticker is being printed (the print rules show just that sticker). */
  printing?: boolean
  error?: string | null
  announcement?: string | null
  onCreate?: () => void
  onCopy?: () => void
  onPrint?: () => void
  onAskReissue?: () => void
  onCancelReissue?: () => void
  onConfirmReissue?: () => void
}

export function PassportPanelView(props: PassportPanelViewProps) {
  const { vehicleId, role, passport, online, base, maskedPlate, confirming, busy, printing, error, announcement } = props
  const confirmRef = useRef<HTMLParagraphElement>(null)
  const reissueRef = useRef<HTMLButtonElement>(null)
  const wasConfirming = useRef(false)
  useEffect(() => {
    // Move focus into the confirmation, and back to the opener when it is dismissed.
    if (confirming) confirmRef.current?.focus()
    else if (wasConfirming.current) reissueRef.current?.focus()
    wasConfirming.current = !!confirming
  }, [confirming])

  if (!isPassportStaff(role)) return null

  const titleId = `pp-title-${vehicleId}`
  const offlineId = `pp-offline-${vehicleId}`
  const address = passport ? passportAddress(base, passport.token) : ''
  const showReissue = passport !== null && canReissuePassport(role)
  const disabledByOffline = !online

  return (
    <section className="pp" aria-labelledby={titleId} data-printing={printing ? 'true' : undefined}>
      <h3 className="pp-title" id={titleId}>{PANEL_TITLE}</h3>

      {passport === null && (
        <>
          <p className="pp-note">{LOCK_WARNING}</p>
          <div className="pp-actions">
            <button
              type="button"
              className="pp-btn pp-btn--primary"
              disabled={busy === 'create' || disabledByOffline}
              aria-describedby={disabledByOffline ? offlineId : undefined}
              onClick={props.onCreate}
            >
              {busy === 'create' ? CREATING_TEXT : CREATE_LABEL}
            </button>
          </div>
        </>
      )}

      {passport !== null && !passport.active && (
        <>
          <p className="pp-off" role="status">{SWITCHED_OFF_TEXT}</p>
          <p className="pp-note">{SWITCHED_OFF_HELP}</p>
        </>
      )}

      {passport !== null && passport.active && (
        <>
          <p className="pp-address">{address}</p>
          <div className="pp-actions">
            <button type="button" className="pp-btn" onClick={props.onCopy}>{COPY_LABEL}</button>
            <a className="pp-btn" href={`#/passport/${passport.token}`} target="_blank" rel="noopener noreferrer">{OPEN_LABEL}</a>
            <button type="button" className="pp-btn" onClick={props.onPrint}>{PRINT_LABEL}</button>
          </div>
          <div className="pp-sticker">
            <PassportQr address={address} />
            <p className="pp-sticker__line">{STICKER_LINE}</p>
            {maskedPlate ? <p className="pp-sticker__plate">{maskedPlate}</p> : null}
          </div>
        </>
      )}

      {showReissue && !confirming && (
        <div className="pp-actions">
          <button
            type="button"
            ref={reissueRef}
            className="pp-btn"
            disabled={busy === 'reissue' || disabledByOffline}
            aria-describedby={disabledByOffline ? offlineId : undefined}
            onClick={props.onAskReissue}
          >
            {busy === 'reissue' ? REISSUING_TEXT : REISSUE_LABEL}
          </button>
        </div>
      )}

      {showReissue && confirming && (
        <div className="pp-confirm" role="group" aria-label={REISSUE_LABEL}>
          <p className="pp-confirm__text" tabIndex={-1} ref={confirmRef}>{REISSUE_WARNING}</p>
          <div className="pp-actions">
            <button type="button" className="pp-btn" disabled={busy === 'reissue'} onClick={props.onCancelReissue}>
              {REISSUE_CANCEL_LABEL}
            </button>
            <button
              type="button"
              className="pp-btn pp-btn--primary"
              disabled={busy === 'reissue' || disabledByOffline}
              aria-describedby={disabledByOffline ? offlineId : undefined}
              onClick={props.onConfirmReissue}
            >
              {busy === 'reissue' ? REISSUING_TEXT : REISSUE_CONFIRM_LABEL}
            </button>
          </div>
        </div>
      )}

      {disabledByOffline && (passport === null || showReissue) && (
        <p className="pp-reason" id={offlineId} role="status">{PANEL_OFFLINE_REASON}</p>
      )}
      {error && <p className="pp-error" role="alert">{error}</p>}
      <p className="pp-live" aria-live="polite">{announcement ?? ''}</p>
    </section>
  )
}

// ---- the stateful panel -------------------------------------------------------------------------
export interface PassportPanelProps {
  vehicleId: string
  workshopId: string
  role: PanelRole
  /** The vehicle's passport as loaded by the screen, or null when none exists yet. */
  passport: PassportInfo | null
  online: boolean
  /** The masked plate for the sticker (use maskPlate from lib/passportLinks). Never the full plate. */
  maskedPlate?: string | null
  /** Defaults to location.origin + location.pathname. */
  base?: string
  actions?: PassportActions
  /** Called after a create or re-issue so the screen can refresh its own copy. */
  onChanged?: (passport: PassportInfo) => void
}

export function PassportPanel(props: PassportPanelProps) {
  // Hooks live in the inner component so a mechanic's render stays empty without breaking hook order.
  if (!isPassportStaff(props.role)) return null
  return <PassportPanelInner {...props} />
}

function PassportPanelInner(props: PassportPanelProps) {
  const { vehicleId, workshopId, role, online, maskedPlate, onChanged } = props
  const actions = props.actions ?? defaultPassportActions
  const [passport, setPassport] = useState<PassportInfo | null>(props.passport)
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState<'create' | 'reissue' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [announcement, setAnnouncement] = useState<string | null>(null)
  const [printing, setPrinting] = useState(false)

  useEffect(() => setPassport(props.passport), [props.passport])
  useEffect(() => {
    // Runs after the print-only attribute is on the page; window.print() blocks until the dialog closes.
    if (!printing) return
    actions.print()
    setPrinting(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [printing])

  const base = props.base ?? currentPassportBase()

  async function create() {
    if (busy) return
    setBusy('create')
    setError(null)
    setAnnouncement(null)
    const r = await runCreate(actions, { vehicleId, workshopId, role, online })
    if (r.ok && r.passport) {
      setPassport(r.passport)
      onChanged?.(r.passport)
    }
    setError(r.error)
    setBusy(null)
  }
  async function reissue() {
    if (busy) return
    setBusy('reissue')
    setError(null)
    setAnnouncement(null)
    const r = await runReissue(actions, { vehicleId, role, online })
    if (r.ok && r.passport) {
      setPassport(r.passport)
      onChanged?.(r.passport)
      setConfirming(false)
    }
    setError(r.error)
    setAnnouncement(r.announcement)
    setBusy(null)
  }
  async function copy() {
    if (!passport) return
    setError(null)
    const r = await runCopy(actions, passportAddress(base, passport.token))
    setError(r.error)
    setAnnouncement(r.announcement)
  }

  return (
    <PassportPanelView
      vehicleId={vehicleId}
      role={role}
      passport={passport}
      online={online}
      base={base}
      maskedPlate={maskedPlate}
      confirming={confirming}
      busy={busy}
      printing={printing}
      error={error}
      announcement={announcement}
      onCreate={() => void create()}
      onCopy={() => void copy()}
      onPrint={() => setPrinting(true)}
      onAskReissue={() => {
        setError(null)
        setAnnouncement(null)
        setConfirming(true)
      }}
      onCancelReissue={() => setConfirming(false)}
      onConfirmReissue={() => void reissue()}
    />
  )
}

export default PassportPanel

// Correcting a locked service record (service-passport task 15; Requirements 12.3, 12.4, 13.1 to 13.4,
// 13.15, 13.18 to 13.20). Plain functions with no React, so the sheet, the history list and the tests share
// one set of rules. The database (correct_service_record) is the authority; this file only prepares the
// call, decides what to show, and turns every failure into one friendly sentence.
import type { ServiceHistoryRow, ServiceRecordClient } from '../serviceRecords'
import { isValidInterval, MAX_INTERVAL_LABEL } from '../serviceRecords'
import type { WorkshopRole } from '../workshops'
import { validateVoidReason } from './readings'

// ---- words --------------------------------------------------------------------------------------
export const LOCKED_LABEL = 'Locked: on the vehicle passport'
export const CORRECT_ACTION_LABEL = 'Correct this record'
export const CORRECTED_LABEL = 'Corrected'
export const CORRECTED_ANNOUNCEMENT = 'Record corrected.'
export const CORRECTION_OFFLINE_REASON = "You're offline."
export const ERR_REASON_INVALID = 'Write a short reason, between 3 and 200 characters.'
export const ERR_NOT_ALLOWED = 'Only an owner or manager can correct a record.'
export const ERR_NOT_CORRECTABLE =
  "This record can't be corrected. It may already have been corrected, or its vehicle has no passport."
export const ERR_DETAILS_INVALID = 'Enter the type of service and the date it was done.'
export const ERR_RECORD_LOCKED =
  "This record is on the vehicle passport, so it can't be edited. Use Correct this record."
export const ERR_CORRECTION_FAILED = "We couldn't correct this record. Nothing was changed. Please try again."
export const ERR_MILEAGE_INVALID = 'Enter a mileage of 0 or more, or leave it empty.'
export const ERR_INTERVAL_INVALID = `The service interval can be at most 4,000 km or ${MAX_INTERVAL_LABEL}. Edit it to within these limits.`

// ---- roles and lock state -----------------------------------------------------------------------
/** Only owner and manager may correct (Requirements 12.4, 13.1); the database refuses anyone else too. */
export function canCorrectRecords(role: WorkshopRole | null | undefined): boolean {
  return role === 'owner' || role === 'manager'
}

/** A locked record is a completed, not-yet-replaced record of a vehicle that has a passport. */
export function isLockedRecord(row: Pick<ServiceHistoryRow, 'status' | 'replaced_at'>, vehicleHasPassport: boolean): boolean {
  return vehicleHasPassport && row.status === 'completed' && !row.replaced_at
}

// ---- corrected details --------------------------------------------------------------------------
export interface CorrectionDetails {
  serviceType: string
  lastServiceDate: string
  lastServiceMileage: string
  mileageInterval: string
  serviceIntervalDays: string
}

const asText = (n: number | null | undefined) => (n === null || n === undefined ? '' : String(n))

/** The sheet opens with the record's own values, so a manager changes only what was wrong. */
export function detailsFromRecord(row: ServiceHistoryRow): CorrectionDetails {
  return {
    serviceType: row.service_type ?? '',
    lastServiceDate: row.last_service_date ?? '',
    lastServiceMileage: asText(row.last_service_mileage),
    mileageInterval: asText(row.mileage_interval),
    serviceIntervalDays: asText(row.service_interval_days),
  }
}

/** A friendly refusal for the corrected details, or null when they can be sent. */
export function validateCorrectionDetails(d: CorrectionDetails): string | null {
  if (!d.serviceType.trim() || !d.lastServiceDate.trim()) return ERR_DETAILS_INVALID
  if (d.lastServiceMileage.trim()) {
    const m = Number(d.lastServiceMileage)
    if (!Number.isInteger(m) || m < 0) return ERR_MILEAGE_INVALID
  }
  if (d.mileageInterval.trim() || d.serviceIntervalDays.trim()) {
    if (!isValidInterval(Number(d.mileageInterval), Number(d.serviceIntervalDays))) return ERR_INTERVAL_INVALID
  }
  return null
}

// ---- error mapping ------------------------------------------------------------------------------
function errorText(err: unknown): string {
  if (typeof err === 'string') return err
  if (err && typeof err === 'object') {
    const e = err as Record<string, unknown>
    return ['message', 'code', 'details', 'hint'].map((k) => (typeof e[k] === 'string' ? (e[k] as string) : '')).join(' ')
  }
  return ''
}

/** One friendly sentence per error token; the raw error text is never shown (Requirement 13.20). */
export function correctionErrorMessage(err: unknown): string {
  const text = errorText(err)
  if (text.includes('reason_invalid')) return ERR_REASON_INVALID
  if (text.includes('not_allowed')) return ERR_NOT_ALLOWED
  if (text.includes('not_correctable')) return ERR_NOT_CORRECTABLE
  if (text.includes('details_invalid')) return ERR_DETAILS_INVALID
  if (text.includes('record_locked')) return ERR_RECORD_LOCKED
  return ERR_CORRECTION_FAILED
}

// ---- the call -----------------------------------------------------------------------------------
export interface CorrectionRequest {
  recordId: string
  reason: string
  withdraw: boolean
  details: CorrectionDetails
}
export type CorrectionOutcome = { ok: true } | { ok: false; message: string }

/** Checks the reason and details, then calls correct_service_record. Any failure leaves every record as it was. */
export async function correctServiceRecord(
  client: Pick<ServiceRecordClient, 'rpc'>,
  req: CorrectionRequest,
): Promise<CorrectionOutcome> {
  const reason = validateVoidReason(req.reason)
  if (!reason.ok) return { ok: false, message: reason.message }
  if (!req.withdraw) {
    const refusal = validateCorrectionDetails(req.details)
    if (refusal) return { ok: false, message: refusal }
  }
  const d = req.details
  const num = (s: string) => (s.trim() ? Number(s) : null)
  try {
    const { error } = await client.rpc('correct_service_record', {
      p_record_id: req.recordId,
      p_reason: reason.reason,
      p_withdraw: req.withdraw,
      p_service_type: req.withdraw ? null : d.serviceType.trim(),
      p_last_service_date: req.withdraw ? null : d.lastServiceDate.trim(),
      p_last_service_mileage: req.withdraw ? null : num(d.lastServiceMileage),
      p_service_interval_days: req.withdraw ? null : num(d.serviceIntervalDays),
      p_mileage_interval: req.withdraw ? null : num(d.mileageInterval),
    })
    if (error) return { ok: false, message: correctionErrorMessage(error) }
    return { ok: true }
  } catch (err) {
    return { ok: false, message: correctionErrorMessage(err) }
  }
}

// ---- corrected records (management only) --------------------------------------------------------
export interface CorrectionRow {
  record_id: string
  kind: 'replaced' | 'withdrawn' | string
  reason: string
  corrected_by: string
  corrected_at: string
}

/** Reads the corrections for some records. The database shows these rows to owner and manager only,
 * so any other role gets an empty list. */
export async function listCorrections(
  client: Pick<ServiceRecordClient, 'from'>,
  recordIds: readonly string[],
): Promise<Record<string, CorrectionRow>> {
  if (recordIds.length === 0) return {}
  const { data, error } = await client
    .from('service_record_corrections')
    .select('record_id, kind, reason, corrected_by, corrected_at')
    .in('record_id', [...recordIds])
  const out: Record<string, CorrectionRow> = {}
  if (error || !data) return out
  for (const row of data as unknown as CorrectionRow[]) out[row.record_id] = row
  return out
}

/** Who corrected a record. The app has no names for workshop users, so it is "you" or "an owner or manager". */
export function correctedByLabel(correctedBy: string | null | undefined, currentUserId: string | null | undefined): string {
  return correctedBy && currentUserId && correctedBy === currentUserId ? 'you' : 'an owner or manager'
}

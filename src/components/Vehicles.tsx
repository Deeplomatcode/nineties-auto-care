import { useState } from 'react'
import type { VehicleDetails, VehicleInput, VehicleSummary } from '../vehicles'
import { VEHICLE_USE_LABELS, VEHICLE_USE_OPTIONS } from '../vehicles'
import type { ServiceHistoryRow } from '../serviceRecords'
import { formatDisplayDate, formatLagosDateTime } from '../lib/display'
import type { WorkshopRole } from '../workshops'
import { DueStatusBadge } from './DueStatusBadge'
import { BodyTypeSelect, toBodyType } from './BodyTypeSelect'
import {
  canCorrectRecords, correctedByLabel, isLockedRecord, CORRECT_ACTION_LABEL, CORRECTED_LABEL,
  CORRECTION_OFFLINE_REASON, LOCKED_LABEL, type CorrectionRow,
} from '../lib/correction'

export interface VehiclesListViewProps {
  vehicles: VehicleSummary[]
  /** Keyed by vehicle id; a vehicle with no entry here is treated as "not loaded yet", not "no history". */
  historyByVehicle?: Record<string, ServiceHistoryRow[]>
  /** The signed-in role. "Correct this record" and the corrected details show to owner and manager only. */
  role?: WorkshopRole | null
  /** Vehicle ids that have a passport; their completed records are locked. */
  passportVehicleIds?: ReadonlySet<string>
  /** Corrections by record id; the database returns rows to owner and manager only. */
  corrections?: Record<string, CorrectionRow>
  currentUserId?: string | null
  /** False while the browser is offline: "Correct this record" is disabled with the reason. */
  online?: boolean
  /** What the polite live region says, for example "Record corrected." once a correction has saved. */
  announcement?: string
  /** The vehicle the announcement belongs to; when omitted every vehicle's region carries it. */
  announcementVehicleId?: string
  onAddNew?: () => void
  onEdit?: (vehicleId: string) => void
  onRecordService?: (vehicleId: string) => void
  onCorrect?: (row: ServiceHistoryRow) => void
}

/** One vehicle's service history, latest first, with its due status (Overdue/Due soon/OK, from
 * whichever of date or mileage comes first) and the next due date/mileage from the generated
 * columns. Shown inline under the vehicle row it belongs to. */
function ServiceHistory({
  vehicleId, history, currentMileage, role, hasPassport, corrections, currentUserId, online, announcement, onCorrect,
}: {
  vehicleId: string
  history: ServiceHistoryRow[]
  currentMileage: number | null
  role?: WorkshopRole | null
  hasPassport: boolean
  corrections?: Record<string, CorrectionRow>
  currentUserId?: string | null
  online: boolean
  announcement?: string
  onCorrect?: (row: ServiceHistoryRow) => void
}) {
  if (history.length === 0) return <p className="auth-note">No service history yet.</p>
  const latest = history[0]
  const management = canCorrectRecords(role)
  const offlineId = `correct-offline-${vehicleId}`
  const anyLocked = history.some((h) => isLockedRecord(h, hasPassport))
  return (
    <div className="auth-note" id={`service-history-${vehicleId}`} tabIndex={-1}>
      {hasPassport && <p className="service-history__live" role="status" aria-live="polite">{announcement ?? ''}</p>}
      <DueStatusBadge
        due={{ nextDueDate: latest.next_due_date, nextDueMileage: latest.next_due_mileage, currentMileage }}
      />
      {(latest.next_due_date || latest.next_due_mileage) && (
        <p>
          Next due: {formatDisplayDate(latest.next_due_date)}
          {latest.next_due_mileage ? ` or ${latest.next_due_mileage.toLocaleString()} km` : ''}, whichever comes first.
        </p>
      )}
      {management && !online && anyLocked && <p id={offlineId} className="service-history__reason">{CORRECTION_OFFLINE_REASON}</p>}
      <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
        {history.map((h) => {
          const locked = isLockedRecord(h, hasPassport)
          const correction = corrections?.[h.id]
          // Every role sees that a record was corrected; only owner and manager see why, by whom and when.
          const corrected = correction !== undefined || Boolean(h.replaced_at)
          return (
            <li key={h.id} className={corrected ? 'service-history__item service-history__item--corrected' : 'service-history__item'}>
              <p className="service-history__line">
                {formatDisplayDate(h.last_service_date)} — {h.service_type ?? 'Service'}
                {h.last_service_mileage ? ` at ${h.last_service_mileage.toLocaleString()} km` : ''}
                {corrected && <span className="service-history__mark"> {'\u00b7'} {CORRECTED_LABEL}</span>}
              </p>
              {corrected && management && correction && (
                <p className="service-history__note">
                  Reason: {correction.reason}. Corrected by {correctedByLabel(correction.corrected_by, currentUserId)} on{' '}
                  {formatLagosDateTime(correction.corrected_at)}.
                </p>
              )}
              {locked && <p className="service-history__status">{LOCKED_LABEL}</p>}
              {locked && management && (
                <button
                  type="button"
                  id={`correct-record-${h.id}`}
                  className="app-tap auth-button"
                  disabled={!online}
                  aria-describedby={!online ? offlineId : undefined}
                  onClick={() => onCorrect?.(h)}
                >
                  {CORRECT_ACTION_LABEL}
                </button>
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}

export const NO_VEHICLES_TEXT = "No vehicles yet. Add this customer's car, then record its service to start reminders."

/** Vehicles belonging to one customer (shown on the customer detail screen). No delete control
 * anywhere (Requirement 6.1/6.4): only edit and record-a-service actions exist per vehicle. */
export function VehiclesListView({
  vehicles, historyByVehicle, role, passportVehicleIds, corrections, currentUserId, online = true, announcement, announcementVehicleId,
  onAddNew, onEdit, onRecordService, onCorrect,
}: VehiclesListViewProps) {
  return (
    <section className="auth-section" aria-labelledby="vehicles-title">
      <h2 id="vehicles-title" className="auth-h2">Vehicles</h2>
      <ul className="auth-form" style={{ listStyle: 'none', padding: 0, margin: 0 }}>
        {vehicles.map((v) => (
          <li key={v.id} style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
            <div style={{ display: 'flex', gap: 'var(--space-2)', alignItems: 'center' }}>
              <span style={{ flex: 1 }}>
                {[v.make, v.model].filter(Boolean).join(' ') || 'Vehicle'}
                {v.plate_normalised ? ` · ${v.plate_normalised}` : ''}
                {v.vehicle_use ? ` · ${VEHICLE_USE_LABELS[v.vehicle_use as keyof typeof VEHICLE_USE_LABELS] ?? v.vehicle_use}` : ''}
              </span>
              <button type="button" className="app-tap auth-button" onClick={() => onEdit?.(v.id)}>
                Edit
              </button>
              <button type="button" className="app-tap auth-button" onClick={() => onRecordService?.(v.id)}>
                Record service
              </button>
            </div>
            {historyByVehicle?.[v.id] && (
              <ServiceHistory
                vehicleId={v.id}
                history={historyByVehicle[v.id]}
                currentMileage={v.current_mileage}
                role={role}
                hasPassport={passportVehicleIds?.has(v.id) ?? false}
                corrections={corrections}
                currentUserId={currentUserId}
                online={online}
                announcement={announcementVehicleId === undefined || announcementVehicleId === v.id ? announcement : ''}
                onCorrect={onCorrect}
              />
            )}
          </li>
        ))}
      </ul>
      {vehicles.length === 0 && <p>{NO_VEHICLES_TEXT}</p>}
      <button type="button" className="app-tap auth-button auth-button--primary" onClick={onAddNew}>
        Add a vehicle
      </button>
    </section>
  )
}

export interface VehicleFormProps {
  initial?: VehicleDetails
  busy?: boolean
  error?: string | null
  /** The signed-in role; the body type choice shows only for owner, manager and service adviser. */
  role?: WorkshopRole | null
  onSubmit?: (input: VehicleInput) => void
  onCancel?: () => void
}

const emptyInput: VehicleInput = {
  make: '', model: '', year: '', vehicleUse: 'private', plate: '', vin: '', fuelType: '', bodyType: '', currentMileage: '', notes: '',
}

/** Add/edit a vehicle (Requirement 6.1, 6.3, 6.4, 6.5). No delete control. */
export function VehicleForm({ initial, busy, error, role, onSubmit, onCancel }: VehicleFormProps) {
  const [input, setInput] = useState<VehicleInput>(
    initial
      ? {
          make: initial.make ?? '', model: initial.model ?? '', year: initial.year ? String(initial.year) : '',
          vehicleUse: (initial.vehicle_use as VehicleInput['vehicleUse']) ?? 'private',
          plate: initial.plate_normalised ?? '', vin: initial.vin ?? '', fuelType: initial.fuel_type ?? '',
          bodyType: toBodyType(initial.body_type),
          currentMileage: initial.current_mileage !== null ? String(initial.current_mileage) : '', notes: initial.notes ?? '',
        }
      : emptyInput,
  )
  const set = (k: keyof VehicleInput) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setInput((i) => ({ ...i, [k]: e.target.value }))

  return (
    <form
      className="auth-form"
      noValidate
      aria-labelledby="vehicle-form-title"
      onSubmit={(e) => {
        e.preventDefault()
        onSubmit?.(input)
      }}
    >
      <h2 id="vehicle-form-title" className="auth-h2">{initial ? 'Edit vehicle' : 'Add a vehicle'}</h2>
      <div className="auth-field">
        <label htmlFor="vehicle-make">Make</label>
        <input id="vehicle-make" name="make" type="text" value={input.make} onChange={set('make')} />
      </div>
      <div className="auth-field">
        <label htmlFor="vehicle-model">Model</label>
        <input id="vehicle-model" name="model" type="text" value={input.model} onChange={set('model')} />
      </div>
      <div className="auth-field">
        <label htmlFor="vehicle-year">Year</label>
        <input id="vehicle-year" name="year" type="number" inputMode="numeric" value={input.year} onChange={set('year')} />
      </div>
      <div className="auth-field">
        <label htmlFor="vehicle-use">How is this vehicle used?</label>
        <select
          id="vehicle-use" name="vehicleUse" className="auth-select"
          value={input.vehicleUse}
          onChange={(e) => setInput((i) => ({ ...i, vehicleUse: e.target.value as VehicleInput['vehicleUse'] }))}
        >
          {VEHICLE_USE_OPTIONS.map((v) => (
            <option key={v} value={v}>{VEHICLE_USE_LABELS[v]}</option>
          ))}
        </select>
      </div>
      <div className="auth-field">
        <label htmlFor="vehicle-fuel-type">Fuel type</label>
        <select
          id="vehicle-fuel-type" name="fuelType" className="auth-select"
          value={input.fuelType} onChange={(e) => setInput((i) => ({ ...i, fuelType: e.target.value }))}
        >
          <option value="">Not set</option>
          <option value="Petrol">Petrol</option>
          <option value="Diesel">Diesel</option>
          <option value="Hybrid">Hybrid</option>
          <option value="Electric">Electric</option>
          <option value="Other">Other</option>
        </select>
      </div>
      <BodyTypeSelect
        role={role}
        value={toBodyType(input.bodyType)}
        onChange={(bodyType) => setInput((i) => ({ ...i, bodyType }))}
      />
      <div className="auth-field">
        <label htmlFor="vehicle-plate">Plate number</label>
        <input id="vehicle-plate" name="plate" type="text" value={input.plate} onChange={set('plate')} />
      </div>
      <div className="auth-field">
        <label htmlFor="vehicle-vin">VIN (optional)</label>
        <input id="vehicle-vin" name="vin" type="text" value={input.vin} onChange={set('vin')} />
      </div>
      <div className="auth-field">
        <label htmlFor="vehicle-mileage">Current mileage (km)</label>
        <input id="vehicle-mileage" name="currentMileage" type="number" inputMode="numeric" value={input.currentMileage} onChange={set('currentMileage')} />
      </div>
      <div className="auth-field">
        <label htmlFor="vehicle-notes">Notes</label>
        <textarea id="vehicle-notes" name="notes" value={input.notes} onChange={set('notes')} />
      </div>
      {error && <p className="auth-error" role="alert">{error}</p>}
      <button type="submit" className="app-tap auth-button auth-button--primary" disabled={busy}>
        {busy ? 'Saving…' : 'Save vehicle'}
      </button>
      {onCancel && (
        <button type="button" className="app-tap auth-button" onClick={onCancel}>
          Cancel
        </button>
      )}
    </form>
  )
}

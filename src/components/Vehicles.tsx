import { useState } from 'react'
import type { VehicleDetails, VehicleInput, VehicleSummary } from '../vehicles'
import { VEHICLE_USE_LABELS, VEHICLE_USE_OPTIONS } from '../vehicles'
import type { ServiceHistoryRow } from '../serviceRecords'
import { formatDisplayDate } from '../lib/display'
import type { WorkshopRole } from '../workshops'
import { DueStatusBadge } from './DueStatusBadge'
import { BodyTypeSelect, toBodyType } from './BodyTypeSelect'

export interface VehiclesListViewProps {
  vehicles: VehicleSummary[]
  /** Keyed by vehicle id; a vehicle with no entry here is treated as "not loaded yet", not "no history". */
  historyByVehicle?: Record<string, ServiceHistoryRow[]>
  onAddNew?: () => void
  onEdit?: (vehicleId: string) => void
  onRecordService?: (vehicleId: string) => void
}

/** One vehicle's service history, latest first, with its due status (Overdue/Due soon/OK, from
 * whichever of date or mileage comes first) and the next due date/mileage from the generated
 * columns. Shown inline under the vehicle row it belongs to. */
function ServiceHistory({ history, currentMileage }: { history: ServiceHistoryRow[]; currentMileage: number | null }) {
  if (history.length === 0) return <p className="auth-note">No service history yet.</p>
  const latest = history[0]
  return (
    <div className="auth-note">
      <DueStatusBadge
        due={{ nextDueDate: latest.next_due_date, nextDueMileage: latest.next_due_mileage, currentMileage }}
      />
      {(latest.next_due_date || latest.next_due_mileage) && (
        <p>
          Next due: {formatDisplayDate(latest.next_due_date)}
          {latest.next_due_mileage ? ` or ${latest.next_due_mileage.toLocaleString()} km` : ''}, whichever comes first.
        </p>
      )}
      <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
        {history.map((h) => (
          <li key={h.id}>
            {formatDisplayDate(h.last_service_date)} — {h.service_type ?? 'Service'}
            {h.last_service_mileage ? ` at ${h.last_service_mileage.toLocaleString()} km` : ''}
          </li>
        ))}
      </ul>
    </div>
  )
}

/** Vehicles belonging to one customer (shown on the customer detail screen). No delete control
 * anywhere (Requirement 6.1/6.4): only edit and record-a-service actions exist per vehicle. */
export function VehiclesListView({ vehicles, historyByVehicle, onAddNew, onEdit, onRecordService }: VehiclesListViewProps) {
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
            {historyByVehicle?.[v.id] && <ServiceHistory history={historyByVehicle[v.id]} currentMileage={v.current_mileage} />}
          </li>
        ))}
      </ul>
      {vehicles.length === 0 && <p>No vehicles yet.</p>}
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

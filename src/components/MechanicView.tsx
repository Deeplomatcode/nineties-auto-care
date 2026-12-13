import { useState } from 'react'
import type { MechanicServiceRecordRow, MechanicVehicleRow } from '../mechanicView'
import { formatDisplayDate } from '../lib/display'
import { DueStatusBadge } from './DueStatusBadge'

export interface MechanicViewProps {
  vehicles: MechanicVehicleRow[]
  selectedVehicleId: string | null
  records: MechanicServiceRecordRow[]
  busy?: boolean
  error?: string | null
  onSelectVehicle?: (vehicleId: string) => void
  onAddReading?: (readingKm: string) => void
}

/**
 * Read-only vehicles and service records (Requirement 8.1); no customer name, phone, consent
 * status or cost value anywhere on this screen (Requirement 8.4) — there is nothing here to
 * render those from: the data it is given never includes them (Requirement 8.3).
 */
export function MechanicView({
  vehicles, selectedVehicleId, records, busy, error, onSelectVehicle, onAddReading,
}: MechanicViewProps) {
  const [reading, setReading] = useState('')
  const selectedVehicle = vehicles.find((v) => v.id === selectedVehicleId) ?? null
  // Latest service record (query already orders by last_service_date descending).
  const latestRecord = records[0] ?? null

  return (
    <section className="auth auth-wide" aria-labelledby="mechanic-title">
      <h1 id="mechanic-title">Vehicles</h1>
      <ul className="auth-form" style={{ listStyle: 'none', padding: 0, margin: 0 }}>
        {vehicles.map((v) => (
          <li key={v.id}>
            <button
              type="button"
              className="app-tap auth-button"
              aria-pressed={v.id === selectedVehicleId}
              onClick={() => onSelectVehicle?.(v.id)}
            >
              {[v.make, v.model].filter(Boolean).join(' ') || 'Vehicle'}
              {v.plate_normalised ? ` · ${v.plate_normalised}` : ''}
            </button>
          </li>
        ))}
      </ul>
      {selectedVehicleId && (
        <section className="auth-section" aria-labelledby="mechanic-history-title">
          <h2 id="mechanic-history-title" className="auth-h2">Service history</h2>
          {latestRecord && (
            <DueStatusBadge
              due={{
                nextDueDate: latestRecord.next_due_date,
                nextDueMileage: latestRecord.next_due_mileage,
                currentMileage: selectedVehicle?.current_mileage ?? null,
              }}
            />
          )}
          <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
            {records.map((r) => (
              <li key={r.id}>
                {r.service_type ?? 'Service'} — {formatDisplayDate(r.last_service_date)} — {r.status ?? 'unknown status'}
              </li>
            ))}
          </ul>
          {records.length === 0 && <p>No service history yet.</p>}

          <form
            className="auth-form"
            noValidate
            onSubmit={(e) => {
              e.preventDefault()
              onAddReading?.(reading)
            }}
          >
            <div className="auth-field">
              <label htmlFor="mechanic-reading">Add mileage reading (km)</label>
              <input id="mechanic-reading" name="reading" type="number" inputMode="numeric" value={reading} onChange={(e) => setReading(e.target.value)} />
            </div>
            {error && <p className="auth-error" role="alert">{error}</p>}
            <button type="submit" className="app-tap auth-button auth-button--primary" disabled={busy}>
              {busy ? 'Saving…' : 'Add reading'}
            </button>
          </form>
        </section>
      )}
    </section>
  )
}

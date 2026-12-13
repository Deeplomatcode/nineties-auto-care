import { useEffect, useState } from 'react'
import { getBackend } from '../backend'
import { getSessionWorkshop } from '../session'
import { addMechanicReading, listMechanicServiceRecords, listMechanicVehicles, type MechanicServiceRecordRow, type MechanicVehicleRow } from '../mechanicView'
import { MechanicView } from './MechanicView'

/** Container for #/mechanic (Requirement 8). */
export default function MechanicScreen() {
  const workshop = getSessionWorkshop()
  const [vehicles, setVehicles] = useState<MechanicVehicleRow[]>([])
  const [selected, setSelected] = useState<string | null>(null)
  const [records, setRecords] = useState<MechanicServiceRecordRow[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!workshop) return
    listMechanicVehicles(getBackend(), workshop.id).then((r) => setVehicles(r.vehicles))
  }, [workshop?.id])

  if (!workshop) return <p role="status" aria-live="polite">Loading…</p>

  return (
    <MechanicView
      vehicles={vehicles}
      selectedVehicleId={selected}
      records={records}
      busy={busy}
      error={error}
      onSelectVehicle={async (vehicleId) => {
        setSelected(vehicleId)
        setError(null)
        const r = await listMechanicServiceRecords(getBackend(), vehicleId)
        setRecords(r.records)
        if (r.error) setError(r.error)
      }}
      onAddReading={async (readingKm) => {
        if (!selected) return
        setBusy(true)
        setError(null)
        const r = await addMechanicReading(getBackend(), workshop.id, selected, readingKm)
        setError(r.error)
        setBusy(false)
      }}
    />
  )
}

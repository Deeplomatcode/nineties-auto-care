import { Fragment, useEffect, useState } from 'react'
import { getBackend } from '../backend'
import { getSessionCountryCode, getSessionRole, getSessionUser, getSessionWorkshop } from '../session'
import {
  editCustomer, getCurrentConsents, getCustomer, recordConsent,
  type ConsentPurpose, type ConsentStatus, type CurrentConsent, type CustomerDetails, type CustomerInput,
} from '../customers'
import { addVehicle, editVehicle, getVehicle, listVehiclesForCustomer, type VehicleDetails, type VehicleInput, type VehicleSummary } from '../vehicles'
import { getLatestMileage, listServiceHistory, submitServiceRecord, type ServiceHistoryRow, type ServiceRecordInput } from '../serviceRecords'
import { CustomerForm, ConsentSection } from './Customers'
import { VehicleForm, VehiclesListView, type VehicleFormProps } from './Vehicles'
import { ServiceRecordForm } from './ServiceRecordForm'
import ReadingHistory from './ReadingHistory'
import PassportPanel, { useOnline, type PassportInfo } from './PassportPanel'
import { toLocalPhoneFormat } from '../lib/display'
import { maskPlate } from '../lib/passportLinks'
import CorrectRecordSheet from './CorrectRecordSheet'
import CustomerLoadError, { CUSTOMER_LOAD_FAILED } from './CustomerLoadError'
import { canCorrectRecords, CORRECTED_ANNOUNCEMENT, listCorrections, type CorrectionRow } from '../lib/correction'

export interface CustomerDetailScreenProps {
  customerId: string
}

type View = 'detail' | 'edit-customer' | 'add-vehicle' | { editVehicle: string } | { serviceRecord: string }

/** Container for #/customers/:id (Requirement 5.3, 6.1, 6.3, 6.4, 7). */
export default function CustomerDetailScreen({ customerId }: CustomerDetailScreenProps) {
  const workshop = getSessionWorkshop()
  const role = getSessionRole()
  const [customer, setCustomer] = useState<CustomerDetails | null>(null)
  const [vehicles, setVehicles] = useState<VehicleSummary[]>([])
  const [historyByVehicle, setHistoryByVehicle] = useState<Record<string, ServiceHistoryRow[]>>({})
  const [passportByVehicle, setPassportByVehicle] = useState<Record<string, PassportInfo>>({})
  const online = useOnline()
  const [corrections, setCorrections] = useState<Record<string, CorrectionRow>>({})
  const [correctTarget, setCorrectTarget] = useState<{ vehicleId: string; row: ServiceHistoryRow } | null>(null)
  const [correctionNote, setCorrectionNote] = useState<{ vehicleId: string; text: string } | null>(null)
  const [consents, setConsents] = useState<CurrentConsent[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [view, setView] = useState<View>('detail')
  const [busy, setBusy] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [success, setSuccess] = useState<string | null>(null)

  async function load(quiet = false) {
    if (!quiet) setLoading(true)
    try {
      await loadAll()
    } catch {
      // A thrown network error must not leave the page on "Loading…" for ever.
      setCustomer(null)
      setError(CUSTOMER_LOAD_FAILED)
      setLoading(false)
    }
  }
  async function loadAll() {
    const [c, v, k] = await Promise.all([
      getCustomer(getBackend(), customerId),
      listVehiclesForCustomer(getBackend(), customerId),
      getCurrentConsents(getBackend(), customerId),
    ])
    setCustomer(c.customer)
    setVehicles(v.vehicles)
    setConsents(k.consents)
    setError(c.error ?? v.error ?? k.error)
    const histories = await Promise.all(v.vehicles.map((veh) => listServiceHistory(getBackend(), veh.id)))
    const byVehicle: Record<string, ServiceHistoryRow[]> = {}
    v.vehicles.forEach((veh, i) => {
      byVehicle[veh.id] = histories[i].history
    })
    setHistoryByVehicle(byVehicle)
    // Who corrected a record, and why, is read only for owner and manager (the database shows nobody else these rows).
    const replacedIds = Object.values(byVehicle).flat().filter((h) => h.replaced_at).map((h) => h.id)
    setCorrections(canCorrectRecords(role) ? await listCorrections(getBackend(), replacedIds) : {})
    // One read for every vehicle's passport. If it fails the map stays empty and the panel offers "Create passport".
    const passports: Record<string, PassportInfo> = {}
    if (v.vehicles.length > 0) {
      const p = await getBackend()
        .from('vehicle_passports')
        .select('vehicle_id, public_token, active')
        .in('vehicle_id', v.vehicles.map((veh) => veh.id))
      if (!p.error) {
        for (const row of (p.data ?? []) as unknown as Array<{ vehicle_id: string; public_token: string; active: boolean }>) {
          if (row.public_token) passports[row.vehicle_id] = { token: row.public_token, active: row.active !== false }
        }
      }
    }
    setPassportByVehicle(passports)
    setLoading(false)
  }

  useEffect(() => {
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customerId])

  if (!workshop) return <p role="status" aria-live="polite">Loading…</p>

  if (role === 'mechanic') {
    return (
      <section className="auth" aria-labelledby="customer-detail-no-access-title">
        <h1 id="customer-detail-no-access-title">Not available</h1>
        <p>This screen is not available for your role. Try the <a className="auth-link" href="#/mechanic">mechanic view</a>.</p>
      </section>
    )
  }

  if (loading) return <p role="status" aria-live="polite">Loading…</p>
  if (!customer) return <CustomerLoadError message={error} onRetry={() => void load()} />

  if (view === 'edit-customer') {
    return (
      <CustomerForm
        initial={customer}
        busy={busy}
        error={formError}
        onSubmit={async (input: CustomerInput) => {
          setBusy(true)
          setFormError(null)
          const r = await editCustomer(getBackend(), customerId, input, getSessionCountryCode())
          if (r.customer) {
            setCustomer(r.customer)
            setView('detail')
          } else {
            setFormError(r.error)
          }
          setBusy(false)
        }}
        onCancel={() => setView('detail')}
      />
    )
  }

  if (view === 'add-vehicle') {
    return (
      <VehicleForm
        role={role}
        busy={busy}
        error={formError}
        onSubmit={async (input: VehicleInput) => {
          setBusy(true)
          setFormError(null)
          const r = await addVehicle(getBackend(), workshop.id, customerId, input)
          if (r.vehicle) {
            setView('detail')
            await load()
          } else {
            setFormError(r.error)
          }
          setBusy(false)
        }}
        onCancel={() => setView('detail')}
      />
    )
  }

  if (typeof view === 'object' && 'editVehicle' in view) {
    const vehicleId = view.editVehicle
    return (
      <EditVehicleForm
        vehicleId={vehicleId}
        role={role}
        busy={busy}
        error={formError}
        onSaved={async () => {
          setView('detail')
          await load()
        }}
        onCancel={() => setView('detail')}
        setBusy={setBusy}
        setFormError={setFormError}
      />
    )
  }

  if (typeof view === 'object' && 'serviceRecord' in view) {
    return (
      <ServiceRecordFormForVehicle
        vehicleId={view.serviceRecord}
        countryCode={getSessionCountryCode()}
        busy={busy}
        error={formError}
        onCancel={() => setView('detail')}
        onSubmit={async (input: ServiceRecordInput) => {
          setBusy(true)
          setFormError(null)
          const r = await submitServiceRecord(getBackend(), workshop.id, view.serviceRecord, input)
          if (r.result) {
            setView('detail')
            setSuccess('Service saved.')
            await load()
          } else {
            setFormError(r.error)
          }
          setBusy(false)
        }}
      />
    )
  }

  return (
    <section className="auth auth-wide" aria-labelledby="customer-detail-title">
      <p><a className="auth-link" href="#/customers">&larr; Back to customers</a></p>
      <h1 id="customer-detail-title">{customer.full_name}</h1>
      {success && <p className="auth-success" role="status">{success}</p>}
      {error && (
        <>
          <p className="auth-error" role="alert">{error}</p>
          <button type="button" className="app-tap auth-button" onClick={() => void load()}>Try again</button>
        </>
      )}
      <p>{customer.phone_e164 ? toLocalPhoneFormat(customer.phone_e164, getSessionCountryCode()) : 'No phone on file'}</p>
      <button type="button" className="app-tap auth-button" onClick={() => setView('edit-customer')}>
        Edit customer
      </button>

      <ConsentSection
        consents={consents}
        busy={busy}
        error={formError}
        onRecord={async (purpose: ConsentPurpose, status: ConsentStatus) => {
          setBusy(true)
          setFormError(null)
          const r = await recordConsent(getBackend(), workshop.id, customerId, purpose, status, 'app')
          if (!r.error) {
            const k = await getCurrentConsents(getBackend(), customerId)
            setConsents(k.consents)
          } else {
            setFormError(r.error)
          }
          setBusy(false)
        }}
      />

      <VehiclesListView
        vehicles={vehicles}
        historyByVehicle={historyByVehicle}
        role={role}
        passportVehicleIds={new Set(Object.keys(passportByVehicle))}
        corrections={corrections}
        currentUserId={getSessionUser()?.id ?? null}
        online={online}
        announcement={correctionNote?.text ?? ''}
        announcementVehicleId={correctionNote?.vehicleId}
        onCorrect={(row) => {
          const vehicleId = vehicles.find((veh) => (historyByVehicle[veh.id] ?? []).some((h) => h.id === row.id))?.id
          if (!vehicleId) return
          setCorrectionNote(null)
          setCorrectTarget({ vehicleId, row })
        }}
        onAddNew={() => setView('add-vehicle')}
        onEdit={(vehicleId) => setView({ editVehicle: vehicleId })}
        onRecordService={(vehicleId) => {
          setSuccess(null)
          setView({ serviceRecord: vehicleId })
        }}
      />

      {correctTarget && (
        <CorrectRecordSheet
          row={correctTarget.row}
          client={getBackend()}
          online={online}
          onClose={() => {
            const opener = `correct-record-${correctTarget.row.id}`
            setCorrectTarget(null)
            setTimeout(() => document.getElementById(opener)?.focus(), 0)
          }}
          onCorrected={async () => {
            const { vehicleId } = correctTarget
            setCorrectTarget(null)
            await load(true)
            setCorrectionNote({ vehicleId, text: CORRECTED_ANNOUNCEMENT })
            // The button that opened the sheet is gone, so focus returns to that vehicle's history.
            setTimeout(() => document.getElementById(`service-history-${vehicleId}`)?.focus(), 0)
          }}
        />
      )}
      {vehicles.map((v) => (
        <Fragment key={v.id}>
          <ReadingHistory
            vehicleId={v.id}
            vehicleLabel={[[v.make, v.model].filter(Boolean).join(' ') || 'Vehicle', v.plate_normalised].filter(Boolean).join(' ')}
            client={getBackend()}
            role={role}
            userId={getSessionUser()?.id ?? null}
          />
          <PassportPanel
            vehicleId={v.id}
            workshopId={workshop.id}
            role={role}
            passport={passportByVehicle[v.id] ?? null}
            online={online}
            maskedPlate={v.plate_normalised ? maskPlate(v.plate_normalised) : null}
            onChanged={(info) => setPassportByVehicle((m) => ({ ...m, [v.id]: info }))}
          />
        </Fragment>
      ))}
    </section>
  )
}

/** Small helper so Service_Record_Form can pre-fill the vehicle's true latest mileage: the
 * latest odometer_readings row (a service visit, a mechanic's reading, or a confirmed customer
 * reply may all be more recent than vehicles.current_mileage), falling back to current_mileage
 * only if there is no reading yet. */
function ServiceRecordFormForVehicle({
  vehicleId, countryCode, busy, error, onCancel, onSubmit,
}: {
  vehicleId: string
  countryCode: string
  busy?: boolean
  error?: string | null
  onCancel: () => void
  onSubmit: (input: ServiceRecordInput) => void
}) {
  const [mileage, setMileage] = useState<number | null | undefined>(undefined)
  useEffect(() => {
    let live = true
    getVehicle(getBackend(), vehicleId).then(async (r) => {
      if (!live) return
      const latest = await getLatestMileage(getBackend(), vehicleId, r.vehicle?.current_mileage ?? null)
      if (live) setMileage(latest)
    })
    return () => {
      live = false
    }
  }, [vehicleId])
  if (mileage === undefined) return <p role="status" aria-live="polite">Loading…</p>
  return (
    <ServiceRecordForm
      currentMileage={mileage}
      countryCode={countryCode}
      busy={busy}
      error={error}
      onCancel={onCancel}
      onSubmit={onSubmit}
    />
  )
}

/** Small helper so editing an existing vehicle loads its current details first. */
function EditVehicleForm({
  vehicleId, role, busy, error, onSaved, onCancel, setBusy, setFormError,
}: {
  vehicleId: string
  role?: VehicleFormProps['role']
  busy?: boolean
  error?: string | null
  onSaved: () => void
  onCancel: () => void
  setBusy: (b: boolean) => void
  setFormError: (e: string | null) => void
}) {
  const [vehicle, setVehicle] = useState<VehicleDetails | null>(null)
  useEffect(() => {
    getVehicle(getBackend(), vehicleId).then((r) => setVehicle(r.vehicle))
  }, [vehicleId])
  if (!vehicle) return <p role="status" aria-live="polite">Loading…</p>
  return (
    <VehicleForm
      initial={vehicle}
      role={role}
      busy={busy}
      error={error}
      onSubmit={async (input: VehicleInput) => {
        setBusy(true)
        setFormError(null)
        const r = await editVehicle(getBackend(), vehicleId, input)
        if (r.vehicle) onSaved()
        else setFormError(r.error)
        setBusy(false)
      }}
      onCancel={onCancel}
    />
  )
}

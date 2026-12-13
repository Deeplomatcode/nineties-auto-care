import { useState } from 'react'
import {
  DEFAULT_INTERVAL_LABEL,
  defaultServiceRecordInput,
  type ServiceRecordInput,
} from '../serviceRecords'
import { currencySymbolFor } from '../lib/display'

export interface ServiceRecordFormProps {
  /** The vehicle's own latest known mileage (vehicles.current_mileage), pre-filled as the visit
   * mileage; a service adviser overwrites it only when the real reading differs. */
  currentMileage?: number | null
  /** The workshop's own country, for the cost fields' currency symbol (display only; never
   * stored or computed with). */
  countryCode?: string
  busy?: boolean
  error?: string | null
  onSubmit?: (input: ServiceRecordInput) => void
  onCancel?: () => void
}

/**
 * Records a completed service (Requirement 7). Pre-fills the Default_Interval
 * (3,000 km / 90 days, "3 months (90 days)"), today's date, and the vehicle's own latest mileage
 * if given — each field independently editable; an edit above the 4,000 km / 180-day cap is
 * rejected server-side-equivalent by validateServiceRecord before submission, with the
 * plain-English message the container surfaces as `error`.
 */
export function ServiceRecordForm({ currentMileage, countryCode = 'NG', busy, error, onSubmit, onCancel }: ServiceRecordFormProps) {
  const [input, setInput] = useState<ServiceRecordInput>(defaultServiceRecordInput(currentMileage))
  const set = (k: keyof ServiceRecordInput) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setInput((i) => ({ ...i, [k]: e.target.value }))
  const currency = currencySymbolFor(countryCode)

  return (
    <form
      className="auth-form"
      noValidate
      aria-labelledby="service-form-title"
      onSubmit={(e) => {
        e.preventDefault()
        onSubmit?.(input)
      }}
    >
      <h1 id="service-form-title">Record a completed service</h1>
      <div className="auth-field">
        <label htmlFor="service-type">Service type</label>
        <input id="service-type" name="serviceType" type="text" value={input.serviceType} onChange={set('serviceType')} />
      </div>
      <div className="auth-field">
        <label htmlFor="service-date">Date of service</label>
        <input id="service-date" name="lastServiceDate" type="date" value={input.lastServiceDate} onChange={set('lastServiceDate')} />
      </div>
      <div className="auth-field">
        <label htmlFor="service-mileage">Mileage at this visit (km)</label>
        <input id="service-mileage" name="lastServiceMileage" type="number" inputMode="numeric" value={input.lastServiceMileage} onChange={set('lastServiceMileage')} />
      </div>
      <div className="auth-field">
        <label htmlFor="service-mileage-interval">Next service due after (km)</label>
        <input id="service-mileage-interval" name="mileageInterval" type="number" inputMode="numeric" value={input.mileageInterval} onChange={set('mileageInterval')} />
        <p className="auth-note" data-testid="default-interval-label">Default: 3,000 km or {DEFAULT_INTERVAL_LABEL}, whichever comes first.</p>
      </div>
      <div className="auth-field">
        <label htmlFor="service-interval-days">Next service due after (days)</label>
        <input id="service-interval-days" name="serviceIntervalDays" type="number" inputMode="numeric" value={input.serviceIntervalDays} onChange={set('serviceIntervalDays')} />
      </div>
      <div className="auth-field">
        <label htmlFor="service-technician">Technician</label>
        <input id="service-technician" name="technician" type="text" value={input.technician} onChange={set('technician')} />
      </div>
      <div className="auth-field">
        <label htmlFor="service-notes">Notes</label>
        <textarea id="service-notes" name="notes" value={input.notes} onChange={set('notes')} />
      </div>
      <div className="auth-field">
        <label htmlFor="service-labour-cost">Labour cost{currency ? ` (${currency})` : ''}</label>
        <input id="service-labour-cost" name="labourCost" type="number" inputMode="decimal" value={input.labourCost} onChange={set('labourCost')} />
      </div>
      <div className="auth-field">
        <label htmlFor="service-total-cost">Total cost{currency ? ` (${currency})` : ''}</label>
        <input id="service-total-cost" name="totalCost" type="number" inputMode="decimal" value={input.totalCost} onChange={set('totalCost')} />
      </div>
      <div className="auth-field">
        <label htmlFor="service-invoice">Invoice reference</label>
        <input id="service-invoice" name="invoiceReference" type="text" value={input.invoiceReference} onChange={set('invoiceReference')} />
      </div>
      {error && <p className="auth-error" role="alert">{error}</p>}
      <button type="submit" className="app-tap auth-button auth-button--primary" disabled={busy}>
        {busy ? 'Saving…' : 'Save service'}
      </button>
      {onCancel && (
        <button type="button" className="app-tap auth-button" onClick={onCancel}>
          Cancel
        </button>
      )}
    </form>
  )
}

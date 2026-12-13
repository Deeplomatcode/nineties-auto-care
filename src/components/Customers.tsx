import { useState } from 'react'
import type { CustomerDetails, CustomerInput, CustomerSummary, CurrentConsent, ConsentPurpose, ConsentStatus } from '../customers'
import { toLocalPhoneFormat } from '../lib/display'

export interface CustomersListViewProps {
  customers: CustomerSummary[]
  /** The workshop's own country (decides the local display format for phone_e164; the stored
   * value is never changed). Defaults to 'NG' only as a last resort if the caller omits it. */
  countryCode?: string
  search: string
  loading?: boolean
  error?: string | null
  onSearch?: (value: string) => void
  onAddNew?: () => void
}

/** List with search by name, phone or plate (Requirement 5.1). Phone numbers are shown in the
 * workshop's own country's local format; the stored value stays E.164. */
export function CustomersListView({ customers, countryCode = 'NG', search, loading, error, onSearch, onAddNew }: CustomersListViewProps) {
  return (
    <section className="auth auth-wide" aria-labelledby="customers-title">
      <h1 id="customers-title">Customers</h1>
      <div className="auth-field">
        <label htmlFor="customers-search">Search by name, phone or plate</label>
        <input
          id="customers-search" name="search" type="search" value={search}
          onChange={(e) => onSearch?.(e.target.value)}
        />
      </div>
      {error && <p className="auth-error" role="alert">{error}</p>}
      {loading && <p role="status" aria-live="polite">Loading…</p>}
      <ul className="auth-form" style={{ listStyle: 'none', padding: 0, margin: 0 }}>
        {customers.map((c) => (
          <li key={c.id}>
            <a className="app-tap auth-button" href={`#/customers/${c.id}`}>
              {c.full_name}{c.phone_e164 ? ` · ${toLocalPhoneFormat(c.phone_e164, countryCode)}` : ''}
            </a>
          </li>
        ))}
      </ul>
      {!loading && customers.length === 0 && <p>No customers found.</p>}
      <button type="button" className="app-tap auth-button auth-button--primary" onClick={onAddNew}>
        Add a customer
      </button>
    </section>
  )
}

export interface CustomerFormProps {
  initial?: CustomerDetails
  busy?: boolean
  error?: string | null
  onSubmit?: (input: CustomerInput) => void
  onCancel?: () => void
}

const emptyInput: CustomerInput = {
  fullName: '', phone: '', whatsapp: '', email: '', address: '', customerType: '', preferredChannel: '', notes: '',
}

/** Shared add/edit form for a customer (Requirement 5.2, 5.3). */
export function CustomerForm({ initial, busy, error, onSubmit, onCancel }: CustomerFormProps) {
  const [input, setInput] = useState<CustomerInput>(
    initial
      ? {
          fullName: initial.full_name, phone: initial.phone_e164 ?? '', whatsapp: initial.whatsapp_e164 ?? '',
          email: initial.email ?? '', address: initial.address ?? '', customerType: initial.customer_type ?? '',
          preferredChannel: initial.preferred_channel ?? '', notes: initial.notes ?? '',
        }
      : emptyInput,
  )
  const set = (k: keyof CustomerInput) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setInput((i) => ({ ...i, [k]: e.target.value }))

  return (
    <form
      className="auth-form"
      noValidate
      aria-labelledby="customer-form-title"
      onSubmit={(e) => {
        e.preventDefault()
        onSubmit?.(input)
      }}
    >
      <h2 id="customer-form-title" className="auth-h2">{initial ? 'Edit customer' : 'Add a customer'}</h2>
      <div className="auth-field">
        <label htmlFor="customer-full-name">Full name</label>
        <input id="customer-full-name" name="fullName" type="text" value={input.fullName} onChange={set('fullName')} />
      </div>
      <div className="auth-field">
        <label htmlFor="customer-phone">Phone number</label>
        <input id="customer-phone" name="phone" type="tel" inputMode="tel" value={input.phone} onChange={set('phone')} />
      </div>
      <div className="auth-field">
        <label htmlFor="customer-whatsapp">WhatsApp number</label>
        <input id="customer-whatsapp" name="whatsapp" type="tel" inputMode="tel" value={input.whatsapp} onChange={set('whatsapp')} />
      </div>
      <div className="auth-field">
        <label htmlFor="customer-email">Email address</label>
        <input id="customer-email" name="email" type="email" value={input.email} onChange={set('email')} />
      </div>
      <div className="auth-field">
        <label htmlFor="customer-address">Address</label>
        <input id="customer-address" name="address" type="text" value={input.address} onChange={set('address')} />
      </div>
      <div className="auth-field">
        <label htmlFor="customer-type">Customer type</label>
        <input id="customer-type" name="customerType" type="text" value={input.customerType} onChange={set('customerType')} />
      </div>
      <div className="auth-field">
        <label htmlFor="customer-preferred-channel">Preferred contact channel</label>
        <select
          id="customer-preferred-channel" name="preferredChannel" className="auth-select"
          value={input.preferredChannel} onChange={(e) => setInput((i) => ({ ...i, preferredChannel: e.target.value }))}
        >
          <option value="">Not set</option>
          <option value="WhatsApp">WhatsApp</option>
          <option value="SMS">SMS</option>
          <option value="Call">Call</option>
          <option value="Email">Email</option>
        </select>
      </div>
      <div className="auth-field">
        <label htmlFor="customer-notes">Notes</label>
        <textarea id="customer-notes" name="notes" value={input.notes} onChange={set('notes')} />
      </div>
      {error && <p className="auth-error" role="alert">{error}</p>}
      <button type="submit" className="app-tap auth-button auth-button--primary" disabled={busy}>
        {busy ? 'Saving…' : 'Save customer'}
      </button>
      {onCancel && (
        <button type="button" className="app-tap auth-button" onClick={onCancel}>
          Cancel
        </button>
      )}
    </form>
  )
}

export interface ConsentSectionProps {
  consents: CurrentConsent[]
  busy?: boolean
  error?: string | null
  onRecord?: (purpose: ConsentPurpose, status: ConsentStatus) => void
}

const PURPOSES: { value: ConsentPurpose; label: string }[] = [
  { value: 'service_reminders', label: 'Service reminders' },
  { value: 'marketing', label: 'Marketing' },
]

/** Insert-only consent capture (Requirement 5.6, 5.7, 5.8): no update/delete control anywhere. */
export function ConsentSection({ consents, busy, error, onRecord }: ConsentSectionProps) {
  const statusFor = (purpose: ConsentPurpose) => consents.find((c) => c.purpose === purpose)?.status ?? 'no decision yet'
  return (
    <section className="auth-form auth-section" aria-labelledby="consent-title">
      <h2 id="consent-title" className="auth-h2">Consent</h2>
      {PURPOSES.map((p) => (
        <div key={p.value} className="auth-field">
          <p>
            <strong>{p.label}:</strong> <span data-testid={`consent-status-${p.value}`}>{statusFor(p.value)}</span>
          </p>
          <div style={{ display: 'flex', gap: 'var(--space-2)' }}>
            <button type="button" className="app-tap auth-button" disabled={busy} onClick={() => onRecord?.(p.value, 'given')}>
              Record consent given
            </button>
            <button type="button" className="app-tap auth-button" disabled={busy} onClick={() => onRecord?.(p.value, 'withdrawn')}>
              Record consent withdrawn
            </button>
          </div>
        </div>
      ))}
      {error && <p className="auth-error" role="alert">{error}</p>}
    </section>
  )
}

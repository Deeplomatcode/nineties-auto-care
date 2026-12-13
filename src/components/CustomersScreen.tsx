import { useEffect, useState } from 'react'
import { getBackend } from '../backend'
import { getSessionCountryCode, getSessionRole, getSessionWorkshop } from '../session'
import { addCustomer, searchCustomers, type CustomerInput, type CustomerSummary } from '../customers'
import { CustomerForm, CustomersListView } from './Customers'

/** Container for #/customers: list/search and "add a customer" (Requirement 5.1, 5.2). */
export default function CustomersScreen() {
  const workshop = getSessionWorkshop()
  const role = getSessionRole()
  const [customers, setCustomers] = useState<CustomerSummary[]>([])
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [busy, setBusy] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)

  async function load(q: string) {
    if (!workshop) return
    setLoading(true)
    const r = await searchCustomers(getBackend(), workshop.id, q, getSessionCountryCode())
    setCustomers(r.customers)
    setError(r.error)
    setLoading(false)
  }

  useEffect(() => {
    void load('')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workshop?.id])

  if (!workshop) return <p role="status" aria-live="polite">Loading…</p>

  // Mechanic has no access to this screen's data at the database level either (RLS); redirect
  // away rather than show a screen that can only error.
  if (role === 'mechanic') {
    return (
      <section className="auth" aria-labelledby="customers-no-access-title">
        <h1 id="customers-no-access-title">Not available</h1>
        <p>This screen is not available for your role. Try the <a className="auth-link" href="#/mechanic">mechanic view</a>.</p>
      </section>
    )
  }

  if (adding) {
    return (
      <CustomerForm
        busy={busy}
        error={formError}
        onSubmit={async (input: CustomerInput) => {
          setBusy(true)
          setFormError(null)
          const r = await addCustomer(getBackend(), workshop.id, input, getSessionCountryCode())
          if (r.customer) {
            setAdding(false)
            await load(search)
          } else {
            setFormError(r.error)
          }
          setBusy(false)
        }}
        onCancel={() => setAdding(false)}
      />
    )
  }

  return (
    <CustomersListView
      customers={customers}
      countryCode={getSessionCountryCode()}
      search={search}
      loading={loading}
      error={error}
      onSearch={(value) => {
        setSearch(value)
        void load(value)
      }}
      onAddNew={() => setAdding(true)}
    />
  )
}

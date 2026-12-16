// Customers: list/search, add/edit (owner/manager/service_adviser only; RLS enforces this too),
// and consent capture (insert-only, "latest wins" via the current_consents view).
import type { createClient } from '@aws-amplifygen3/backend-client-js'
import { normalisePhone } from './lib/normalisePhone'

export type CustomerClient = Pick<ReturnType<typeof createClient>, 'from'>

export interface CustomerSummary {
  id: string
  full_name: string
  phone_e164: string | null
  address: string | null
}

export interface CustomerDetails extends CustomerSummary {
  whatsapp_e164: string | null
  email: string | null
  customer_type: string | null
  preferred_channel: string | null
  notes: string | null
}

const CUSTOMER_COLUMNS = 'id, full_name, phone_e164, whatsapp_e164, email, address, customer_type, preferred_channel, notes'

/**
 * Lists a workshop's customers, optionally filtered to those whose name, phone or plate
 * (of any of their vehicles) contains `search` (case-insensitive). Phone search also matches
 * against a normalised version of the query, so a staff member can type a number in any of the
 * forms a customer might have given it (080..., +234..., with or without spaces).
 */
export async function searchCustomers(
  client: CustomerClient,
  workshopId: string,
  search: string,
  countryCode: string,
): Promise<{ customers: CustomerSummary[]; error: string | null }> {
  const q = search.trim()
  if (!q) {
    const { data, error } = await client
      .from('customers')
      .select('id, full_name, phone_e164, address')
      .eq('workshop_id', workshopId)
      .order('full_name')
    if (error) return { customers: [], error: "We couldn't load your customers. Please try again." }
    return { customers: (data ?? []) as unknown as CustomerSummary[], error: null }
  }

  const normalised = normalisePhone(q, countryCode)
  const phoneQuery = normalised.ok ? normalised.value : q

  // Name or phone, directly. Plate match: find matching vehicles first, then their customers.
  const [byNameOrPhone, matchingVehicles] = await Promise.all([
    client
      .from('customers')
      .select('id, full_name, phone_e164, address')
      .eq('workshop_id', workshopId)
      .or(`full_name.ilike.%${q}%,phone_e164.ilike.%${phoneQuery}%`)
      .order('full_name'),
    client
      .from('vehicles')
      .select('customer_id')
      .eq('workshop_id', workshopId)
      .ilike('plate_normalised', `%${q.toUpperCase().replace(/[^A-Z0-9]/g, '')}%`),
  ])
  if (byNameOrPhone.error) return { customers: [], error: "We couldn't load your customers. Please try again." }

  const found = new Map<string, CustomerSummary>()
  for (const c of (byNameOrPhone.data ?? []) as unknown as CustomerSummary[]) found.set(c.id, c)

  const vehicleCustomerIds = [...new Set(((matchingVehicles.data ?? []) as { customer_id: string }[]).map((v) => v.customer_id))]
  const missing = vehicleCustomerIds.filter((id) => !found.has(id))
  if (missing.length) {
    const { data } = await client
      .from('customers')
      .select('id, full_name, phone_e164, address')
      .eq('workshop_id', workshopId)
      .in('id', missing)
    for (const c of (data ?? []) as unknown as CustomerSummary[]) found.set(c.id, c)
  }

  return { customers: [...found.values()].sort((a, b) => a.full_name.localeCompare(b.full_name)), error: null }
}

export async function getCustomer(
  client: CustomerClient,
  customerId: string,
): Promise<{ customer: CustomerDetails | null; error: string | null }> {
  const { data, error } = await client.from('customers').select(CUSTOMER_COLUMNS).eq('id', customerId).single()
  if (error || !data) return { customer: null, error: "We couldn't load this customer. Please try again." }
  return { customer: data as unknown as CustomerDetails, error: null }
}

export interface CustomerInput {
  fullName: string
  phone: string
  whatsapp: string
  email: string
  address: string
  customerType: string
  preferredChannel: string
  notes: string
}

/** Returns a message if the form values are not usable, otherwise null. Runs before any network call. */
export function validateCustomer(input: CustomerInput, countryCode: string): string | null {
  if (!input.fullName.trim()) return "Enter the customer's name."
  if (input.phone.trim() && normalisePhone(input.phone, countryCode).ok === false) {
    return "We couldn't read this phone number. Try it with the area code, like 080..."
  }
  if (input.whatsapp.trim() && normalisePhone(input.whatsapp, countryCode).ok === false) {
    return "We couldn't read this WhatsApp number. Try it with the area code, like 080..."
  }
  return null
}

function toRow(input: CustomerInput, countryCode: string) {
  const phone = input.phone.trim() ? normalisePhone(input.phone, countryCode) : null
  const whatsapp = input.whatsapp.trim() ? normalisePhone(input.whatsapp, countryCode) : null
  return {
    full_name: input.fullName.trim(),
    phone_e164: phone && phone.ok ? phone.value : null,
    whatsapp_e164: whatsapp && whatsapp.ok ? whatsapp.value : null,
    email: input.email.trim() || null,
    address: input.address.trim() || null,
    customer_type: input.customerType.trim() || null,
    preferred_channel: input.preferredChannel.trim() || null,
    notes: input.notes.trim() || null,
  }
}

export async function addCustomer(
  client: CustomerClient,
  workshopId: string,
  input: CustomerInput,
  countryCode: string,
): Promise<{ customer: CustomerDetails | null; error: string | null }> {
  const invalid = validateCustomer(input, countryCode)
  if (invalid) return { customer: null, error: invalid }
  const { data, error } = await client
    .from('customers')
    .insert({ workshop_id: workshopId, ...toRow(input, countryCode) })
    .select(CUSTOMER_COLUMNS)
    .single()
  if (error || !data) return { customer: null, error: "We couldn't save this customer. Please try again." }
  return { customer: data as unknown as CustomerDetails, error: null }
}

export async function editCustomer(
  client: CustomerClient,
  customerId: string,
  input: CustomerInput,
  countryCode: string,
): Promise<{ customer: CustomerDetails | null; error: string | null }> {
  const invalid = validateCustomer(input, countryCode)
  if (invalid) return { customer: null, error: invalid }
  const { data, error } = await client
    .from('customers')
    .update(toRow(input, countryCode))
    .eq('id', customerId)
    .select(CUSTOMER_COLUMNS)
    .single()
  if (error || !data) return { customer: null, error: "We couldn't save this customer. Please try again." }
  return { customer: data as unknown as CustomerDetails, error: null }
}

// ---- Consent (insert-only; "latest wins" read from current_consents) ----

export type ConsentPurpose = 'service_reminders' | 'marketing'
export type ConsentStatus = 'given' | 'withdrawn'

export interface CurrentConsent {
  purpose: ConsentPurpose
  status: ConsentStatus
  captured_at: string
}

/**
 * The channels a staff-recorded decision covers (D31: consent is stored per channel). The send rule
 * and the nightly job check the 'whatsapp' row, so a decision must reach every channel at once.
 */
export const CONSENT_CHANNELS = ['whatsapp', 'sms', 'email'] as const

/**
 * Reads this customer's current consent: one entry per purpose, latest decision wins.
 * current_consents holds one row per (channel, purpose), so the rows are collapsed here by
 * captured_at, with seq breaking ties, the same order the view itself uses.
 */
export async function getCurrentConsents(
  client: CustomerClient,
  customerId: string,
): Promise<{ consents: CurrentConsent[]; error: string | null }> {
  const { data, error } = await client
    .from('current_consents')
    .select('purpose, status, captured_at, seq')
    .eq('customer_id', customerId)
  if (error) return { consents: [], error: "We couldn't load this customer's consent status. Please try again." }
  const latest = new Map<ConsentPurpose, CurrentConsent & { seq: number }>()
  for (const row of (data ?? []) as unknown as (CurrentConsent & { seq: number })[]) {
    const prev = latest.get(row.purpose)
    const newer = !prev
      || Date.parse(row.captured_at) > Date.parse(prev.captured_at)
      || (Date.parse(row.captured_at) === Date.parse(prev.captured_at) && Number(row.seq) > Number(prev.seq))
    if (newer) latest.set(row.purpose, row)
  }
  const consents = [...latest.values()].map(({ purpose, status, captured_at }) => ({ purpose, status, captured_at }))
  return { consents, error: null }
}

/**
 * Records a new consent decision. This is an insert only: consents has no UPDATE/DELETE grant,
 * so there is deliberately no "edit" or "withdraw in place" function here — recording a new
 * decision (e.g. status: 'withdrawn') is how a previous one is superseded.
 * One decision is written as one row per channel in CONSENT_CHANNELS, in a single insert, so
 * either every channel changes or none does.
 */
export async function recordConsent(
  client: CustomerClient,
  workshopId: string,
  customerId: string,
  purpose: ConsentPurpose,
  status: ConsentStatus,
  source: string,
): Promise<{ error: string | null }> {
  const { error } = await client
    .from('consents')
    .insert(CONSENT_CHANNELS.map((channel) => ({ workshop_id: workshopId, customer_id: customerId, channel, purpose, status, source })))
  if (error) return { error: "We couldn't save this consent decision. Please try again." }
  return { error: null }
}

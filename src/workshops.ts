// First-run workshop logic: how many workshops the signed-in user belongs to, creating the first
// one (create_workshop), and remembering which one is in use for this browser session.
// Pure functions over a client so they run against the local stack without a browser.
import type { createClient } from '@aws-amplifygen3/backend-client-js'
import { normalisePhone } from './lib/normalisePhone'

export type WorkshopClient = Pick<ReturnType<typeof createClient>, 'from' | 'rpc'>

export interface WorkshopSummary {
  id: string
  name: string
  city: string | null
  country_code: string
}

export type WorkshopRole = 'owner' | 'manager' | 'service_adviser' | 'mechanic'

/**
 * Fields the Workshop_Settings screen reads and writes. Does not include `default_km_per_day`:
 * since decision D23, that per-vehicle-use fallback is a code constants table
 * (`src/lib/kmPerDay.ts`), not this per-workshop column. The column itself is untouched (no
 * migration) and is not read or written here; it stays available as a future per-workshop
 * override of D23's defaults, should that be wanted later.
 */
export interface WorkshopDetails {
  id: string
  name: string
  city: string | null
  country_code: string
  whatsapp_number: string | null
}

export type WorkshopStep =
  | { step: 'setup' }
  | { step: 'pick'; workshops: WorkshopSummary[] }
  | { step: 'ready'; workshop: WorkshopSummary }

/** Decides the screen from the user's workshops: none -> setup, several -> pick, one -> straight in. */
export function decideWorkshopStep(workshops: WorkshopSummary[]): WorkshopStep {
  if (workshops.length === 0) return { step: 'setup' }
  if (workshops.length === 1) return { step: 'ready', workshop: workshops[0] }
  return { step: 'pick', workshops }
}

/**
 * Lists the workshops the signed-in user is a member of. The workshops table is protected by
 * row-level security (members only), so the database returns only this user's workshops.
 */
export async function listMyWorkshops(
  client: WorkshopClient,
): Promise<{ workshops: WorkshopSummary[]; error: string | null }> {
  const { data, error } = await client.from('workshops').select('id, name, city, country_code').order('name')
  if (error) return { workshops: [], error: "We couldn't load your workshops. Check your network and try again." }
  return { workshops: (data ?? []) as unknown as WorkshopSummary[], error: null }
}

/** Returns a message if the form values are not usable, otherwise null. Runs before any network call. */
export function validateWorkshopName(name: string): string | null {
  if (!name.trim()) return 'Enter your workshop name.'
  if (name.trim().length > 120) return 'Your workshop name is too long. Use 120 characters or fewer.'
  return null
}

export async function createFirstWorkshop(
  client: WorkshopClient,
  name: string,
  city: string,
): Promise<{ workshop: WorkshopSummary | null; error: string | null }> {
  const invalid = validateWorkshopName(name)
  if (invalid) return { workshop: null, error: invalid }
  const cleanCity = city.trim() || null
  const { data, error } = await client.rpc('create_workshop', { name: name.trim(), city: cleanCity })
  if (error || !data) return { workshop: null, error: "We couldn't set up your workshop. Please try again." }
  // create_workshop always inserts with the workshops table's own default (NG; Spec 1 migration).
  return { workshop: { id: data as unknown as string, name: name.trim(), city: cleanCity, country_code: 'NG' }, error: null }
}

/**
 * Reads the signed-in user's own role in one workshop. `workshop_members_select` lets a member
 * read their own row regardless of role, so this always succeeds for a real member; returns null
 * if the user is somehow not a member (should not happen for the chosen workshop).
 */
export async function getMyRole(
  client: Pick<ReturnType<typeof createClient>, 'from'>,
  workshopId: string,
  userId: string,
): Promise<WorkshopRole | null> {
  const { data, error } = await client
    .from('workshop_members')
    .select('role')
    .eq('workshop_id', workshopId)
    .eq('user_id', userId)
    .maybeSingle()
  if (error || !data) return null
  return (data as { role: WorkshopRole }).role
}

/** Only owner and manager may see or change Workshop_Settings (enforced again by RLS server-side). */
export function canEditWorkshopSettings(role: WorkshopRole | null): boolean {
  return role === 'owner' || role === 'manager'
}

// ---- Workshop settings (owner/manager only; RLS enforces this independently of the UI) ----

export async function getWorkshopDetails(
  client: Pick<ReturnType<typeof createClient>, 'from'>,
  workshopId: string,
): Promise<{ workshop: WorkshopDetails | null; error: string | null }> {
  const { data, error } = await client
    .from('workshops')
    .select('id, name, city, country_code, whatsapp_number')
    .eq('id', workshopId)
    .single()
  if (error || !data) return { workshop: null, error: "We couldn't load your workshop settings. Please try again." }
  return { workshop: data as unknown as WorkshopDetails, error: null }
}

export interface WorkshopSettingsInput {
  name: string
  city: string
  countryCode: string
  whatsappNumber: string
}

/** Returns a message if the form values are not usable, otherwise null. Runs before any network call. */
export function validateWorkshopSettings(input: WorkshopSettingsInput): string | null {
  if (!input.name.trim()) return 'Enter your workshop name.'
  if (input.name.trim().length > 120) return 'Your workshop name is too long. Use 120 characters or fewer.'
  if (!/^[A-Z]{2}$/.test(input.countryCode)) return 'Choose a country.'
  if (input.whatsappNumber.trim() && normalisePhone(input.whatsappNumber, input.countryCode).ok === false) {
    return "We couldn't read this WhatsApp number. Try it with the area code, like 080..."
  }
  return null
}

export async function updateWorkshopSettings(
  client: Pick<ReturnType<typeof createClient>, 'from'>,
  workshopId: string,
  input: WorkshopSettingsInput,
): Promise<{ workshop: WorkshopDetails | null; error: string | null }> {
  const invalid = validateWorkshopSettings(input)
  if (invalid) return { workshop: null, error: invalid }
  const whatsapp = input.whatsappNumber.trim()
  const normalisedWhatsapp = whatsapp ? normalisePhone(whatsapp, input.countryCode) : null
  const { data, error } = await client
    .from('workshops')
    .update({
      name: input.name.trim(),
      city: input.city.trim() || null,
      country_code: input.countryCode,
      whatsapp_number: normalisedWhatsapp && normalisedWhatsapp.ok ? normalisedWhatsapp.value : null,
    })
    .eq('id', workshopId)
    .select('id, name, city, country_code, whatsapp_number')
    .single()
  if (error || !data) {
    return { workshop: null, error: "We couldn't save your workshop settings. Only an owner or manager can change these." }
  }
  return { workshop: data as unknown as WorkshopDetails, error: null }
}

// ---- Chosen workshop for this session ----

const KEY = 'nac.workshopId'
let memory: string | null = null

function storage(): Storage | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage
  } catch {
    return null
  }
}

export function setChosenWorkshopId(id: string): void {
  memory = id
  storage()?.setItem(KEY, id)
}

export function getChosenWorkshopId(): string | null {
  return memory ?? storage()?.getItem(KEY) ?? null
}

export function clearChosenWorkshopId(): void {
  memory = null
  storage()?.removeItem(KEY)
}

/**
 * Reads customers for the chosen workshop only. App data must always be scoped to the workshop
 * chosen for the session, even when the user belongs to several.
 */
export async function listCustomersForChosenWorkshop(
  client: Pick<ReturnType<typeof createClient>, 'from'>,
  workshopId: string | null = getChosenWorkshopId(),
): Promise<{ rows: { id: string; workshop_id: string }[]; error: string | null }> {
  if (!workshopId) return { rows: [], error: 'Choose a workshop first.' }
  const { data, error } = await client.from('customers').select('id, workshop_id').eq('workshop_id', workshopId)
  if (error) return { rows: [], error: "We couldn't load your customers. Please try again." }
  return { rows: (data ?? []) as unknown as { id: string; workshop_id: string }[], error: null }
}

import { randomBytes, randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { createClient } from '@aws-amplifygen3/backend-client-js'
import { createServerAdmin } from '@aws-amplifygen3/auth-js/server'
import { fromNodeProviderChain } from '@aws-sdk/credential-providers'

export const BACKEND_URL = process.env.AMPLIFY_BACKEND_URL ?? 'http://localhost:3001'
export const PUBLISHABLE_KEY = process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY ?? 'hpk_v1.local'

// A random throwaway password per test run; never stored anywhere.
export const RUN_PASSWORD = `Pw-${randomBytes(18).toString('base64url')}`

export type Client = ReturnType<typeof createClient>

/** Anonymous client (publishable key only). */
export function anonClient(): Client {
  return createClient(BACKEND_URL, PUBLISHABLE_KEY)
}

/**
 * service_role client: SigV4-signed, no key.
 * Locally, any placeholder credentials work, since the local stack only checks that a request is signed.
 * Against a deployed backend (AMPLIFY_TEST_ENV=preview), it must sign with real AWS credentials that hold
 * amplifygen3:Connect on the branch, so it uses the ambient AWS credential chain (AWS_PROFILE/AWS_REGION),
 * exactly as createServerAdmin and createClient do for a deployed app's own server code.
 */
export function serviceClient(): Client {
  const awsCredentialsProvider =
    process.env.AMPLIFY_TEST_ENV === 'preview'
      ? fromNodeProviderChain()
      : async () => ({ accessKeyId: 'local', secretAccessKey: 'local' })
  return createClient(BACKEND_URL, { awsCredentialsProvider } as never)
}

export function adminAuth() {
  return createServerAdmin({ baseUrl: `${BACKEND_URL}/auth` })
}

export interface TestUser {
  id: string
  email: string
  client: Client
}

/**
 * Creates a user the way an operator would on an invite-only environment (server-side admin
 * createUser, as service_role), then signs in with its own client (own session). Self-sign-up is off
 * on preview and production, so tests never use signUp.email to make their users.
 */
export async function createUserAndSignIn(email: string, name: string): Promise<TestUser> {
  const made = await adminAuth().createUser({ email, password: RUN_PASSWORD, name })
  if (made.error) throw new Error(`createUser failed: ${made.error.message}`)
  const client = createClient(BACKEND_URL, PUBLISHABLE_KEY)
  const inn = await client.auth.signIn.email({ email, password: RUN_PASSWORD })
  if (inn.error) throw new Error(`sign-in failed: ${inn.error.message}`)
  const id = inn.data?.user?.id ?? made.data?.user?.id
  if (!id) throw new Error('no user id returned')
  return { id, email, client }
}

/** A fresh test user with its own signed-in client. */
export async function signUpUser(label: string): Promise<TestUser> {
  return createUserAndSignIn(`t-${label}-${randomUUID().slice(0, 8)}@example.com`, `Test ${label}`)
}

/**
 * Tracks everything a test creates and removes it at the end (pass or fail).
 * Workshops are deleted first (cascades to their members), then users.
 */
export class Cleanup {
  workshopIds = new Set<string>()
  userIds = new Set<string>()
  private svc = serviceClient()

  customerIds = new Set<string>()

  trackWorkshop(id: string) {
    this.workshopIds.add(id)
  }
  trackUser(id: string) {
    this.userIds.add(id)
  }
  /** Customers (and their consents) have no authenticated DELETE grant; removed via service_role, by key. */
  trackCustomer(id: string) {
    this.customerIds.add(id)
  }

  vehicleIds = new Set<string>()
  /** Vehicles (and their odometer readings) have no authenticated DELETE grant; removed via service_role, by key. */
  trackVehicle(id: string) {
    this.vehicleIds.add(id)
  }

  serviceRecordIds = new Set<string>()
  serviceCostIds = new Set<string>()
  /** Service records have no authenticated DELETE grant; removed via service_role, by key. */
  trackServiceRecord(id: string) {
    this.serviceRecordIds.add(id)
  }
  /** Service costs have no authenticated DELETE grant; removed via service_role, by key. */
  trackServiceCost(id: string) {
    this.serviceCostIds.add(id)
  }

  reminderIds = new Set<string>()
  customerReplyIds = new Set<string>()
  /** Reminders have no authenticated INSERT or DELETE grant; removed via service_role, by key. */
  trackReminder(id: string) {
    this.reminderIds.add(id)
  }
  /** Customer replies have no authenticated DELETE grant; removed via service_role, by key. */
  trackCustomerReply(id: string) {
    this.customerReplyIds.add(id)
  }

  passportVehicleIds = new Set<string>()
  /** Passports have no DELETE grant; removed via service_role by vehicle_id (their key), before the vehicle. */
  trackPassport(vehicleId: string) {
    this.passportVehicleIds.add(vehicleId)
  }

  async run() {
    const errors: string[] = []
    for (const id of this.passportVehicleIds) {
      const { error } = await this.svc.from('vehicle_passports').delete().eq('vehicle_id', id)
      if (error) errors.push(`passport of vehicle ${id}: ${error.message}`)
    }
    // Replies first, then reminders (replies reference reminders; reminders reference service records).
    for (const id of this.customerReplyIds) {
      const { error } = await this.svc.from('customer_replies').delete().eq('id', id)
      if (error) errors.push(`customer reply ${id}: ${error.message}`)
    }
    for (const id of this.reminderIds) {
      const r = await this.svc.from('customer_replies').delete().eq('reminder_id', id)
      if (r.error) errors.push(`replies of reminder ${id}: ${r.error.message}`)
      const { error } = await this.svc.from('reminders').delete().eq('id', id)
      if (error) errors.push(`reminder ${id}: ${error.message}`)
    }
    // Children first: costs, service records, odometer readings, then vehicles, then customers.
    for (const id of this.serviceCostIds) {
      const { error } = await this.svc.from('service_costs').delete().eq('id', id)
      if (error) errors.push(`service cost ${id}: ${error.message}`)
    }
    for (const id of this.serviceRecordIds) {
      // Also removes any cost row created outside makeServiceCost (e.g. by a property test).
      const c = await this.svc.from('service_costs').delete().eq('service_record_id', id)
      if (c.error) errors.push(`costs of service record ${id}: ${c.error.message}`)
      const { error } = await this.svc.from('service_records').delete().eq('id', id)
      if (error) errors.push(`service record ${id}: ${error.message}`)
    }
    for (const id of this.vehicleIds) {
      // Catches passports created outside makeVehiclePassport.
      const pp = await this.svc.from('vehicle_passports').delete().eq('vehicle_id', id)
      if (pp.error) errors.push(`passports of vehicle ${id}: ${pp.error.message}`)
      const o = await this.svc.from('odometer_readings').delete().eq('vehicle_id', id)
      if (o.error) errors.push(`odometer readings of vehicle ${id}: ${o.error.message}`)
      const { error } = await this.svc.from('vehicles').delete().eq('id', id)
      if (error) errors.push(`vehicle ${id}: ${error.message}`)
    }
    for (const id of this.customerIds) {
      const c = await this.svc.from('consents').delete().eq('customer_id', id)
      if (c.error) errors.push(`consents of customer ${id}: ${c.error.message}`)
      const { error } = await this.svc.from('customers').delete().eq('id', id)
      if (error) errors.push(`customer ${id}: ${error.message}`)
    }
    for (const id of this.workshopIds) {
      const { error } = await this.svc.from('workshops').delete().eq('id', id)
      if (error) errors.push(`workshop ${id}: ${error.message}`)
    }
    const admin = adminAuth()
    for (const id of this.userIds) {
      const { error } = await admin.deleteUser({ userId: id })
      if (error) errors.push(`user ${id}: ${error.message}`)
    }
    if (errors.length) throw new Error(`cleanup problems:\n${errors.join('\n')}`)
  }
}

/** Calls create_workshop as the user; tracks the new workshop for cleanup. */
export async function makeWorkshop(user: TestUser, cleanup: Cleanup, name = 'Test Workshop') {
  const { data, error } = await user.client.rpc('create_workshop', { name, city: 'Lagos' })
  if (error) throw new Error(`create_workshop failed: ${error.message}`)
  const id = data as unknown as string
  cleanup.trackWorkshop(id)
  return id
}

/** Creates a customer as the given user (must be owner/manager/service_adviser); tracks it for cleanup. */
export async function makeCustomer(user: TestUser, cleanup: Cleanup, workshopId: string, extra: Record<string, unknown> = {}) {
  const { data, error } = await user.client
    .from('customers')
    .insert({ workshop_id: workshopId, full_name: 'Test Customer', ...extra })
    .select('id')
    .single()
  if (error) throw new Error(`customer insert failed: ${error.message}`)
  const id = (data as { id: string }).id
  cleanup.trackCustomer(id)
  return id
}

/** Creates a vehicle as the given user (must be owner/manager/service_adviser); tracks it for cleanup. */
export async function makeVehicle(
  user: TestUser,
  cleanup: Cleanup,
  workshopId: string,
  customerId: string,
  extra: Record<string, unknown> = {},
) {
  const { data, error } = await user.client
    .from('vehicles')
    .insert({ workshop_id: workshopId, customer_id: customerId, make: 'Orbit', model: 'Saloon One', ...extra })
    .select('id')
    .single()
  if (error) throw new Error(`vehicle insert failed: ${error.message}`)
  const id = (data as { id: string }).id
  cleanup.trackVehicle(id)
  return id
}

/** Creates a service record as the given user (owner/manager/service_adviser); tracks it for cleanup. */
export async function makeServiceRecord(
  user: TestUser,
  cleanup: Cleanup,
  workshopId: string,
  vehicleId: string,
  extra: Record<string, unknown> = {},
) {
  const { data, error } = await user.client
    .from('service_records')
    .insert({ workshop_id: workshopId, vehicle_id: vehicleId, service_type: 'oil change', ...extra })
    .select('id')
    .single()
  if (error) throw new Error(`service record insert failed: ${error.message}`)
  const id = (data as { id: string }).id
  cleanup.trackServiceRecord(id)
  return id
}

/** Creates a service cost row as the given user (owner/manager/service_adviser); tracks it for cleanup. */
export async function makeServiceCost(
  user: TestUser,
  cleanup: Cleanup,
  workshopId: string,
  serviceRecordId: string,
  extra: Record<string, unknown> = {},
) {
  const { data, error } = await user.client
    .from('service_costs')
    .insert({ workshop_id: workshopId, service_record_id: serviceRecordId, labour_cost: 5000, total_cost: 20000, ...extra })
    .select('id')
    .single()
  if (error) throw new Error(`service cost insert failed: ${error.message}`)
  const id = (data as { id: string }).id
  cleanup.trackServiceCost(id)
  return id
}

/** Creates a reminder via service_role (authenticated has no INSERT grant); tracks it for cleanup. */
export async function makeReminder(
  cleanup: Cleanup,
  workshopId: string,
  vehicleId: string,
  serviceRecordId: string,
  extra: Record<string, unknown> = {},
) {
  const { data, error } = await serviceClient()
    .from('reminders')
    .insert({
      workshop_id: workshopId,
      vehicle_id: vehicleId,
      service_record_id: serviceRecordId,
      trigger: 'date',
      lead_days: 7,
      due_on: '2030-01-01',
      status: 'queued',
      ...extra,
    })
    .select('id')
    .single()
  if (error) throw new Error(`reminder insert failed: ${error.message}`)
  const id = (data as { id: string }).id
  cleanup.trackReminder(id)
  return id
}

/** Creates a customer reply as the given user (owner/manager/service_adviser); tracks it for cleanup. */
export async function makeCustomerReply(
  user: TestUser,
  cleanup: Cleanup,
  workshopId: string,
  reminderId: string,
  extra: Record<string, unknown> = {},
) {
  const { data, error } = await user.client
    .from('customer_replies')
    .insert({ workshop_id: workshopId, reminder_id: reminderId, reply_text: 'Test reply', ...extra })
    .select('id')
    .single()
  if (error) throw new Error(`customer reply insert failed: ${error.message}`)
  const id = (data as { id: string }).id
  cleanup.trackCustomerReply(id)
  return id
}

/** Creates a passport via service_role (so tests can set public_token and active); tracks it for cleanup. Returns the token. */
export async function makeVehiclePassport(
  cleanup: Cleanup,
  workshopId: string,
  vehicleId: string,
  extra: Record<string, unknown> = {},
) {
  const { data, error } = await serviceClient()
    .from('vehicle_passports')
    .insert({ workshop_id: workshopId, vehicle_id: vehicleId, ...extra })
    .select('public_token')
    .single()
  if (error) throw new Error(`vehicle passport insert failed: ${error.message}`)
  cleanup.trackPassport(vehicleId)
  return (data as { public_token: string }).public_token
}

/**
 * Which backend the catalog queries run against: "local" (default) or "preview".
 * Set with AMPLIFY_TEST_ENV. Any other value is rejected.
 */
export const TEST_ENV: 'local' | 'preview' = (() => {
  const v = process.env.AMPLIFY_TEST_ENV
  if (v === undefined || v === '' || v === 'local') return 'local'
  if (v === 'preview') return 'preview'
  throw new Error(`AMPLIFY_TEST_ENV must be "local" or "preview", got "${v}"`)
})()

/** Runs read-only SQL as amplify_admin on the local stack only (no AWS profile or credentials used). */
export function alwaysLocalQuery<T = Record<string, string | null>>(sql: string): T[] {
  const env = { ...process.env }
  delete env.AWS_PROFILE
  const out = execFileSync('aws', ['amplifygen3', 'local', 'db', 'query', sql, '--output', 'json'], {
    env,
    encoding: 'utf8',
  })
  return JSON.parse(out) as T[]
}

/**
 * Runs read-only SQL (catalog/SELECT queries) as amplify_admin.
 * AMPLIFY_TEST_ENV unset or "local": local stack. "preview": the deployed preview backend
 * via `aws amplifygen3 db query --env preview --profile nineties-comp`.
 */
export function localQuery<T = Record<string, string | null>>(sql: string): T[] {
  if (TEST_ENV === 'local') return alwaysLocalQuery<T>(sql)
  const out = execFileSync(
    'aws',
    ['amplifygen3', 'db', 'query', sql, '--env', 'preview', '--profile', 'nineties-comp', '--output', 'json'],
    { env: { ...process.env, AWS_REGION: process.env.AWS_REGION ?? 'eu-west-1' }, encoding: 'utf8' },
  )
  return JSON.parse(out) as T[]
}

// Steps 2 to 4 of the nightly job (Spec 3, Checkpoint F). These functions are glue: they fetch rows
// as service_role, hand them to the pure functions in src/lib/, and write the results back. No
// decision logic lives here.
//
// Every step takes an optional `ctx`:
//   ctx.workshopIds  restrict the step to these workshops (tests use it to stay out of other data;
//                    production leaves it undefined, meaning every workshop)
//   ctx.now          the run's clock (tests); defaults to the real time
//   ctx.leadTimes    (createReminders only) the lead times to use; defaults to 30, 14, 7, 0
//   ctx.skipVehicleIds  (recomputeKmPerDay only) 'all', or a Set of vehicle ids whose km/day must
//                    not be recomputed this run because their error_pct could not be written
import { selectDueCycle } from '../../src/lib/dueCycle.ts'
import { effectiveDaysToDue, estimatedCurrentMileage, wholeDaysBetween } from '../../src/lib/effectiveDaysToDue.ts'
import { estimateErrorPct } from '../../src/lib/estimateError.ts'
import { defaultKmPerDay } from '../../src/lib/kmPerDay.ts'
import { resolveKmPerDayTier } from '../../src/lib/kmPerDayTiers.ts'
import { nextLeadTimeToFire } from '../../src/lib/leadTime.ts'

const PAGE_SIZE = 1000

/** A step failure that says which vehicles still have an unwritten error_pct ('all' = unknown). */
export class StepError extends Error {
  constructor(message, { pendingVehicleIds = 'all' } = {}) {
    super(message)
    this.name = 'StepError'
    this.pendingVehicleIds = pendingVehicleIds
  }
}

function log(level, step, fields) {
  const line = JSON.stringify({ level, step, ...fields })
  if (level === 'error') console.error(line)
  else if (level === 'warn') console.warn(line)
  else console.log(line)
}

/** Reads every row of a table in pages, ordered by id, optionally narrowed by `apply(query)`. */
async function fetchAll(admin, table, columns, apply) {
  const rows = []
  for (let from = 0; ; from += PAGE_SIZE) {
    let query = admin.from(table).select(columns)
    if (apply) query = apply(query)
    const { data, error } = await query.order('id').range(from, from + PAGE_SIZE - 1)
    if (error) throw new Error(`Could not read ${table}: ${error.message}`)
    rows.push(...data)
    if (data.length < PAGE_SIZE) return rows
  }
}

const inScope = (ctx) => (query) => (ctx.workshopIds ? query.in('workshop_id', ctx.workshopIds) : query)
/** Same scope, and only active readings: a voided reading is never used (Requirements 12.13, 12.15). */
const activeInScope = (ctx) => (query) => inScope(ctx)(query).is('voided_at', null)

function groupBy(rows, key) {
  const map = new Map()
  for (const row of rows) {
    const k = typeof key === 'function' ? key(row) : row[key]
    if (!map.has(k)) map.set(k, [])
    map.get(k).push(row)
  }
  return map
}

const round4 = (n) => Math.round(n * 10000) / 10000

/** The rate an estimate used before this run changed anything: the stored value, else the use's default. */
function effectiveRate(vehicle) {
  if (vehicle.km_per_day !== null && vehicle.km_per_day !== undefined) return Number(vehicle.km_per_day)
  return defaultKmPerDay(vehicle.vehicle_use) ?? defaultKmPerDay('private')
}

/** Calendar date (YYYY-MM-DD) in Africa/Lagos, the zone the job's schedule is written in. */
function lagosDate(date) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos' }).format(date)
}

/** Step 2 prerequisite: every vehicle's rate as it stands before this run recomputes anything. */
export async function loadKmPerDaySnapshot(admin, ctx = {}) {
  const vehicles = await fetchAll(admin, 'vehicles', 'id,vehicle_use,km_per_day', inScope(ctx))
  return new Map(vehicles.map((v) => [v.id, effectiveRate(v)]))
}

/** Step 2 (Requirement 6): write error_pct once, from the pre-run snapshot, never overwriting. */
export async function writeEstimateErrors(admin, snapshot, ctx = {}) {
  const readings = await fetchAll(admin, 'odometer_readings', 'id,vehicle_id,reading_km,read_at,error_pct', activeInScope(ctx))
  const pending = new Set()
  let written = 0
  let skipped = 0
  for (const list of groupBy(readings, 'vehicle_id').values()) {
    list.sort((a, b) => Date.parse(a.read_at) - Date.parse(b.read_at) || a.id.localeCompare(b.id))
    for (let i = 1; i < list.length; i++) {
      const r2 = list[i]
      if (r2.error_pct !== null) continue
      const rate = snapshot.get(r2.vehicle_id)
      const r1 = list[i - 1]
      const pct = rate === undefined ? null : estimateErrorPct(
        { readingKm: r1.reading_km, readAt: r1.read_at },
        { readingKm: r2.reading_km, readAt: r2.read_at },
        rate,
      )
      if (pct === null) {
        skipped++
        continue
      }
      const { error } = await admin.from('odometer_readings').update({ error_pct: round4(pct) }).eq('id', r2.id).is('error_pct', null)
      if (error) {
        pending.add(r2.vehicle_id)
        log('error', 'error_pct', { reading: r2.id, vehicle: r2.vehicle_id, message: error.message })
      } else written++
    }
  }
  log('info', 'error_pct', { written, skipped, failedVehicles: pending.size })
  if (pending.size > 0) {
    throw new StepError(`error_pct could not be written for ${pending.size} vehicle(s)`, { pendingVehicleIds: pending })
  }
  return { written, skipped }
}

/** Step 3 (Requirement 5): resolve each vehicle's km/day tier and store it only when it changed. */
export async function recomputeKmPerDay(admin, ctx = {}) {
  if (ctx.skipVehicleIds === 'all') {
    log('warn', 'km_per_day', { message: 'skipped for every vehicle because error_pct could not be read or written' })
    return { updated: 0, unchanged: 0, skipped: 'all' }
  }
  const skip = ctx.skipVehicleIds ?? new Set()
  const vehicles = await fetchAll(admin, 'vehicles', 'id,workshop_id,vehicle_use,km_per_day,km_per_day_source', inScope(ctx))
  const readings = await fetchAll(admin, 'odometer_readings', 'id,vehicle_id,reading_km,read_at', activeInScope(ctx))
  const readingsByVehicle = groupBy(readings, 'vehicle_id')
  const readingsOf = (id) => readingsByVehicle.get(id) ?? []
  const peers = groupBy(vehicles, (v) => `${v.workshop_id}|${v.vehicle_use}`)
  let updated = 0
  let unchanged = 0
  let skippedCount = 0
  const failures = []
  for (const v of vehicles) {
    if (skip.has(v.id)) {
      skippedCount++
      continue
    }
    const peerReadings = (peers.get(`${v.workshop_id}|${v.vehicle_use}`) ?? []).filter((p) => p.id !== v.id).map((p) => readingsOf(p.id))
    const resolved = resolveKmPerDayTier({ ownReadings: readingsOf(v.id), peerReadings, vehicleUse: v.vehicle_use })
    if (resolved.warning) log('warn', 'km_per_day', { vehicle: v.id, message: resolved.warning })
    const value = round4(resolved.value)
    const same = v.km_per_day !== null && Math.abs(Number(v.km_per_day) - value) < 1e-9 && v.km_per_day_source === resolved.source
    if (same) {
      unchanged++
      continue
    }
    const { error } = await admin.from('vehicles').update({ km_per_day: value, km_per_day_source: resolved.source }).eq('id', v.id)
    if (error) {
      failures.push(v.id)
      log('error', 'km_per_day', { vehicle: v.id, message: error.message })
    } else updated++
  }
  log('info', 'km_per_day', { updated, unchanged, skipped: skippedCount, failed: failures.length })
  if (failures.length > 0) throw new StepError(`km/day could not be updated for ${failures.length} vehicle(s)`)
  return { updated, unchanged, skipped: skippedCount }
}

/**
 * Consent for service reminders: at least one channel whose current service_reminders consent is
 * 'given' (decided 14 Dec). A withdrawal on one channel does not block the others; Spec 4's send
 * step must use only the consented channels, preferred channel first.
 */
export function consentGiven(currentConsents) {
  return currentConsents.some((c) => c.status === 'given')
}

/** Step 4 (Requirements 2 to 4): one queued reminder per Due_Cycle at most, never back-filled. */
export async function createReminders(admin, ctx = {}) {
  const scope = inScope(ctx)
  const [records, vehicles, readings, consents, reminders] = await Promise.all([
    fetchAll(admin, 'service_records', 'id,workshop_id,vehicle_id,status,last_service_date,next_due_date,next_due_mileage', scope),
    fetchAll(admin, 'vehicles', 'id,workshop_id,customer_id,vehicle_use,km_per_day', scope),
    fetchAll(admin, 'odometer_readings', 'id,vehicle_id,reading_km,read_at', (q) => scope(q).is('voided_at', null)),
    fetchAll(admin, 'current_consents', 'id,customer_id,status', (q) => scope(q).eq('purpose', 'service_reminders')),
    fetchAll(admin, 'reminders', 'id,service_record_id,lead_days', scope),
  ])
  const today = lagosDate(ctx.now ?? new Date())
  const vehicleById = new Map(vehicles.map((v) => [v.id, v]))
  const latestReading = new Map()
  for (const r of readings) {
    const cur = latestReading.get(r.vehicle_id)
    if (!cur || Date.parse(r.read_at) > Date.parse(cur.read_at)) latestReading.set(r.vehicle_id, r)
  }
  const consentsByCustomer = groupBy(consents, 'customer_id')
  const leadsByRecord = groupBy(reminders, 'service_record_id')
  let created = 0
  let noConsent = 0
  let notDue = 0
  const failures = []
  for (const [vehicleId, vehicleRecords] of groupBy(records, 'vehicle_id')) {
    const vehicle = vehicleById.get(vehicleId)
    if (!vehicle) continue
    // service_records has no created_at column; id order keeps a full tie deterministic.
    const candidates = [...vehicleRecords].sort((a, b) => a.id.localeCompare(b.id)).map((r) => ({ ...r, created_at: '' }))
    const cycle = selectDueCycle(candidates)
    if (!cycle) continue
    if (!consentGiven(consentsByCustomer.get(vehicle.customer_id) ?? [])) {
      noConsent++
      continue
    }
    const rate = effectiveRate(vehicle)
    const last = latestReading.get(vehicleId)
    const estimate = last
      ? estimatedCurrentMileage(last.reading_km, rate, Math.max(0, wholeDaysBetween(lagosDate(new Date(last.read_at)), today)))
      : null
    const effective = effectiveDaysToDue({
      nextDueDate: cycle.next_due_date,
      nextDueMileage: cycle.next_due_mileage,
      estimatedCurrentMileage: estimate,
      kmPerDay: rate,
      today,
    })
    if (!effective) {
      notDue++
      continue
    }
    const existing = (leadsByRecord.get(cycle.id) ?? []).map((r) => r.lead_days)
    const lead = nextLeadTimeToFire(effective.days, existing, ctx.leadTimes)
    if (lead === null) {
      notDue++
      continue
    }
    const { error } = await admin.from('reminders').insert({
      workshop_id: cycle.workshop_id,
      vehicle_id: vehicleId,
      service_record_id: cycle.id,
      trigger: effective.trigger,
      lead_days: lead,
      due_on: cycle.next_due_date,
      status: 'queued',
    })
    if (error && error.code !== '23505') {
      failures.push(cycle.id)
      log('error', 'reminders', { serviceRecord: cycle.id, message: error.message })
    } else if (!error) created++
  }
  log('info', 'reminders', { created, noConsent, notDue, failed: failures.length })
  if (failures.length > 0) throw new StepError(`${failures.length} reminder(s) could not be created`)
  return { created, noConsent, notDue }
}

// Task 11.1: example tests for seed.sql (Requirements 15.2-15.7).
import { before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { alwaysLocalQuery } from './helpers.ts'

const WA = 'a0000000-0000-4000-8000-000000000001'
const WB = 'b0000000-0000-4000-8000-000000000001'
const TABLES = [
  'workshops', 'workshop_members', 'customers', 'consents', 'vehicles', 'odometer_readings',
  'service_records', 'service_costs', 'reminders', 'customer_replies', 'vehicle_passports',
]

function runSeed() {
  const env = { ...process.env }
  delete env.AWS_PROFILE
  execFileSync('aws', ['amplifygen3', 'local', 'backend', 'seed'], { env, encoding: 'utf8', cwd: process.cwd() })
}

function snapshot(): Record<string, number> {
  const out: Record<string, number> = {}
  for (const t of TABLES) {
    const where = t === 'workshops' ? `id in ('${WA}','${WB}')` : `workshop_id in ('${WA}','${WB}')`
    const [row] = alwaysLocalQuery<{ n: string }>(`select count(*) as n from public.${t} where ${where}`)
    out[t] = Number(row.n)
  }
  return out
}

const count = (sql: string) => Number(alwaysLocalQuery<{ n: string }>(sql)[0].n)

let first: Record<string, number>
let second: Record<string, number>

before(() => {
  runSeed()
  first = snapshot()
  runSeed()
  second = snapshot()
})

describe('seed idempotency', () => {
  it('running local backend seed twice gives identical row counts for every seeded table', () => {
    assert.deepEqual(second, first)
  })
})

describe('Workshop_A volumes', () => {
  it('has the required row counts', () => {
    const c = (t: string) => count(`select count(*) as n from public.${t} where workshop_id = '${WA}'`)
    assert.ok(c('customers') >= 6)
    assert.ok(c('vehicles') >= 8)
    assert.ok(c('service_records') >= 8)
    assert.ok(c('odometer_readings') >= 10)
    assert.ok(c('reminders') >= 6)
    assert.equal(c('customer_replies'), 3)
  })

  it('every service record has a service_costs row, and one has a warranty period', () => {
    assert.equal(
      count(`select count(*) as n from public.service_records sr where workshop_id = '${WA}'
             and not exists (select 1 from public.service_costs sc where sc.service_record_id = sr.id)`),
      0,
    )
    assert.ok(count(`select count(*) as n from public.service_records where workshop_id = '${WA}' and warranty_period_days is not null`) >= 1)
  })

  it('reminders cover at least 4 statuses; replies cover more than one ai_category', () => {
    assert.ok(count(`select count(distinct status) as n from public.reminders where workshop_id = '${WA}'`) >= 4)
    assert.ok(count(`select count(distinct ai_category) as n from public.customer_replies where workshop_id = '${WA}'`) > 1)
  })

  it('has exactly one active and one inactive passport', () => {
    assert.equal(count(`select count(*) as n from public.vehicle_passports where workshop_id = '${WA}' and active`), 1)
    assert.equal(count(`select count(*) as n from public.vehicle_passports where workshop_id = '${WA}' and not active`), 1)
  })
})

describe('Workshop_B volumes', () => {
  it('has at least 2 customers, vehicles and service records', () => {
    for (const t of ['customers', 'vehicles', 'service_records']) {
      assert.ok(count(`select count(*) as n from public.${t} where workshop_id = '${WB}'`) >= 2, t)
    }
  })
})

describe('consent mix and shared phone', () => {
  it('has customers with given, withdrawn and no consent', () => {
    const base = `select count(*) as n from public.customers c where c.workshop_id = '${WA}'`
    const cur = (s: string) =>
      `exists (select 1 from public.current_consents cc where cc.customer_id = c.id and cc.status = '${s}')`
    assert.ok(count(`${base} and ${cur('given')}`) >= 1)
    assert.ok(count(`${base} and ${cur('withdrawn')}`) >= 1)
    assert.ok(count(`${base} and not exists (select 1 from public.consents k where k.customer_id = c.id)`) >= 1)
  })

  it('exactly one pair of Workshop_A customers shares a phone number', () => {
    const groups = alwaysLocalQuery<{ n: string }>(
      `select count(*) as n from public.customers where workshop_id = '${WA}' and phone_e164 is not null
       group by phone_e164 having count(*) > 1`,
    )
    assert.equal(groups.length, 1)
    assert.equal(Number(groups[0].n), 2)
  })
})

describe('fictional data formats', () => {
  const ids = `('${WA}','${WB}')`
  it('every phone number matches +234 800 000 0xxx', () => {
    const bad = count(
      `select count(*) as n from public.customers where workshop_id in ${ids}
       and ((phone_e164 is not null and phone_e164 !~ '^\\+2348000000[0-9]{3}$')
         or (whatsapp_e164 is not null and whatsapp_e164 !~ '^\\+2348000000[0-9]{3}$'))`,
    )
    assert.equal(bad, 0)
    assert.equal(
      count(`select count(*) as n from public.workshops where id in ${ids} and whatsapp_number !~ '^\\+2348000000[0-9]{3}$'`),
      0,
    )
  })

  it('every email ends @example.com', () => {
    assert.equal(
      count(`select count(*) as n from public.customers where workshop_id in ${ids} and email is not null and email not like '%@example.com'`),
      0,
    )
  })

  it('every plate starts with DEM', () => {
    assert.equal(
      count(`select count(*) as n from public.vehicles where workshop_id in ${ids} and (plate_normalised is null or plate_normalised not like 'DEM%')`),
      0,
    )
  })
})

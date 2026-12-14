// Spec 3 task 9.1: seed-demo-workshop.sql and reset_demo_workshop() agree. The file is run through
// `local backend seed --file`; the state it produces must match a direct rpc() call. Dates are
// relative to now() and some consent ids are random, so those values are masked before comparing; the serial `seq` column differs per call and is ignored.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { serviceClient, TEST_ENV } from './helpers.ts'
const DEMO_WORKSHOP = 'd0000000-0000-4000-9000-000000000001'
const TABLES: Array<[string, string]> = [
  ['workshops', 'id'], ['workshop_members', 'workshop_id'], ['customers', 'workshop_id'], ['consents', 'workshop_id'],
  ['vehicles', 'workshop_id'], ['service_records', 'workshop_id'], ['odometer_readings', 'workshop_id'],
  ['service_costs', 'workshop_id'], ['reminders', 'workshop_id'],
]
function mask(value: unknown): unknown {
  if (typeof value !== 'string') return value
  if (/^\d{4}-\d{2}-\d{2}/.test(value)) return '<time>'
  // Seed ids are fixed (d0000000-0000-4000-9000-...); any other uuid came from gen_random_uuid().
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-/.test(value) && !/^d\d000000-0000-4000-9000-/.test(value)) return '<random-id>'
  return value
}
async function normalisedState() {
  const svc = serviceClient()
  const out: Record<string, string[]> = {}
  for (const [table, col] of TABLES) {
    const { data, error } = await svc.from(table).select('*').eq(col, DEMO_WORKSHOP)
    assert.equal(error, null, error?.message)
    out[table] = ((data ?? []) as Array<Record<string, unknown>>)
      .map((row) => JSON.stringify(Object.fromEntries(Object.entries(row).filter(([k]) => k !== 'seq').sort().map(([k, v]) => [k, mask(v)]))))
      .sort()
  }
  return out
}
describe('seed-demo-workshop.sql', { skip: TEST_ENV !== 'local' ? 'local stack only' : false }, () => {
  it('is a one-line caller of reset_demo_workshop()', () => {
    const sql = readFileSync(new URL('../seed-demo-workshop.sql', import.meta.url), 'utf8')
    const code = sql.split('\n').filter((l) => l.trim() !== '' && !l.trim().startsWith('--'))
    assert.deepEqual(code, ['select public.reset_demo_workshop();'])
  })
  it('produces the same Demo Workshop state as calling the function directly', async () => {
    const env = { ...process.env }
    delete env.AWS_PROFILE
    const out = execFileSync('aws', ['amplifygen3', 'local', 'backend', 'seed', '--file', 'seed-demo-workshop.sql'], { env, encoding: 'utf8' })
    assert.match(out, /"ok": true/)
    const viaFile = await normalisedState()
    const rpc = await serviceClient().rpc('reset_demo_workshop')
    assert.equal(rpc.error, null, rpc.error?.message)
    const viaRpc = await normalisedState()
    assert.deepEqual(viaFile, viaRpc)
    assert.ok(viaFile.customers.length >= 10 && viaFile.vehicles.length > 0 && viaFile.service_costs.length === 9)
  })
})

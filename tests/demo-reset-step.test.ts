// Spec 3 tasks 10 and 10.1: the handler's demo-reset step (functions/daily-reminder-job/demoReset.mjs).
// The step is invoked directly, with the same service_role client the other integration tests use,
// against the local stack. Local only: it rewrites the local Demo Workshop.
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
// @ts-expect-error plain .mjs module with JSDoc types only
import { runDemoReset } from '../functions/daily-reminder-job/demoReset.mjs'
import { alwaysLocalQuery, serviceClient, TEST_ENV } from './helpers.ts'
const DEMO_WORKSHOP = 'd0000000-0000-4000-9000-000000000001'
describe('runDemoReset: configuration and failure handling (no database)', () => {
  it('refuses to run, without calling the database, when RESET_TARGET_ENV is missing or unknown', async () => {
    let calls = 0
    const admin = { rpc: async () => { calls++; return { error: null } } }
    for (const env of [undefined, '', 'local', 'staging']) {
      await assert.rejects(() => runDemoReset(admin, env), /RESET_TARGET_ENV/)
    }
    assert.equal(calls, 0)
  })
  it('calls only reset_demo_workshop, once, for preview and for production', async () => {
    const seen: string[][] = []
    const admin = { rpc: async (...args: string[]) => { seen.push(args); return { error: null } } }
    assert.deepEqual(await runDemoReset(admin, 'preview'), { step: 'demo_reset', status: 'ok', env: 'preview' })
    assert.deepEqual(await runDemoReset(admin, 'production'), { step: 'demo_reset', status: 'ok', env: 'production' })
    assert.deepEqual(seen, [['reset_demo_workshop'], ['reset_demo_workshop']])
  })
  it('logs one structured success line on success, and none on failure', async () => {
    const lines: string[] = []
    const original = console.log
    console.log = (...a: unknown[]) => { lines.push(a.join(' ')) }
    try {
      await runDemoReset({ rpc: async () => ({ error: null }) }, 'preview')
      await runDemoReset({ rpc: async () => ({ error: { message: 'x' } }) }, 'preview').catch(() => undefined)
    } finally {
      console.log = original
    }
    assert.deepEqual(lines.map((l) => JSON.parse(l)), [{ level: 'info', step: 'demo_reset', status: 'ok', env: 'preview' }])
  })
  it('turns an RPC error into a clear error naming the environment and the cause', async () => {
    const admin = { rpc: async () => ({ error: { message: 'forced failure', code: 'P0001' } }) }
    await assert.rejects(() => runDemoReset(admin, 'preview'), /Demo reset failed in preview: forced failure \(code P0001\)/)
  })
})
describe('runDemoReset: against the local stack', { skip: TEST_ENV !== 'local' ? 'local stack only' : false }, () => {
  it('produces the same Demo Workshop as calling reset_demo_workshop() directly', async () => {
    const svc = serviceClient()
    const stray = await svc.from('customers').insert({ workshop_id: DEMO_WORKSHOP, full_name: 'Step Test Stray Customer' })
    assert.equal(stray.error, null, stray.error?.message)
    const result = await runDemoReset(svc, 'preview')
    assert.equal(result.status, 'ok')
    const counts = () => alwaysLocalQuery(
      `select (select count(*) from public.customers where workshop_id = '${DEMO_WORKSHOP}')::text as customers,
              (select count(*) from public.vehicles where workshop_id = '${DEMO_WORKSHOP}')::text as vehicles,
              (select count(*) from public.service_records where workshop_id = '${DEMO_WORKSHOP}')::text as records,
              (select count(*) from public.service_costs where workshop_id = '${DEMO_WORKSHOP}')::text as costs,
              (select count(*) from public.customers where full_name = 'Step Test Stray Customer')::text as stray`,
    )[0]
    const viaStep = counts()
    assert.equal(viaStep.stray, '0', 'the stray row must be gone')
    const direct = await svc.rpc('reset_demo_workshop')
    assert.equal(direct.error, null, direct.error?.message)
    assert.deepEqual(counts(), viaStep)
  })
  it('leaves the Demo_User password alone: the demo sign-in still works afterwards', async () => {
    const { readFileSync } = await import('node:fs')
    const { createClient } = await import('@aws-amplifygen3/backend-client-js')
    const { BACKEND_URL, PUBLISHABLE_KEY } = await import('./helpers.ts')
    await runDemoReset(serviceClient(), 'preview')
    const client = createClient(BACKEND_URL, PUBLISHABLE_KEY)
    const password = readFileSync(new URL('../.secrets/demo-password', import.meta.url), 'utf8')
    const signIn = await client.auth.signIn.email({ email: 'demo@example.com', password })
    assert.equal(signIn.error, null)
  })
})

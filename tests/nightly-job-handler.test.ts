// Spec 3 tasks 10 and 14: order of the four steps and the failure rule, observed with recording
// stand-ins for the steps (the real steps are exercised against the local stack in
// nightly-job.integration.test.ts).
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
// @ts-expect-error plain .mjs module with JSDoc types only
import { runNightlyJob } from '../functions/daily-reminder-job/index.mjs'
// @ts-expect-error plain .mjs module with JSDoc types only
import { runDemoReset } from '../functions/daily-reminder-job/demoReset.mjs'
// @ts-expect-error plain .mjs module with JSDoc types only
import { consentGiven, StepError } from '../functions/daily-reminder-job/steps.mjs'
type Fail = Partial<Record<'demo_reset' | 'snapshot' | 'error_pct' | 'km_per_day' | 'reminders', Error>>
function recorder(fail: Fail = {}) {
  const calls: string[] = []
  const seen: { skipVehicleIds?: unknown; leadTimes?: number[] } = {}
  const step = (name: keyof Fail) => { calls.push(name); if (fail[name]) throw fail[name] }
  const steps = {
    runDemoReset: async () => step('demo_reset'),
    // records the lead times createReminders receives (see the REMINDER_LEAD_DAYS tests)
    loadKmPerDaySnapshot: async () => { step('snapshot'); return new Map() },
    writeEstimateErrors: async () => step('error_pct'),
    recomputeKmPerDay: async (_a: unknown, ctx: { skipVehicleIds?: unknown }) => { seen.skipVehicleIds = ctx.skipVehicleIds; step('km_per_day') },
    createReminders: async (_a: unknown, ctx: { leadTimes?: number[] }) => { seen.leadTimes = ctx.leadTimes; step('reminders') },
  }
  return { calls, steps, seen }
}
async function run(steps: unknown, env: string | undefined = 'preview') {
  const lines: string[] = []
  const original = console.error
  console.error = (...a: unknown[]) => { lines.push(a.join(' ')) }
  try {
    await runNightlyJob({}, env, { steps, allWorkshops: true })
    return { lines, error: null as unknown as Error | null }
  } catch (error) {
    return { lines, error: error as Error }
  } finally {
    console.error = original
  }
}
const ALL = ['demo_reset', 'snapshot', 'error_pct', 'km_per_day', 'reminders']
describe('runNightlyJob: order and the demo reset', () => {
  it('on success runs the steps in the fixed order and logs no error', async () => {
    const { calls, steps, seen } = recorder()
    const r = await run(steps)
    assert.equal(r.error, null)
    assert.deepEqual(calls, ALL)
    assert.deepEqual(r.lines, [])
    assert.equal(seen.skipVehicleIds, undefined)
  })
  it('a failed reset is logged as one structured line, steps 2 to 4 still run, then the invocation fails', async () => {
    const { calls, steps } = recorder({ demo_reset: new Error('Demo reset failed in preview: boom') })
    const r = await run(steps)
    assert.deepEqual(calls, ALL)
    assert.match(String(r.error?.message), /Demo reset failed in preview: boom/)
    assert.equal(r.lines.length, 1)
    assert.deepEqual(JSON.parse(r.lines[0]), { level: 'error', step: 'demo_reset', env: 'preview', message: 'Demo reset failed in preview: boom' })
  })
  it('an empty RESET_TARGET_ENV is handled the same way', async () => {
    const { calls, steps } = recorder()
    const r = await run({ ...steps, runDemoReset }, '')
    assert.deepEqual(calls, ['snapshot', 'error_pct', 'km_per_day', 'reminders'])
    assert.match(String(r.error?.message), /RESET_TARGET_ENV/)
    assert.equal(r.lines.length, 1)
  })
})
describe('runNightlyJob: error_pct fails', () => {
  it('still runs km/day and reminders, skips km/day only for the vehicles left pending, then fails', async () => {
    const pending = new Set(['v1', 'v2'])
    const { calls, steps, seen } = recorder({ error_pct: new StepError('error_pct could not be written for 2 vehicle(s)', { pendingVehicleIds: pending }) })
    const r = await run(steps)
    assert.deepEqual(calls, ALL)
    assert.equal(seen.skipVehicleIds, pending)
    assert.match(String(r.error?.message), /error_pct: error_pct could not be written for 2 vehicle/)
    assert.equal(r.lines.length, 1)
    assert.equal(JSON.parse(r.lines[0]).step, 'error_pct')
  })
  it('an error with no vehicle list means km/day is skipped for every vehicle', async () => {
    const { calls, steps, seen } = recorder({ error_pct: new Error('could not read odometer_readings') })
    await run(steps)
    assert.deepEqual(calls, ALL)
    assert.equal(seen.skipVehicleIds, 'all')
  })
  it('a failed snapshot skips error_pct (nothing to measure against), skips km/day for all, still runs reminders', async () => {
    const { calls, steps, seen } = recorder({ snapshot: new Error('could not read vehicles') })
    const r = await run(steps)
    assert.deepEqual(calls, ['demo_reset', 'snapshot', 'km_per_day', 'reminders'])
    assert.equal(seen.skipVehicleIds, 'all')
    assert.match(String(r.error?.message), /km_per_day_snapshot: could not read vehicles/)
  })
})
describe('runNightlyJob: km/day or reminders fail', () => {
  it('a km/day failure still runs reminders, then fails the invocation', async () => {
    const { calls, steps } = recorder({ km_per_day: new Error('km/day could not be updated for 1 vehicle(s)') })
    const r = await run(steps)
    assert.deepEqual(calls, ALL)
    assert.match(String(r.error?.message), /km_per_day: km\/day could not be updated/)
    assert.equal(r.lines.length, 1)
  })
  it('a reminders failure fails the invocation and hides nothing', async () => {
    const { steps } = recorder({ reminders: new Error('1 reminder(s) could not be created') })
    const r = await run(steps)
    assert.match(String(r.error?.message), /reminders: 1 reminder/)
  })
  it('several failures are each logged and all named in the final error', async () => {
    const { calls, steps } = recorder({ demo_reset: new Error('a'), error_pct: new Error('b'), km_per_day: new Error('c') })
    const r = await run(steps)
    assert.deepEqual(calls, ALL)
    assert.equal(r.lines.length, 3)
    assert.match(String(r.error?.message), /demo_reset: a; error_pct: b; km_per_day: c/)
  })
})
describe('runNightlyJob: unscoped-run guard', () => {
  const withoutLambda = async (fn: () => Promise<unknown>) => {
    const saved = process.env.AWS_LAMBDA_FUNCTION_NAME
    delete process.env.AWS_LAMBDA_FUNCTION_NAME
    try { return await fn() } finally { if (saved !== undefined) process.env.AWS_LAMBDA_FUNCTION_NAME = saved }
  }
  it('outside Lambda, a run with no scope is refused before any step runs', async () => {
    const { calls, steps } = recorder()
    await withoutLambda(async () => {
      await assert.rejects(() => runNightlyJob({}, 'preview', { steps }), /Refusing to run the nightly job across every workshop/)
    })
    assert.deepEqual(calls, [])
  })
  it('an empty or malformed workshopIds list, or both options at once, is refused', async () => {
    const { calls, steps } = recorder()
    await assert.rejects(() => runNightlyJob({}, 'preview', { steps, workshopIds: [] }), /non-empty list/)
    await assert.rejects(() => runNightlyJob({}, 'preview', { steps, workshopIds: [''] }), /non-empty list/)
    await assert.rejects(() => runNightlyJob({}, 'preview', { steps, workshopIds: ['w1'], allWorkshops: true }), /not both/)
    assert.deepEqual(calls, [])
  })
  it('allWorkshops: true, or running inside Lambda, allows an unscoped run', async () => {
    const a = recorder()
    await withoutLambda(() => runNightlyJob({}, 'preview', { steps: a.steps, allWorkshops: true }))
    assert.deepEqual(a.calls, ALL)
    const b = recorder()
    const saved = process.env.AWS_LAMBDA_FUNCTION_NAME
    process.env.AWS_LAMBDA_FUNCTION_NAME = 'DailyReminderJob'
    try { await runNightlyJob({}, 'preview', { steps: b.steps }) } finally {
      if (saved === undefined) delete process.env.AWS_LAMBDA_FUNCTION_NAME
      else process.env.AWS_LAMBDA_FUNCTION_NAME = saved
    }
    assert.deepEqual(b.calls, ALL)
  })
})
describe('runNightlyJob: REMINDER_LEAD_DAYS', () => {
  const runWith = async (setting: string | undefined) => {
    const r = recorder()
    const lines: string[] = []
    const original = console.error
    console.error = (...a: unknown[]) => { lines.push(a.join(' ')) }
    let error: unknown = null
    try { await runNightlyJob({}, 'preview', { steps: r.steps, allWorkshops: true, reminderLeadDays: setting }) } catch (e) { error = e } finally { console.error = original }
    return { ...r, lines, error }
  }
  it('unset uses 30, 14, 7, 0 and logs nothing', async () => {
    const r = await runWith(undefined)
    assert.deepEqual(r.seen.leadTimes, [30, 14, 7, 0])
    assert.deepEqual(r.lines, [])
    assert.equal(r.error, null)
  })
  it('a valid subset is passed to the reminders step', async () => {
    const r = await runWith('14,0')
    assert.deepEqual(r.seen.leadTimes, [14, 0])
    assert.equal(r.error, null)
  })
  it('an invalid value logs one structured error, still runs every step with the default, then fails the run', async () => {
    const r = await runWith('30,14,7,3')
    assert.deepEqual(r.seen.leadTimes, [30, 14, 7, 0])
    assert.deepEqual(r.calls, ALL, 'every step still runs, using the default')
    assert.ok(r.error instanceof Error, 'the run ends as failed so the misconfiguration is visible')
    assert.match((r.error as Error).message, /config: Invalid reminder lead time: 3\./)
    assert.equal(r.lines.length, 1)
    const line = JSON.parse(r.lines[0])
    assert.equal(line.level, 'error')
    assert.equal(line.step, 'config')
    assert.match(line.message, /Invalid reminder lead time: 3\. .*Using 30,14,7,0/)
  })
  it('reads process.env.REMINDER_LEAD_DAYS when no override is given', async () => {
    const saved = process.env.REMINDER_LEAD_DAYS
    process.env.REMINDER_LEAD_DAYS = '7'
    try {
      const r = recorder()
      await runNightlyJob({}, 'preview', { steps: r.steps, allWorkshops: true })
      assert.deepEqual(r.seen.leadTimes, [7])
    } finally {
      if (saved === undefined) delete process.env.REMINDER_LEAD_DAYS
      else process.env.REMINDER_LEAD_DAYS = saved
    }
  })
})
describe('consentGiven', () => {
  it('true when any channel is given, even if another is withdrawn; false with none given', () => {
    assert.equal(consentGiven([{ status: 'given' }]), true)
    assert.equal(consentGiven([{ status: 'withdrawn' }, { status: 'given' }]), true)
    assert.equal(consentGiven([{ status: 'withdrawn' }]), false)
    assert.equal(consentGiven([]), false)
  })
})

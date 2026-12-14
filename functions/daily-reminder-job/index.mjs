// Nightly Reminder_Job (Spec 3). Four steps in a fixed order (design.md, "Lambda handler"):
//   1. demo reset   2. error_pct   3. km/day   4. reminders
// The decision logic lives in src/lib/ and is bundled unchanged by `sam build` (esbuild); the steps
// themselves are in demoReset.mjs and steps.mjs.
//
// FAILURE RULE: a failed step is logged as a structured error line and the later steps still run,
// because a demo-data problem must not stop real customers' reminders. The invocation then ends as
// failed so the failure shows in Lambda, and AWS may retry it (every step is safe to run again).
// Two cases need care, both handled below:
//   - error_pct failed: km/day is NOT recomputed for the vehicles whose error_pct is still unwritten
//     (all vehicles if that is unknown). Recomputing first would make the next run measure those
//     readings against the new rate instead of the one that made the estimate, and error_pct can
//     never be corrected once written.
//   - km/day failed: reminders still run, using each vehicle's last stored rate (or its use's
//     default when none is stored). That rate is the one the previous run used, so it is safe.
import { createClient } from '@aws-amplifygen3/backend-client-js'
import { fromNodeProviderChain } from '@aws-sdk/credential-providers'
import { runDemoReset } from './demoReset.mjs'
import { createReminders, loadKmPerDaySnapshot, recomputeKmPerDay, writeEstimateErrors } from './steps.mjs'
import { parseLeadDaysSetting } from '../../src/lib/leadTime.ts'

const defaultSteps = { runDemoReset, loadKmPerDaySnapshot, writeEstimateErrors, recomputeKmPerDay, createReminders }

/**
 * Guard (added 14 Dec after an unscoped hand run touched every local workshop): steps 2 to 4 may
 * run across ALL workshops only inside Lambda, or when the caller passes `allWorkshops: true`.
 * Anything else must name the workshops it means with `workshopIds`. Checked before any step runs.
 */
export function assertScopeAllowed(options = {}) {
  const { workshopIds, allWorkshops } = options
  if (workshopIds !== undefined) {
    if (allWorkshops) throw new Error('Pass either workshopIds or allWorkshops, not both.')
    if (!Array.isArray(workshopIds) || workshopIds.length === 0 || workshopIds.some((id) => typeof id !== 'string' || id === '')) {
      throw new Error('workshopIds must be a non-empty list of workshop ids.')
    }
    return
  }
  if (allWorkshops === true || process.env.AWS_LAMBDA_FUNCTION_NAME) return
  throw new Error('Refusing to run the nightly job across every workshop outside Lambda. Pass workshopIds, or allWorkshops: true if you really mean every workshop.')
}

function logFailure(step, env, err) {
  console.error(JSON.stringify({ level: 'error', step, env: env ?? null, message: err.message }))
}

/**
 * Runs the four steps in order, applying the failure rule above.
 * `options.reminderLeadDays` overrides REMINDER_LEAD_DAYS (tests). `options.steps` replaces individual steps (tests); `options.workshopIds` and `options.now` are passed
 * to steps 2 to 4 as ctx. The real handler passes neither and relies on running inside Lambda
 * (see assertScopeAllowed).
 */
export async function runNightlyJob(admin, env, options = {}) {
  assertScopeAllowed(options)
  const steps = { ...defaultSteps, ...(options.steps ?? {}) }
  const failures = []
  // Requirement 7: lead times come from REMINDER_LEAD_DAYS. An invalid value is logged, the default
  // 30,14,7,0 is used so real customers' reminders still go out, and the run ends as failed so the
  // misconfiguration is visible (14 Dec).
  const setting = 'reminderLeadDays' in options ? options.reminderLeadDays : process.env.REMINDER_LEAD_DAYS
  const { leadTimes, error: leadTimesError } = parseLeadDaysSetting(setting)
  if (leadTimesError) {
    failures.push({ name: 'config', error: new Error(leadTimesError) })
    logFailure('config', env, new Error(leadTimesError))
  }
  const ctx = { workshopIds: options.workshopIds, now: options.now, leadTimes }
  const attempt = async (name, fn) => {
    try {
      return { value: await fn(), error: null }
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err))
      failures.push({ name, error })
      logFailure(name, env, error)
      return { value: undefined, error }
    }
  }

  await attempt('demo_reset', () => steps.runDemoReset(admin, env)) // step 1

  let skipVehicleIds // set when step 2 leaves some error_pct unwritten
  const snapshot = await attempt('km_per_day_snapshot', () => steps.loadKmPerDaySnapshot(admin, ctx))
  if (snapshot.error) {
    skipVehicleIds = 'all'
  } else {
    const written = await attempt('error_pct', () => steps.writeEstimateErrors(admin, snapshot.value, ctx)) // step 2
    if (written.error) skipVehicleIds = written.error.pendingVehicleIds ?? 'all'
  }
  await attempt('km_per_day', () => steps.recomputeKmPerDay(admin, { ...ctx, skipVehicleIds })) // step 3
  await attempt('reminders', () => steps.createReminders(admin, ctx)) // step 4

  if (failures.length > 0) {
    const detail = failures.map((f) => `${f.name}: ${f.error.message}`).join('; ')
    throw new Error(`Nightly job finished with failed step(s): ${detail}`)
  }
}

export const handler = async () => {
  const admin = createClient(process.env.AMPLIFY_BACKEND_URL, { awsCredentialsProvider: fromNodeProviderChain() })
  await runNightlyJob(admin, process.env.RESET_TARGET_ENV) // 'preview' | 'production', set per deployed stack
}

// Spec 4a task 12 (Checkpoint F): the Demo Workshop end to end on the local stack.
// reset_demo_workshop(), then the nightly job scoped to the Demo Workshop only, then the Pit Wall's
// own load and build: every status is present, the Return rate reads exactly as designed, and the
// withdrawn-consent customer has no row. Requirements 16.1–16.4, 18.4.
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { runNightlyJob } from '../functions/daily-reminder-job/index.mjs'
import { buildPitWall, cycleOutcomes, type QueueRow } from '../src/lib/pitWall.ts'
import { returnRate, returnRateText } from '../src/lib/workshopHealth.ts'
import { loadPitWall, type PitWallClient } from '../src/pitWall.ts'
import { serviceClient, TEST_ENV } from './helpers.ts'

const DEMO_WORKSHOP = 'd0000000-0000-4000-9000-000000000001'
const opts = { skip: TEST_ENV !== 'local' ? 'runs against the local stack only' : false }
const svc = serviceClient()

const quiet = async <T>(fn: () => Promise<T>) => {
  const log = console.log, err = console.error, warn = console.warn
  console.log = () => {}; console.error = () => {}; console.warn = () => {}
  try { return await fn() } finally { console.log = log; console.error = err; console.warn = warn }
}

describe('Demo Workshop queue after a reset and a scoped nightly run', opts, () => {
  it('shows every status, the 82% Return rate, and no row for the withdrawn-consent customer', async () => {
    const reset = await svc.rpc('reset_demo_workshop')
    assert.equal(reset.error, null, reset.error?.message)
    // Scoped to the Demo Workshop only (never allWorkshops). Step 1 resets again, as it does nightly.
    await quiet(() => runNightlyJob(svc, 'preview', { workshopIds: [DEMO_WORKSHOP] }))

    const now = new Date()
    const loaded = await loadPitWall(svc as unknown as PitWallClient, DEMO_WORKSHOP, 'owner')
    assert.equal(loaded.kind, 'ok')
    if (loaded.kind !== 'ok') return
    const rows = buildPitWall(loaded.input, now)
    const has = (pred: (r: QueueRow) => boolean, what: string) =>
      assert.ok(rows.some(pred), `expected at least one ${what} row; got ${JSON.stringify(rows.map((r) => [r.plate, r.status, r.lostKind]))}`)
    has((r) => r.status === 'overdue', 'Overdue')
    has((r) => r.status === 'due_soon', 'Due soon')
    has((r) => r.status === 'contacted', 'Contacted')
    has((r) => r.status === 'booked', 'Booked')
    has((r) => r.status === 'lost' && r.lostKind === 'marked', 'Lost (marked)')
    has((r) => r.status === 'lost' && r.lostKind === 'no_response', 'Lost ("No response")')

    assert.equal(returnRateText(returnRate(cycleOutcomes(loaded.input, now))), '82% \u2014 9 of 11 came back for a service')

    const { data, error } = await svc.from('current_consents')
      .select('customer_id, status')
      .eq('workshop_id', DEMO_WORKSHOP)
      .eq('channel', 'whatsapp')
      .eq('purpose', 'service_reminders')
    assert.equal(error, null, error?.message)
    const withdrawn = ((data ?? []) as { customer_id: string; status: string }[])
      .filter((c) => c.status === 'withdrawn').map((c) => c.customer_id)
    assert.ok(withdrawn.length >= 1, 'the demo should hold a withdrawn-consent customer')
    for (const id of withdrawn) assert.ok(!rows.some((r) => r.customerId === id), `no row expected for withdrawn customer ${id}`)
  })
})

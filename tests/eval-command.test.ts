// Task 19.1: the accuracy command is opt-in and refuses unsafe model ids. No network, no Bedrock.
// Requirements: 13.21, 5.2, 5.3
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { CALL_PAUSE_MS, DEFAULT_MODEL_ID, buildReport, formatPlan, formatReport, main, parseArgs, runReplies } from '../scripts/eval-replies.ts'
import { createFakeModel } from '../server/fakeModel.ts'
import { REPLY_TEST_SET } from './fixtures/reply-test-set.ts'
import { PROMPT_VERSION } from '../src/lib/replyGuard.ts'

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { scripts: Record<string, string> }

describe('default test run excludes the eval command', () => {
  it('the test script glob matches only *.test.ts files under tests', () => {
    const m = /"(tests\/[^"]+)"/.exec(pkg.scripts.test)
    assert.ok(m, 'test script has a quoted glob')
    assert.equal(m[1], 'tests/**/*.test.ts')
    assert.ok(!m[1].startsWith('scripts'))
    assert.ok(!'scripts/eval-replies.ts'.endsWith('.test.ts'))
  })
  it('eval:replies is its own script and the test script does not run it', () => {
    assert.match(pkg.scripts['eval:replies'], /scripts\/eval-replies\.ts/)
    assert.ok(!pkg.scripts.test.includes('eval'))
  })
})

describe('model id check', () => {
  it('defaults to Nova Lite and accepts Nova Micro', () => {
    const d = parseArgs([])
    assert.ok(d.ok && d.args.modelId === DEFAULT_MODEL_ID && DEFAULT_MODEL_ID === 'eu.amazon.nova-lite-v1:0')
    const m = parseArgs(['--model', 'eu.amazon.nova-micro-v1:0'])
    assert.ok(m.ok && m.args.modelId === 'eu.amazon.nova-micro-v1:0')
  })
  for (const bad of ['global.amazon.nova-lite-v1:0', 'us.amazon.nova-lite-v1:0', 'amazon.nova-lite-v1:0', 'eu.other.model-v1:0', '', 'eu.amazon.nova-lite-v1:0 ']) {
    it(`refuses "${bad}" before any call`, async () => {
      assert.equal(parseArgs(['--model', bad]).ok, false)
      const lines: string[] = []
      assert.equal(await main(['--model', bad], (s) => lines.push(s)), 1)
      assert.match(lines.join('\n'), /Refused/)
    })
  }
  it('refuses a missing model value and unknown options', () => {
    assert.equal(parseArgs(['--model']).ok, false)
    assert.equal(parseArgs(['--bogus']).ok, false)
  })
})

describe('dry run and report', () => {
  it('--dry-run prints the plan and makes no call', async () => {
    const lines: string[] = []
    assert.equal(await main(['--dry-run'], (s) => lines.push(s)), 0)
    const text = lines.join('\n')
    assert.match(text, new RegExp(`Replies to send: ${REPLY_TEST_SET.length}`))
    assert.match(text, /eu\.amazon\.nova-lite-v1:0/)
    assert.equal(formatPlan({ modelId: DEFAULT_MODEL_ID, dryRun: true }).includes('Dry run'), true)
  })
  it('scores an injected fake model per Category and per language', async () => {
    const seen: string[] = []
    const fake = createFakeModel()
    const outcomes = await runReplies(async (input, signal) => {
      seen.push(input.messages[0].content[0].text)
      return fake(input, signal)
    }, DEFAULT_MODEL_ID)
    assert.equal(outcomes.length, REPLY_TEST_SET.length)
    assert.equal(seen.length, REPLY_TEST_SET.length)
    const report = buildReport(outcomes, DEFAULT_MODEL_ID, new Date('2030-01-02T00:00:00Z'))
    assert.equal(report.date, '2030-01-02')
    assert.equal(Object.values(report.byCategory).reduce((n, t) => n + t.total, 0), report.total)
    assert.equal(Object.values(report.byLanguage).reduce((n, t) => n + t.total, 0), report.total)
    const text = formatReport(report)
    for (const k of ['book', 'reschedule', 'unhappy', 'stop', 'other', 'english', 'pidgin', 'mixed']) assert.match(text, new RegExp(k))
    assert.match(text, new RegExp(`Prompt_Version: ${PROMPT_VERSION}`))
    assert.match(text, /Model: eu\.amazon\.nova-lite-v1:0/)
    assert.match(text, /Date: 2030-01-02/)
  })
  it('counts failed or unusable answers as wrong and unreadable', async () => {
    const outcomes = await runReplies(async () => { throw new Error('boom') }, DEFAULT_MODEL_ID, REPLY_TEST_SET.slice(0, 3))
    const report = buildReport(outcomes, DEFAULT_MODEL_ID)
    assert.equal(report.correct, 0)
    assert.equal(report.unreadable, 3)
  })
})

describe('unreadable reasons and pacing', () => {
  const ONE = REPLY_TEST_SET.slice(0, 1)
  const SECRET_ANSWER = 'ZZ-secret-answer-text-ZZ'
  const SECRET_MESSAGE = 'ZZ-secret-error-message-ZZ'
  const run = (model: Parameters<typeof runReplies>[0], replies = ONE) => runReplies(model, DEFAULT_MODEL_ID, replies)

  it('records the parse reason code for an answer that is not JSON', async () => {
    const [o] = await run(async () => SECRET_ANSWER)
    assert.equal(o.category, null)
    assert.equal(o.reason, 'not_json')
  })
  it('records bad_category for an unknown category', async () => {
    const [o] = await run(async () => JSON.stringify({ category: 'banana', confidence: 0.9, key_words: [], mileage_km: null }))
    assert.equal(o.category, null)
    assert.equal(o.reason, 'bad_category')
  })
  it('records call_failed:<name> for a thrown error with a plain name', async () => {
    const [o] = await run(async () => { throw new TypeError(SECRET_MESSAGE) })
    assert.equal(o.reason, 'call_failed:TypeError')
  })
  it('falls back to call_failed:Error for odd names and thrown strings', async () => {
    const spaced = Object.assign(new Error(SECRET_MESSAGE), { name: 'has spaces' })
    const long = Object.assign(new Error(SECRET_MESSAGE), { name: 'A'.repeat(65) })
    for (const model of [
      async () => { throw spaced },
      async () => { throw long },
      async () => { throw SECRET_MESSAGE },
    ]) {
      const [o] = await run(model as Parameters<typeof runReplies>[0])
      assert.equal(o.reason, 'call_failed:Error')
    }
  })
  it('never puts the error message or answer text in the report or output', async () => {
    const outcomes = [
      ...(await run(async () => { throw new Error(SECRET_MESSAGE) })),
      ...(await run(async () => SECRET_ANSWER)),
    ]
    const report = buildReport(outcomes, DEFAULT_MODEL_ID)
    const all = JSON.stringify(outcomes) + JSON.stringify(report) + formatReport(report)
    assert.ok(!all.includes(SECRET_MESSAGE))
    assert.ok(!all.includes(SECRET_ANSWER))
  })
  it('buildReport counts unreadable by reason, with unknown for a missing reason', () => {
    const base = { id: 'x', language: 'english' as const, expectedCategory: 'book' as const, category: null, mileage: null }
    const report = buildReport([
      { ...base, reason: 'not_json' }, { ...base, reason: 'not_json' }, { ...base, reason: 'bad_category' }, { ...base },
      { ...base, category: 'book' },
    ], DEFAULT_MODEL_ID)
    assert.equal(report.unreadable, 4)
    assert.deepEqual(report.unreadableByReason, { not_json: 2, bad_category: 1, unknown: 1 })
  })
  it('formatReport sorts reasons by count then name, and prints none when empty', () => {
    const empty = buildReport([], DEFAULT_MODEL_ID)
    assert.match(formatReport(empty), /Unreadable by reason:\n {2}none\n/)
    const report = { ...empty, unreadable: 6, unreadableByReason: { b_code: 1, z_code: 3, a_code: 1, m_code: 1 } }
    const text = formatReport(report)
    const order = ['z_code', 'a_code', 'b_code', 'm_code'].map((k) => text.indexOf(k))
    assert.ok(order.every((i) => i > text.indexOf('Unreadable by reason')))
    assert.deepEqual([...order].sort((a, b) => a - b), order)
  })
  it('sleeps n-1 times with the pause, never before the first or after the last', async () => {
    const calls: string[] = []
    const sleeps: number[] = []
    const replies = REPLY_TEST_SET.slice(0, 4)
    await runReplies(async () => { calls.push('call'); return '{}' }, DEFAULT_MODEL_ID, replies, 1000, {
      pauseMs: 500,
      sleep: async (ms) => { sleeps.push(ms); calls.push('sleep') },
    })
    assert.deepEqual(sleeps, [500, 500, 500])
    assert.deepEqual(calls, ['call', 'sleep', 'call', 'sleep', 'call', 'sleep', 'call'])
  })
  it('the real-run pause is 3000 ms and main passes it to runReplies', () => {
    assert.equal(CALL_PAUSE_MS, 3000)
    const src = readFileSync(new URL('../scripts/eval-replies.ts', import.meta.url), 'utf8')
    assert.match(src, /\{ pauseMs: CALL_PAUSE_MS \}/)
  })
  it('never sleeps when pauseMs is 0 or omitted', async () => {
    let n = 0
    const sleep = async () => { n++ }
    const replies = REPLY_TEST_SET.slice(0, 3)
    await runReplies(async () => '{}', DEFAULT_MODEL_ID, replies, 1000, { pauseMs: 0, sleep })
    await runReplies(async () => '{}', DEFAULT_MODEL_ID, replies, 1000, { sleep })
    assert.equal(n, 0)
  })
})

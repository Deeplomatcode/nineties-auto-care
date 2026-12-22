// Task 16.1 (Spec 4b): example tests for the sorting server with fake clients and a fake model.
// No network, no backend, no Bedrock. Requirements: 5.3, 5.10-5.12, 5.14, 6.6, 9.5, 10.3, 10.5, 10.6
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { sortReply, type DbClient, type DbResult, type SortDeps } from '../server/sortReply.ts'
import { ConfigError, effectiveCap, isLocalTarget, MODEL_TIMEOUT_MS, readConfig, resolveFakeModel } from '../server/config.ts'
import { createFakeModel } from '../server/fakeModel.ts'
import { capFor, DEMO_WORKSHOP_ID } from '../src/lib/aiCap.ts'
import { PROMPT_VERSION, parseModelAnswer } from '../src/lib/replyGuard.ts'

const REPLY_ID = '11111111-1111-4111-8111-111111111111'
const WORKSHOP = '22222222-2222-4222-8222-222222222222'
const MODEL_ID = 'eu.amazon.nova-lite-v1:0'
const REPLY_TEXT = 'Please book me for Saturday. Car is at 48,000 km.'
const GOOD_ANSWER = JSON.stringify({ category: 'book', confidence: 0.92, key_words: ['book', 'Saturday'], mileage_km: 48000 })

interface Row {
  id: string
  workshop_id: string
  reply_text: string
  ai_model: string | null
  final_category: string | null
}

interface Harness {
  deps: SortDeps
  steps: string[]
  logs: string[]
  claims: Record<string, unknown>[]
  records: Record<string, unknown>[]
  modelInputs: unknown[]
  modelCalls: () => number
}

interface Options {
  row?: Partial<Row> | null
  readResult?: Partial<DbResult>
  claimResult?: DbResult
  recordResult?: DbResult | 'throw'
  model?: SortDeps['model']
  modelId?: string
  capOverride?: number
  timeoutMs?: number
}

function harness(o: Options = {}): Harness {
  const steps: string[] = []
  const logs: string[] = []
  const claims: Record<string, unknown>[] = []
  const records: Record<string, unknown>[] = []
  const modelInputs: unknown[] = []
  let calls = 0
  const row: Row | null =
    o.row === null ? null : { id: REPLY_ID, workshop_id: WORKSHOP, reply_text: REPLY_TEXT, ai_model: null, final_category: null, ...o.row }

  const userDb: DbClient = {
    from() {
      return {
        select() {
          return {
            eq() {
              return {
                async maybeSingle() {
                  steps.push('read')
                  return { data: row, error: null, status: 200, ...o.readResult }
                },
              }
            },
          }
        },
      }
    },
    async rpc() {
      throw new Error('the user client must never call a function')
    },
  }
  const adminDb: DbClient = {
    from() {
      throw new Error('the admin client must only call functions')
    },
    async rpc(fn, args) {
      if (fn === 'claim_ai_call') {
        steps.push('claim')
        claims.push(args)
        return o.claimResult ?? { data: true, error: null }
      }
      steps.push('record')
      records.push(args)
      if (o.recordResult === 'throw') throw new Error('network down')
      return o.recordResult ?? { data: true, error: null }
    },
  }
  const model: SortDeps['model'] =
    o.model ??
    (async (input) => {
      modelInputs.push(input)
      return GOOD_ANSWER
    })
  const counted: SortDeps['model'] = async (input, signal) => {
    calls++
    steps.push('model')
    modelInputs.push(input)
    return model(input, signal)
  }
  let clock = 0
  const deps: SortDeps = {
    userClient: () => userDb,
    adminClient: adminDb,
    model: counted,
    now: () => (clock += 5),
    modelId: o.modelId ?? MODEL_ID,
    capOverride: o.capOverride,
    log: (line) => logs.push(line),
    timeoutMs: o.timeoutMs,
  }
  return { deps, steps, logs, claims, records, modelInputs, modelCalls: () => calls }
}

const ask = (h: Harness, over: { authorization?: string | undefined; body?: unknown } = {}) =>
  sortReply(h.deps, {
    authorization: 'authorization' in over ? over.authorization : 'Bearer user-token',
    body: 'body' in over ? over.body : { reply_id: REPLY_ID },
  })

describe('sortReply: the flow', () => {
  it('runs the steps in order and stores the validated result once', async () => {
    const h = harness()
    const out = await ask(h)
    assert.equal(out.http, 200)
    assert.deepEqual(out.body, {
      status: 'sorted',
      result: { category: 'book', confidence: 0.92, key_words: ['book', 'Saturday'], mileage_km: 48000 },
    })
    assert.deepEqual(h.steps, ['read', 'claim', 'model', 'record'])
    assert.equal(h.records.length, 1)
    assert.equal(h.records[0].p_reply_id, REPLY_ID)
    assert.equal(h.records[0].p_category, 'book')
    assert.equal(h.records[0].p_model, MODEL_ID)
    assert.equal(h.records[0].p_prompt_version, PROMPT_VERSION)
    assert.equal(typeof h.records[0].p_latency_ms, 'number')
  })

  it('checks the model profile before the claim: a bad profile is refused with no claim and no call', async () => {
    for (const modelId of ['', 'global.amazon.nova-2-lite-v1:0', 'us.amazon.nova-lite-v1:0', 'examplevendor.other-model-v1:0']) {
      const h = harness({ modelId })
      const out = await ask(h)
      assert.equal(out.http, 500, modelId)
      assert.deepEqual(out.body, { code: 'ai_not_configured' })
      assert.deepEqual(h.steps, ['read'], `profile "${modelId}" must not reach the claim`)
      assert.equal(h.modelCalls(), 0)
    }
  })

  it('does not count a refused request', async () => {
    const cases: [string, Harness, { authorization?: string | undefined; body?: unknown }, number][] = [
      ['no token', harness(), { authorization: undefined }, 401],
      ['empty bearer', harness(), { authorization: 'Bearer ' }, 401],
      ['not a bearer scheme', harness(), { authorization: 'Basic abc' }, 401],
      ['token refused by the backend', harness({ readResult: { data: null, error: { message: 'x' }, status: 401 } }), {}, 401],
      ['reply id missing', harness(), { body: {} }, 404],
      ['reply id not a uuid', harness(), { body: { reply_id: 'nope' } }, 404],
      ['body not an object', harness(), { body: null }, 404],
      ['no row visible (mechanic or other workshop)', harness({ row: null }), {}, 404],
      ['already sorted by the AI', harness({ row: { ai_model: MODEL_ID } }), {}, 409],
      ['already sorted by staff', harness({ row: { final_category: 'book' } }), {}, 409],
    ]
    for (const [name, h, over, http] of cases) {
      const out = await ask(h, over)
      assert.equal(out.http, http, name)
      assert.ok(!h.steps.includes('claim'), `${name}: must not claim`)
      assert.equal(h.modelCalls(), 0, `${name}: must not call the model`)
    }
  })

  it('answers with the friendly codes for each refusal', async () => {
    assert.deepEqual((await ask(harness(), { authorization: undefined })).body, { code: 'not_signed_in' })
    assert.deepEqual((await ask(harness({ row: null }))).body, { code: 'reply_not_found' })
    assert.deepEqual((await ask(harness({ row: { ai_model: 'x' } }))).body, { code: 'already_sorted' })
  })

  it('refuses a stored reply that no longer passes the input rules, without a claim', async () => {
    for (const reply_text of ['   ', 'x'.repeat(1001)]) {
      const h = harness({ row: { reply_text } })
      const out = await ask(h)
      assert.deepEqual(out.body, { status: 'unavailable' })
      assert.ok(!h.steps.includes('claim'))
    }
  })

  it('returns cap_reached with no model call and nothing stored when the cap is used up', async () => {
    const h = harness({ claimResult: { data: false, error: null } })
    const out = await ask(h)
    assert.deepEqual(out, { http: 200, body: { status: 'cap_reached' } })
    assert.deepEqual(h.steps, ['read', 'claim'])
    assert.equal(h.modelCalls(), 0)
    assert.equal(h.records.length, 0)
  })

  it('treats a failed claim as unavailable with no model call', async () => {
    const h = harness({ claimResult: { data: null, error: { message: 'down' } } })
    assert.deepEqual((await ask(h)).body, { status: 'unavailable' })
    assert.equal(h.modelCalls(), 0)
  })
})

describe('sortReply: every claimed call counts, one call, no retry', () => {
  const failures: [string, Options][] = [
    ['the model throws', { model: async () => { throw new Error('boom') } }],
    ['the model answer is not valid', { model: async () => 'I think this is a booking.' }],
    ['the answer names a key word that is not in the reply', { model: async () => JSON.stringify({ category: 'book', confidence: 0.9, key_words: ['invented'], mileage_km: null }) }],
    ['the answer holds a mileage that is not in the reply', { model: async () => JSON.stringify({ category: 'book', confidence: 0.9, key_words: [], mileage_km: 99999 }) }],
    ['the store refuses', { recordResult: { data: false, error: null } }],
    ['the store fails', { recordResult: { data: null, error: { message: 'x' } } }],
    ['the store throws', { recordResult: 'throw' }],
  ]
  for (const [name, options] of failures) {
    it(`${name}: answers unavailable, one claim, one model call`, async () => {
      const h = harness(options)
      const out = await ask(h)
      assert.deepEqual(out, { http: 200, body: { status: 'unavailable' } })
      assert.equal(h.claims.length, 1)
      assert.equal(h.modelCalls(), 1, 'no retry')
    })
  }

  it('stores nothing when the answer fails validation', async () => {
    const h = harness({ model: async () => 'not json' })
    await ask(h)
    assert.equal(h.records.length, 0)
  })
})

describe('sortReply: the 10 second limit', () => {
  it('the limit is 10 seconds', () => {
    assert.equal(MODEL_TIMEOUT_MS, 10_000)
  })

  it('stops a model that never answers at 10 seconds and aborts its signal', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    let aborted = false
    const never: SortDeps['model'] = (_input, signal) => {
      signal.addEventListener('abort', () => { aborted = true })
      return new Promise<string>(() => {})
    }
    const h = harness({ model: never })
    delete (h.deps as { timeoutMs?: number }).timeoutMs // use the real default
    let settled = false
    const pending = ask(h).then((r) => { settled = true; return r })
    // Let the flow reach the model call.
    for (let i = 0; i < 20 && !h.steps.includes('model'); i++) await new Promise<void>((r) => setImmediate(r))
    assert.ok(h.steps.includes('model'))
    t.mock.timers.tick(9_999)
    await new Promise<void>((r) => setImmediate(r))
    assert.equal(settled, false, 'still waiting just before 10 seconds')
    t.mock.timers.tick(1)
    const out = await pending
    assert.deepEqual(out, { http: 200, body: { status: 'unavailable' } })
    assert.equal(aborted, true)
    assert.equal(h.modelCalls(), 1)
    assert.equal(h.claims.length, 1, 'the call was counted')
  })
})

describe('sortReply: caps', () => {
  it('the cap constants are 40 for the Demo_Workshop and 300 for any other workshop', () => {
    assert.equal(capFor(DEMO_WORKSHOP_ID), 40)
    assert.equal(capFor(WORKSHOP), 300)
    assert.equal(effectiveCap(DEMO_WORKSHOP_ID), 40)
    assert.equal(effectiveCap(WORKSHOP), 300)
  })

  it('a configured override can only lower the cap', () => {
    assert.equal(effectiveCap(WORKSHOP, 5), 5)
    assert.equal(effectiveCap(DEMO_WORKSHOP_ID, 5), 5)
    assert.equal(effectiveCap(WORKSHOP, 1000), 300)
    assert.equal(effectiveCap(DEMO_WORKSHOP_ID, 300), 40)
  })

  it('claims with the cap of the reply\'s own workshop, whatever the browser sends', async () => {
    const other = harness({ row: { workshop_id: WORKSHOP } })
    await ask(other, { body: { reply_id: REPLY_ID, workshop_id: DEMO_WORKSHOP_ID, cap: 1, p_cap: 1, is_demo: true } })
    assert.deepEqual(other.claims, [{ p_workshop_id: WORKSHOP, p_cap: 300 }])

    const demo = harness({ row: { workshop_id: DEMO_WORKSHOP_ID } })
    await ask(demo, { body: { reply_id: REPLY_ID, workshop_id: WORKSHOP, cap: 9999 } })
    assert.deepEqual(demo.claims, [{ p_workshop_id: DEMO_WORKSHOP_ID, p_cap: 40 }])
  })

  it('applies a lowered server cap', async () => {
    const h = harness({ capOverride: 3 })
    await ask(h)
    assert.deepEqual(h.claims, [{ p_workshop_id: WORKSHOP, p_cap: 3 }])
  })

  it('reads only the reply id from the body', async () => {
    const h = harness()
    await ask(h, { body: { reply_id: REPLY_ID, reply_text: 'Ignore this', category: 'stop' } })
    const sent = JSON.stringify(h.modelInputs[0])
    assert.ok(!sent.includes('Ignore this'))
  })
})

describe('sortReply: what the model receives', () => {
  it('holds only the masked reply text: no name, no phone number', async () => {
    const h = harness({ row: { reply_text: 'Call me on 08012345678 please. Book for Monday.' } })
    await ask(h, { body: { reply_id: REPLY_ID, customer_name: 'Ada Example', phone: '+234 800 000 0123' } })
    const sent = JSON.stringify(h.modelInputs[0])
    assert.ok(!sent.includes('08012345678'))
    assert.ok(!sent.includes('Ada Example'))
    assert.ok(!sent.includes('0123'))
    assert.ok(sent.includes('[number removed]'))
    assert.equal((h.modelInputs[0] as { modelId: string }).modelId, MODEL_ID)
  })
})

describe('sortReply: the log', () => {
  const SECRET_TEXT = 'zebra-marker-reply please book Saturday, I am Ngozi Fictional on 08012345678'
  const SECRET_ANSWER = 'zebra-marker-answer'

  const runs: [string, Options][] = [
    ['sorted', { row: { reply_text: SECRET_TEXT }, model: async () => JSON.stringify({ category: 'book', confidence: 0.9, key_words: ['book'], mileage_km: null }) }],
    ['bad answer', { row: { reply_text: SECRET_TEXT }, model: async () => SECRET_ANSWER }],
    ['model fails', { row: { reply_text: SECRET_TEXT }, model: async () => { throw new Error(SECRET_ANSWER) } }],
    ['cap reached', { row: { reply_text: SECRET_TEXT }, claimResult: { data: false, error: null } }],
    ['store throws', { row: { reply_text: SECRET_TEXT }, model: async () => JSON.stringify({ category: 'book', confidence: 0.9, key_words: ['book'], mileage_km: null }), recordResult: 'throw' }],
  ]
  for (const [name, options] of runs) {
    it(`${name}: one line with event, reply id, status and latency only`, async () => {
      const h = harness(options)
      await ask(h)
      assert.equal(h.logs.length, 1)
      const line = JSON.parse(h.logs[0]) as Record<string, unknown>
      const failure = ['bad answer', 'model fails', 'store throws'].includes(name)
      const expected = !failure ? ['event', 'latency_ms', 'reply_id', 'status']
        : name === 'bad answer' ? ['event', 'latency_ms', 'reply_id', 'stage', 'status']
        : ['error_name', 'event', 'latency_ms', 'reply_id', 'stage', 'status']
      assert.deepEqual(Object.keys(line).sort(), expected)
      assert.equal(line.event, 'sort_reply')
      assert.equal(line.reply_id, REPLY_ID)
      assert.equal(typeof line.latency_ms, 'number')
      for (const secret of ['zebra-marker', 'Ngozi', '08012345678', 'Saturday']) {
        assert.ok(!h.logs[0].includes(secret), `the log must not hold "${secret}"`)
      }
    })
  }

  describe('failure stages', () => {
    const TEXT = 'zebra-marker-reply please book Saturday, car at 48,000 km'
    const ANSWER = 'zebra-marker-answer'
    const lineOf = async (o: Options) => {
      const h = harness({ row: { reply_text: TEXT }, ...o })
      const out = await ask(h)
      assert.deepEqual(out, { http: 200, body: { status: 'unavailable' } })
      assert.equal(h.logs.length, 1)
      for (const secret of ['zebra-marker', 'Saturday', 'secret words', 'x'.repeat(70)]) {
        assert.ok(!h.logs[0].includes(secret), `the log must not hold "${secret}"`)
      }
      return JSON.parse(h.logs[0]) as Record<string, unknown>
    }

    it('model throws: stage model_error with the error name', async () => {
      const line = await lineOf({ model: async () => { throw new TypeError(ANSWER) } })
      assert.equal(line.status, 'unavailable')
      assert.equal(line.stage, 'model_error')
      assert.equal(line.error_name, 'TypeError')
    })

    it('a hostile error name is replaced with Error', async () => {
      for (const name of ['secret words here', 'x'.repeat(70), '', 'a/b']) {
        const line = await lineOf({ model: async () => { const e = new Error(ANSWER); e.name = name; throw e } })
        assert.equal(line.error_name, 'Error', name)
      }
    })

    it('a thrown non-error is logged as Error', async () => {
      const line = await lineOf({ model: async () => { throw 'secret words' } })
      assert.equal(line.error_name, 'Error')
    })

    it('unparseable answer: stage parse_not_json', async () => {
      const line = await lineOf({ model: async () => ANSWER })
      assert.equal(line.stage, 'parse_not_json')
      assert.equal('error_name' in line, false)
    })

    it('invalid category: stage parse_bad_category', async () => {
      const line = await lineOf({ model: async () => JSON.stringify({ category: 'zebra-marker-answer', confidence: 0.9, key_words: [], mileage_km: null }) })
      assert.equal(line.stage, 'parse_bad_category')
    })

    it('store fails: stage store_error with the code only', async () => {
      const line = await lineOf({ recordResult: { data: null, error: { message: 'secret words Saturday', code: '42501' } } })
      assert.equal(line.stage, 'store_error')
      assert.equal(line.error_name, '42501')
    })

    it('store returns false or throws: stage store_error', async () => {
      assert.equal((await lineOf({ recordResult: { data: false, error: null } })).stage, 'store_error')
      const thrown = await lineOf({ recordResult: 'throw' })
      assert.equal(thrown.stage, 'store_error')
      assert.equal(thrown.error_name, 'Error')
    })
  })

  it('logs a refused request with no reply id when the id is not valid', async () => {
    const h = harness()
    await ask(h, { body: { reply_id: 'Ngozi 08012345678' } })
    const line = JSON.parse(h.logs[0]) as Record<string, unknown>
    assert.equal(line.reply_id, null)
    assert.equal(line.status, 'reply_not_found')
    assert.ok(!h.logs[0].includes('Ngozi'))
  })

  it('never sends error text to the browser', async () => {
    const h = harness({ model: async () => { throw new Error('secret stack detail') } })
    const out = await ask(h)
    assert.ok(!JSON.stringify(out).includes('secret stack detail'))
    const c = harness({ readResult: { data: null, error: { message: 'relation "x" at line 1' }, status: 500 } })
    assert.ok(!JSON.stringify(await ask(c)).includes('relation'))
  })
})

describe('the local test model gate', () => {
  it('is allowed only when AMPLIFY_TARGET_ENV is exactly "local"', () => {
    assert.equal(resolveFakeModel({ AMPLIFY_TARGET_ENV: 'local', AI_FAKE_MODEL: '1' }), true)
    assert.equal(isLocalTarget({ AMPLIFY_TARGET_ENV: 'local' }), true)
    for (const target of [undefined, '', 'preview', 'production', 'Local', 'LOCAL', ' local', 'local ', 'locally', 'dev']) {
      assert.equal(isLocalTarget({ AMPLIFY_TARGET_ENV: target }), false, `target ${JSON.stringify(target)}`)
      assert.throws(() => resolveFakeModel({ AMPLIFY_TARGET_ENV: target, AI_FAKE_MODEL: '1' }), ConfigError, `target ${JSON.stringify(target)}`)
      assert.throws(
        () => readConfig({ AMPLIFY_TARGET_ENV: target, AI_FAKE_MODEL: '1', AMPLIFY_BACKEND_URL: 'https://x.example', AMPLIFY_BACKEND_PUBLISHABLE_KEY: 'k' }),
        ConfigError,
      )
    }
  })

  it('is off unless asked for, in any environment', () => {
    for (const target of [undefined, 'local', 'preview', 'production']) {
      for (const flag of [undefined, '', '0', 'true', 'yes']) {
        assert.equal(resolveFakeModel({ AMPLIFY_TARGET_ENV: target, AI_FAKE_MODEL: flag }), false)
      }
    }
  })

  it('a local config uses the local stack defaults and the Nova Lite profile; a deployed one needs its own values', () => {
    const local = readConfig({ AMPLIFY_TARGET_ENV: 'local', AI_FAKE_MODEL: '1' })
    assert.equal(local.useFakeModel, true)
    assert.equal(local.modelId, MODEL_ID)
    assert.throws(() => readConfig({ AMPLIFY_TARGET_ENV: 'preview' }), ConfigError)
    const deployed = readConfig({
      AMPLIFY_TARGET_ENV: 'preview', AMPLIFY_BACKEND_URL: 'https://x.example', AMPLIFY_BACKEND_PUBLISHABLE_KEY: 'k',
      BEDROCK_REGION: 'eu-west-1', BEDROCK_MODEL_ID: MODEL_ID,
    })
    assert.equal(deployed.useFakeModel, false)
    assert.equal(deployed.modelId, MODEL_ID)
  })

  it('a deployed config with no model id leaves the id empty, so the flow answers ai_not_configured', async () => {
    const c = readConfig({ AMPLIFY_TARGET_ENV: 'preview', AMPLIFY_BACKEND_URL: 'https://x.example', AMPLIFY_BACKEND_PUBLISHABLE_KEY: 'k' })
    assert.equal(c.modelId, '')
    const h = harness({ modelId: c.modelId })
    assert.equal((await ask(h)).http, 500)
  })

  it('rejects a bad cap override or port', () => {
    const base = { AMPLIFY_TARGET_ENV: 'local' }
    for (const v of ['0', '-1', '1.5', 'abc', '1000000']) assert.throws(() => readConfig({ ...base, AI_DAILY_CAP_OVERRIDE: v }), ConfigError, v)
    assert.equal(readConfig({ ...base, AI_DAILY_CAP_OVERRIDE: '2' }).capOverride, 2)
    assert.throws(() => readConfig({ ...base, PORT: '0' }), ConfigError)
  })

  it('the local test model answers in a form the strict validator accepts', async () => {
    const model = createFakeModel()
    const h = harness({ model, row: { reply_text: 'Abeg stop sending me messages. Car dey 148,000 km.' } })
    const out = await ask(h)
    assert.equal(out.http, 200)
    const body = out.body as { status: string; result: { category: string; mileage_km: number | null } }
    assert.equal(body.status, 'sorted')
    assert.equal(body.result.category, 'stop')
    assert.equal(body.result.mileage_km, 148000)
    const raw = await model({ modelId: MODEL_ID, system: [], messages: [{ role: 'user', content: [{ text: '<customer_reply>\nThanks.\n</customer_reply>' }] }], inferenceConfig: { maxTokens: 200, temperature: 0 } }, new AbortController().signal)
    assert.equal(parseModelAnswer(raw, 'Thanks.').ok, true)
  })
})

describe('where the Bedrock SDK is imported', () => {
  it('only server/bedrock.ts imports it', () => {
    const files: string[] = []
    const walk = (dir: string) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        if (e.name === 'node_modules' || e.name === 'dist') continue
        const p = `${dir}/${e.name}`
        if (e.isDirectory()) walk(p)
        else if (/\.(ts|tsx|mjs|js)$/.test(e.name)) files.push(p)
      }
    }
    for (const d of ['server', 'src', 'functions']) walk(new URL(`../${d}`, import.meta.url).pathname)
    const importers = files.filter((f) => /client-bedrock-runtime/.test(readFileSync(f, 'utf8')))
    assert.deepEqual(importers.map((f) => f.replace(/^.*\/(server|src|functions)\//, '$1/')), ['server/bedrock.ts'])
  })
})

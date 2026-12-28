// Service passport task 8.1: routing and data access, no network and no local stack.
// Validates: Requirements 1.1, 1.4, 1.5, 1.6, 14.3
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import fc from 'fast-check'
import { isSignedInOnlyRoute, passportTokenFromHash, resolveRoute, roleRedirect, customerIdFromHash } from '../src/route'
import { DEMO_PASSPORT_TOKEN } from '../src/demo'
import { fetchPassport, type PassportClient } from '../src/passport'
import type { PassportRow } from '../src/lib/passportModel'

const TOKEN = 'a1b2c3d4e5f60718293a4b5c6d7e8f90'

test('passport routes resolve and are public for every role', () => {
  for (const hash of [`#/passport/${TOKEN}`, '#/passport-sample']) {
    const route = resolveRoute(hash)
    assert.equal(isSignedInOnlyRoute(route), false)
    for (const role of [null, 'owner', 'manager', 'service_adviser', 'mechanic']) assert.equal(roleRedirect(route, role), null)
  }
  assert.equal(resolveRoute(`#/passport/${TOKEN}`), 'passport')
  assert.equal(resolveRoute('#/passport-sample'), 'passport-sample')
})

test('trailing slash, query string, fragment and odd characters still give the exact token', () => {
  for (const [hash, token] of [
    [`#/passport/${TOKEN}/`, TOKEN],
    [`#/passport/${TOKEN}?utm=1&x=/y`, TOKEN],
    [`#/passport/${TOKEN}#top`, TOKEN],
    ['#/passport/ABCdef-_%20~', 'ABCdef-_%20~'],
  ] as const) {
    assert.equal(resolveRoute(hash), 'passport')
    assert.equal(passportTokenFromHash(hash), token)
  }
})

test('property: any letters/digits token is extracted unchanged', () => {
  fc.assert(
    fc.property(fc.stringMatching(/^[A-Za-z0-9]{1,64}$/), fc.constantFrom('', '/', '?a=b', '/?a=b'), (token, tail) => {
      const hash = `#/passport/${token}${tail}`
      assert.equal(resolveRoute(hash), 'passport')
      assert.equal(passportTokenFromHash(hash), token)
    }),
    { numRuns: 200 },
  )
})

test('decision: "#/passport/" with no token is not-found and has a null token', () => {
  assert.equal(resolveRoute('#/passport/'), 'not-found')
  assert.equal(resolveRoute('#/passport'), 'not-found')
  assert.equal(passportTokenFromHash('#/passport/'), null)
  assert.equal(passportTokenFromHash('#/customers/abc'), null)
  assert.equal(passportTokenFromHash('#/passport/a/b'), null)
})

test('existing routes resolve as before', () => {
  const expected: Array<[string, string]> = [
    ['#/customers', 'customers'], ['#/customers/abc-123', 'customer-detail'], ['#/app', 'app'],
    ['#/mechanic', 'mechanic'], ['#/import', 'import'], ['#/privacy', 'privacy'], ['#/sign-in', 'sign-in'],
    ['#/settings', 'settings'], ['', 'landing'], ['#/', 'landing'], ['#/nope', 'not-found'],
  ]
  for (const [hash, route] of expected) assert.equal(resolveRoute(hash), route, hash)
  assert.equal(customerIdFromHash('#/customers/abc-123'), 'abc-123')
  assert.equal(customerIdFromHash(`#/passport/${TOKEN}`), null)
  assert.equal(roleRedirect('app', 'mechanic'), '#/mechanic')
})

const row = (over: Partial<PassportRow> = {}): PassportRow => ({
  workshop_name: 'Demo Workshop', workshop_whatsapp: null, make: 'Demo Motors', model: 'Roadster', year: 2012,
  fuel_type: 'Petrol', body_type: 'Saloon', masked_plate: 'LND-***-AA', last_updated: '2026-12-01',
  record_reference: 'R1', service_date: '2026-12-01', service_type: 'Oil change', service_mileage: 90000,
  next_due_date: '2027-03-01', next_due_mileage: 93000, service_interval_days: 90, corrected_on: null, ...over,
})

function fakeClient(result: () => { data: unknown; error: unknown }) {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = []
  const client: PassportClient = {
    async rpc(name, args) {
      calls.push({ name, args })
      return result()
    },
  }
  return { client, calls }
}

test('fetchPassport maps rows, no rows and null to ok / invalid / invalid', async () => {
  const ok = fakeClient(() => ({ data: [row(), row({ record_reference: 'R2' })], error: null }))
  const res = await fetchPassport(TOKEN, ok.client)
  assert.equal(res.kind, 'ok')
  if (res.kind === 'ok') {
    assert.equal(res.data.make, 'Demo Motors')
    assert.equal(res.data.records.length, 2)
  }
  assert.deepEqual(await fetchPassport(TOKEN, fakeClient(() => ({ data: [], error: null })).client), { kind: 'invalid' })
  assert.deepEqual(await fetchPassport(TOKEN, fakeClient(() => ({ data: null, error: null })).client), { kind: 'invalid' })
})

test('fetchPassport makes exactly one get_vehicle_passport call with only p_token', async () => {
  const f = fakeClient(() => ({ data: [row()], error: null }))
  await fetchPassport(TOKEN, f.client)
  assert.deepEqual(f.calls, [{ name: 'get_vehicle_passport', args: { p_token: TOKEN } }])
})

test('thrown errors and error results give network, and the token never leaks', async () => {
  const logs: unknown[][] = []
  const originals = { log: console.log, error: console.error, warn: console.warn }
  console.log = console.error = console.warn = (...a: unknown[]) => { logs.push(a) }
  try {
    const thrown = await fetchPassport(TOKEN, fakeClient(() => { throw new Error(`boom ${TOKEN}`) }).client)
    const errored = await fetchPassport(TOKEN, fakeClient(() => ({ data: null, error: { message: `bad ${TOKEN}`, code: '22P02' } })).client)
    assert.deepEqual(thrown, { kind: 'network' })
    assert.deepEqual(errored, { kind: 'network' })
    assert.ok(!JSON.stringify([thrown, errored, logs]).includes(TOKEN))
  } finally {
    Object.assign(console, originals)
  }
})

test('src/passport.ts reads no table', () => {
  const src = readFileSync('src/passport.ts', 'utf8').split('\n').filter((l) => !l.trim().startsWith('//')).join('\n')
  assert.ok(!/\.from\(/.test(src))
  for (const name of ['service_records', 'customers', 'vehicles']) assert.ok(!src.includes(name), name)
  assert.equal((src.match(/\.rpc\(/g) ?? []).length, 1)
})

test('DEMO_PASSPORT_TOKEN is 32 lowercase hex and matches the migrations', () => {
  assert.match(DEMO_PASSPORT_TOKEN, /^[0-9a-f]{32}$/)
  for (const file of ['20261226212931_reissue_vehicle_passport.sql', '20261228001906_reset_demo_workshop_passport.sql']) {
    assert.ok(readFileSync(`migrations/${file}`, 'utf8').includes(`'${DEMO_PASSPORT_TOKEN}'`), file)
  }
})

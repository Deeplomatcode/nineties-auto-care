import { test } from 'node:test'
import assert from 'node:assert/strict'
import { BACKEND_URL, PUBLISHABLE_KEY } from './helpers.ts'

// A real browser sends the page's Origin on both the CORS preflight (OPTIONS) and the actual
// request, and the browser SDK client used elsewhere in these tests does not reproduce that: Node's
// fetch here is a stand-in for the browser, so this is the only test in the suite that would have
// caught the CORS failure (PreflightMissingAllowOriginHeader) a real browser hit against
// http://localhost:5173, which every other (SDK-based) test passed straight through.
//
// http://localhost:5173 must be listed in amplify.jsonc's backend.auth.trustedOrigins: a dev
// server started by hand (`npm run dev`), not by `aws amplifygen3 local run`, is not one of the
// dev servers `local run` trusts automatically (backend-auth-config.md, backend-local-run.md).
const DEV_ORIGIN = 'http://localhost:5173'

test('CORS preflight for the dev server origin returns Access-Control-Allow-Origin', async () => {
  const res = await fetch(`${BACKEND_URL}/auth/sign-in/email`, {
    method: 'OPTIONS',
    headers: {
      Origin: DEV_ORIGIN,
      'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'content-type,apikey',
    },
  })
  assert.ok(res.ok, `preflight failed with status ${res.status}`)
  assert.equal(res.headers.get('access-control-allow-origin'), DEV_ORIGIN)
  assert.match(res.headers.get('access-control-allow-methods') ?? '', /POST/)
})

test('a real sign-in request from the dev server origin gets Access-Control-Allow-Origin on the response', async () => {
  const res = await fetch(`${BACKEND_URL}/auth/sign-in/email`, {
    method: 'POST',
    headers: {
      Origin: DEV_ORIGIN,
      'Content-Type': 'application/json',
      apikey: PUBLISHABLE_KEY,
    },
    body: JSON.stringify({ email: 'nobody-cors-test@example.com', password: 'wrong-password-1' }),
  })
  // The credentials are deliberately wrong: this test only proves the browser-visible CORS header
  // is present on the response, not that sign-in succeeds. A missing allow-origin header here is
  // exactly what a browser reports as "PreflightMissingAllowOriginHeader" / a failed fetch, even
  // though the HTTP call itself (status 401 below) completed normally.
  assert.equal(res.headers.get('access-control-allow-origin'), DEV_ORIGIN)
  assert.equal(res.status, 401)
  const body = (await res.json()) as { code?: string }
  assert.equal(body.code, 'INVALID_EMAIL_OR_PASSWORD')
})

test('an origin not in trustedOrigins gets no Access-Control-Allow-Origin header', async () => {
  const res = await fetch(`${BACKEND_URL}/auth/sign-in/email`, {
    method: 'OPTIONS',
    headers: {
      Origin: 'http://evil.example.com',
      'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'content-type,apikey',
    },
  })
  assert.equal(res.headers.get('access-control-allow-origin'), null)
})

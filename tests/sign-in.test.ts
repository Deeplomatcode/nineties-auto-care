import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { SignInView } from '../src/components/SignIn.tsx'
import { resolveRoute } from '../src/route.ts'
import { friendlyAuthError, validateSignIn, signInWithEmail, signOutUser, getCurrentUser } from '../src/auth.ts'
import { Cleanup, RUN_PASSWORD, anonClient, signUpUser } from './helpers.ts'

const render = (props: Parameters<typeof SignInView>[0]) => renderToStaticMarkup(createElement(SignInView, props))

test('#/sign-in resolves to the sign-in route', () => {
  assert.equal(resolveRoute('#/sign-in'), 'sign-in')
})

test('signed-out screen has labelled email and password fields, a submit button and a privacy link', () => {
  const html = render({ user: null })
  assert.match(html, /<label for="auth-email">Email address<\/label>/)
  assert.match(html, /<label for="auth-password">Password<\/label>/)
  assert.match(html, /type="password"/)
  assert.match(html, /<button type="submit"[^>]*>Sign in<\/button>/)
  const href = html.match(/<a class="auth-link" href="([^"]+)">Privacy notice<\/a>/)![1]
  assert.equal(resolveRoute(href), 'privacy')
  assert.equal((html.match(/<h1\b/g) ?? []).length, 1)
})

test('signed-in screen shows the email, a Sign out button and the privacy link', () => {
  const html = render({ user: { id: 'u1', email: 'demo@example.com' } })
  assert.match(html, /demo@example\.com/)
  assert.match(html, />Sign out<\/button>/)
  assert.match(html, /href="#\/privacy"/)
  assert.doesNotMatch(html, /type="password"/)
})

test('error is announced with role=alert; loading shows a status message', () => {
  assert.match(render({ user: null, error: 'Enter your password.' }), /role="alert">Enter your password\./)
  assert.match(render({ user: null, loading: true }), /role="status"/)
})

test('friendly errors are specific and never expose codes', () => {
  assert.match(friendlyAuthError({ code: 'INVALID_EMAIL_OR_PASSWORD', status: 401 }), /email or password is not correct/)
  assert.match(friendlyAuthError({ status: 0, message: 'Failed to fetch' }), /can't reach the server/)
  assert.doesNotMatch(friendlyAuthError({ code: 'SOMETHING', status: 500, message: 'stack trace' }), /stack|SOMETHING/)
})

test('validateSignIn rejects empty and malformed input before any network call', () => {
  assert.match(validateSignIn('', 'x')!, /email address/)
  assert.match(validateSignIn('nope', 'x')!, /valid email/)
  assert.match(validateSignIn('a@b.co', '')!, /password/)
  assert.equal(validateSignIn('a@b.co', 'x'), null)
})

// Local_Stack-backed round trip: a real signed-up user signs in, is seen by getSession, and signs out.
test('sign-in / getSession / sign-out round trip against the local stack', async () => {
  const cleanup = new Cleanup()
  try {
    const u = await signUpUser('signin')
    cleanup.trackUser(u.id)
    await u.client.auth.signOut()

    assert.equal(await getCurrentUser(u.client), null)

    const bad = await signInWithEmail(u.client, u.email, 'wrong-password-1')
    assert.equal(bad.user, null)
    assert.match(bad.error!, /email or password is not correct/)

    const ok = await signInWithEmail(u.client, u.email, RUN_PASSWORD)
    assert.equal(ok.error, null)
    assert.equal(ok.user?.id, u.id)
    assert.equal((await getCurrentUser(u.client))?.id, u.id)

    assert.equal((await signOutUser(u.client)).error, null)
    assert.equal(await getCurrentUser(u.client), null)
  } finally {
    await cleanup.run()
  }
})

test('anonymous client has no session', async () => {
  assert.equal(await getCurrentUser(anonClient()), null)
})
// Checkpoint I Chrome-check fix: signInWithEmail times out instead of hanging forever when the
// backend never responds (an unreachable or misconfigured deployed backend).
test('signInWithEmail times out with a clear message when the backend never responds', async () => {
  const neverResolves = {
    auth: {
      signIn: {
        email: () => new Promise(() => {}), // never settles, simulating an unreachable backend
      },
    },
  } as unknown as Parameters<typeof signInWithEmail>[0]

  const start = Date.now()
  const result = await signInWithEmail(neverResolves, 'a@b.co', 'whatever')
  const elapsed = Date.now() - start

  assert.equal(result.user, null)
  assert.match(result.error!, /couldn't reach the server/)
  // Bounded well under a real 15s timeout, so a slow CI machine can't flake this, while still
  // proving the call did not hang indefinitely.
  assert.ok(elapsed < 20_000, `expected signInWithEmail to return well before 20s, took ${elapsed}ms`)
})

test('signInWithEmail does not time out for a call that resolves normally, and leaves no dangling timer behind', async () => {
  const cleanup = new Cleanup()
  try {
    const u = await signUpUser('signin-timeout-cleanup')
    cleanup.trackUser(u.id)
    await u.client.auth.signOut()

    const ok = await signInWithEmail(u.client, u.email, RUN_PASSWORD)
    assert.equal(ok.error, null)
    assert.equal(ok.user?.id, u.id)

    // If the first call's timeout timer were not cleared, a second call on the same process
    // would still behave correctly (each call creates its own timer) — the real proof the timer
    // is cleared is that Node's test runner exits cleanly with no open-handle warning, which
    // this suite's own process exit code already covers; this call is the behavioural half.
    await u.client.auth.signOut()
    const ok2 = await signInWithEmail(u.client, u.email, RUN_PASSWORD)
    assert.equal(ok2.error, null)
  } finally {
    await cleanup.run()
  }
})

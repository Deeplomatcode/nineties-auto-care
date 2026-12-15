import { test } from 'node:test'
import assert from 'node:assert/strict'
import { getBackend } from '../src/backend.ts'
import { customerIdFromHash, isSignedInOnlyRoute, resolveRoute } from '../src/route.ts'
import {
  getSessionRole,
  getSessionUser,
  getSessionWorkshop,
  isSessionResolved,
  resolveSession,
  setReturnTo,
  setSessionUser,
  setSessionWorkshop,
  takeReturnTo,
} from '../src/session.ts'
import { Cleanup, RUN_PASSWORD, TEST_ENV, makeWorkshop, signUpUser } from './helpers.ts'

// These tests sign in through the app's own getBackend() client, which under tsx always targets the
// local stack (src/backend.ts): the deployed URL exists only in a Vite build. A user created on
// preview can never sign in there, so they run against the local stack only.
const LOCAL_ONLY = { skip: TEST_ENV !== 'local' ? 'getBackend() targets the local stack under tsx' : false }

// `resolveSession` reads through `getBackend()`'s own module-level client (the one the real app
// uses), since that is the one piece of app state a start-up resolution has to work with: there
// is no way to inject a different client into it. Each test below signs in/out through that same
// client to drive it, and always leaves it signed out afterward so later tests see a clean state.

// ---- Pure guard logic ----

test('isSignedInOnlyRoute: #/app, #/settings, #/customers, #/customers/:id and #/mechanic are guarded; every other route is public', () => {
  assert.equal(isSignedInOnlyRoute('app'), true)
  assert.equal(isSignedInOnlyRoute('settings'), true)
  assert.equal(isSignedInOnlyRoute('customers'), true)
  assert.equal(isSignedInOnlyRoute('customer-detail'), true)
  assert.equal(isSignedInOnlyRoute('mechanic'), true)
  assert.equal(isSignedInOnlyRoute('landing'), false)
  assert.equal(isSignedInOnlyRoute('privacy'), false)
  assert.equal(isSignedInOnlyRoute('passport-sample'), false)
  assert.equal(isSignedInOnlyRoute('sign-in'), false)
  assert.equal(isSignedInOnlyRoute('not-found'), false)
})

test('#/customers/:id resolves to customer-detail; customerIdFromHash reads the :id; both are guarded', () => {
  assert.equal(resolveRoute('#/customers/abc-123'), 'customer-detail')
  assert.equal(customerIdFromHash('#/customers/abc-123'), 'abc-123')
  assert.equal(customerIdFromHash('#/customers'), null)
  assert.equal(customerIdFromHash('#/app'), null)
  assert.equal(resolveRoute('#/customers'), 'customers')
  assert.equal(resolveRoute('#/mechanic'), 'mechanic')
})

test('setReturnTo / takeReturnTo: remembers one route, then clears it', () => {
  setReturnTo('#/settings')
  assert.equal(takeReturnTo(), '#/settings')
  // Consumed: a second read finds nothing.
  assert.equal(takeReturnTo(), null)
})

// ---- resolveSession against the local stack ----

test('resolveSession: signed out finds no user, no workshop, and still marks itself resolved', async () => {
  setSessionUser(null)
  setSessionWorkshop(null, null)
  await resolveSession()
  assert.equal(isSessionResolved(), true)
  assert.equal(getSessionUser(), null)
  assert.equal(getSessionWorkshop(), null)
  assert.equal(getSessionRole(), null)
})

test('resolveSession: a signed-in user with exactly one workshop is resolved with their role, in one call, with no interactive step', LOCAL_ONLY, async () => {
  const cleanup = new Cleanup()
  const client = getBackend()
  try {
    const u = await signUpUser('resolve-one')
    cleanup.trackUser(u.id)
    const workshopId = await makeWorkshop(u, cleanup, 'Resolve One Workshop')

    // Drive the real module-level client through this exact user's session (sign up created a
    // separate client; sign in again through getBackend() itself).
    const signIn = await client.auth.signIn.email({ email: u.email, password: RUN_PASSWORD })
    assert.equal(signIn.error, null)

    await resolveSession()
    assert.equal(getSessionUser()?.id, u.id)
    assert.equal(getSessionWorkshop()?.id, workshopId)
    assert.equal(getSessionRole(), 'owner')
  } finally {
    await client.auth.signOut()
    setSessionUser(null)
    setSessionWorkshop(null, null)
    await cleanup.run()
  }
})

test('resolveSession: a signed-in user with zero workshops is resolved with no workshop (Setup_Workshop_Flow decides the rest interactively)', LOCAL_ONLY, async () => {
  const cleanup = new Cleanup()
  const client = getBackend()
  try {
    const u = await signUpUser('resolve-zero')
    cleanup.trackUser(u.id)

    const signIn = await client.auth.signIn.email({ email: u.email, password: RUN_PASSWORD })
    assert.equal(signIn.error, null)

    await resolveSession()
    assert.equal(getSessionUser()?.id, u.id)
    assert.equal(getSessionWorkshop(), null)
    assert.equal(getSessionRole(), null)
  } finally {
    await client.auth.signOut()
    setSessionUser(null)
    setSessionWorkshop(null, null)
    await cleanup.run()
  }
})

test('resolveSession: a signed-in user with several workshops is resolved with no workshop (the picker decides interactively)', LOCAL_ONLY, async () => {
  const cleanup = new Cleanup()
  const client = getBackend()
  try {
    const u = await signUpUser('resolve-many')
    cleanup.trackUser(u.id)
    await makeWorkshop(u, cleanup, 'Resolve Many A')
    await makeWorkshop(u, cleanup, 'Resolve Many B')

    const signIn = await client.auth.signIn.email({ email: u.email, password: RUN_PASSWORD })
    assert.equal(signIn.error, null)

    await resolveSession()
    assert.equal(getSessionUser()?.id, u.id)
    assert.equal(getSessionWorkshop(), null)
  } finally {
    await client.auth.signOut()
    setSessionUser(null)
    setSessionWorkshop(null, null)
    await cleanup.run()
  }
})

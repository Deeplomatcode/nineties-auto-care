// Task 14.1: change-email and delete-account cannot complete for the Demo_User.
//
// What the real SDK actually does (discovered by direct inspection, not assumed from the design
// doc's original speculation): changeEmail is refused outright with CHANGE_EMAIL_DISABLED
// (change-email is disabled backend-wide in this project, not merely gated by a confirmation
// link to an unreachable @example.com address as design.md's "Open proposal 2" guessed before
// this was checked against the real backend). There is no delete-account method on the client
// SDK at all (`client.auth` has no deleteUser/removeUser/closeAccount method), so that path is
// not reachable from client code regardless of email verification. Both are still asserted here
// the way the task calls for: confirm the attempt either errors outright or leaves no change in
// effect, whichever applies.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createClient } from '@aws-amplifygen3/backend-client-js'
import { readFileSync } from 'node:fs'
import { BACKEND_URL, PUBLISHABLE_KEY } from './helpers.ts'

const DEMO_EMAIL = 'demo@example.com'
const DEMO_PASSWORD = readFileSync(new URL('../.secrets/demo-password', import.meta.url), 'utf8')

test('changeEmail is refused outright for the Demo_User, and the email on file is unchanged afterward', async () => {
  const client = createClient(BACKEND_URL, PUBLISHABLE_KEY)
  const signIn = await client.auth.signIn.email({ email: DEMO_EMAIL, password: DEMO_PASSWORD })
  assert.equal(signIn.error, null)

  const attempt = await client.auth.changeEmail({ newEmail: `demo-hijack-${Date.now()}@example.com` })
  assert.ok(attempt.error, 'expected changeEmail to be refused for the Demo_User')

  const session = await client.auth.getSession()
  assert.equal(session.data?.session?.user?.email, DEMO_EMAIL)

  await client.auth.signOut()
})

test('there is no delete-account method reachable from client code at all', async () => {
  const client = createClient(BACKEND_URL, PUBLISHABLE_KEY)
  const signIn = await client.auth.signIn.email({ email: DEMO_EMAIL, password: DEMO_PASSWORD })
  assert.equal(signIn.error, null)

  const authMethods = Object.keys(client.auth)
  const deletionLike = authMethods.filter((k) => /delete|remove|close/i.test(k))
  assert.deepEqual(deletionLike, [], 'no delete/remove/close-account method should exist on client.auth')

  // The Demo_User's account still exists and can still sign in, confirming nothing deleted it.
  await client.auth.signOut()
  const signInAgain = await client.auth.signIn.email({ email: DEMO_EMAIL, password: DEMO_PASSWORD })
  assert.equal(signInAgain.error, null)
  await client.auth.signOut()
})

test('EmailVerified is true for the Demo_User (set at creation with --email-verified)', async () => {
  const rows = (
    await import('./helpers.ts')
  ).alwaysLocalQuery<{ emailVerified: string }>(
    `select "emailVerified" from auth."user" where email = '${DEMO_EMAIL}'`,
  )
  assert.equal(rows[0]?.emailVerified, 't')
})

// Invite-only sign-up (14 Dec): self-sign-up is off on preview and production
// (amplify.jsonc env.<env>.backend.auth.disableSignUp) and stays on for the local stack, where the
// root auth block applies. On preview this makes one sign-up attempt that must be refused, so
// nothing is created; if it were ever accepted, the test deletes that user before failing.
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createClient } from '@aws-amplifygen3/backend-client-js'
import { adminAuth, BACKEND_URL, PUBLISHABLE_KEY, RUN_PASSWORD, TEST_ENV } from './helpers.ts'

async function deleteByEmail(email: string) {
  const admin = adminAuth()
  const found = await admin.listUsers({ search: { field: 'email', value: email } })
  for (const u of found.data?.users ?? []) {
    if (u.email === email) await admin.deleteUser({ userId: u.id })
  }
}

test('sign-up is refused on preview, and still works on the local stack', async () => {
  const email = `t-signup-policy-${randomUUID().slice(0, 8)}@example.com`
  const client = createClient(BACKEND_URL, PUBLISHABLE_KEY)
  const up = await client.auth.signUp.email({ email, password: RUN_PASSWORD, name: 'Test signup policy' })
  try {
    if (TEST_ENV === 'preview') {
      assert.ok(up.error, 'sign-up must be refused on preview')
      assert.equal(up.error.code, 'EMAIL_PASSWORD_SIGN_UP_DISABLED')
      assert.equal(up.error.status, 400)
    } else {
      assert.equal(up.error, null, `sign-up must still work locally: ${up.error?.message}`)
    }
  } finally {
    // Local: the expected test user. Preview: only if sign-up was wrongly accepted.
    if (!up.error) await deleteByEmail(email)
  }
})

// Task 16: "Try the live demo" wiring. Uses the real Demo_User created by Checkpoint F's seed
// (seed-demo-workshop.sql) and its real password file (.secrets/demo-password) — this test must
// run after that seed and user exist.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createClient } from '@aws-amplifygen3/backend-client-js'
import { DEMO_EMAIL, tryTheLiveDemo } from '../src/demo.ts'
import { getSessionRole, getSessionUser, getSessionWorkshop, setSessionUser, setSessionWorkshop } from '../src/session.ts'
import { getChosenWorkshopId, clearChosenWorkshopId } from '../src/workshops.ts'
import { BACKEND_URL, PUBLISHABLE_KEY } from './helpers.ts'

const DEMO_PASSWORD = readFileSync(new URL('../.secrets/demo-password', import.meta.url), 'utf8')

test('tryTheLiveDemo signs in as the Demo_User, resolves Demo Workshop, and sets the session store', async () => {
  const client = createClient(BACKEND_URL, PUBLISHABLE_KEY)
  try {
    const r = await tryTheLiveDemo(client, DEMO_PASSWORD)
    assert.equal(r.error, null)
    assert.equal(r.workshop?.name, 'Demo Workshop')
    assert.equal(r.role, 'service_adviser')

    assert.equal(getSessionUser()?.email, DEMO_EMAIL)
    assert.equal(getSessionWorkshop()?.name, 'Demo Workshop')
    assert.equal(getSessionRole(), 'service_adviser')
    assert.equal(getChosenWorkshopId(), r.workshop?.id)
  } finally {
    await client.auth.signOut()
    setSessionUser(null)
    setSessionWorkshop(null, null)
    clearChosenWorkshopId()
  }
})

test('tryTheLiveDemo with a wrong password fails with a friendly error and sets no session', async () => {
  const client = createClient(BACKEND_URL, PUBLISHABLE_KEY)
  try {
    const r = await tryTheLiveDemo(client, 'definitely-the-wrong-password-1')
    assert.ok(r.error)
    assert.equal(r.workshop, null)
  } finally {
    await client.auth.signOut()
    setSessionUser(null)
    setSessionWorkshop(null, null)
    clearChosenWorkshopId()
  }
})

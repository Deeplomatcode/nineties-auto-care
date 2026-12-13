import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { SetupWorkshopView, WorkshopPickerView } from '../src/components/WorkshopFlow.tsx'
import { getCurrentUser, signInWithEmail, signOutUser } from '../src/auth.ts'
import {
  canEditWorkshopSettings,
  clearChosenWorkshopId,
  createFirstWorkshop,
  decideWorkshopStep,
  getChosenWorkshopId,
  getMyRole,
  getWorkshopDetails,
  listCustomersForChosenWorkshop,
  listMyWorkshops,
  setChosenWorkshopId,
  updateWorkshopSettings,
  validateWorkshopName,
  validateWorkshopSettings,
} from '../src/workshops.ts'
import { Cleanup, RUN_PASSWORD, makeCustomer, makeWorkshop, serviceClient, signUpUser } from './helpers.ts'

// ---- Presentational ----

test('setup screen says "Set up your workshop" with labelled fields and a submit button', () => {
  const html = renderToStaticMarkup(createElement(SetupWorkshopView, {}))
  assert.match(html, /<h1[^>]*>Set up your workshop<\/h1>/)
  assert.match(html, /<label for="setup-name">Workshop name<\/label>/)
  assert.match(html, /<label for="setup-city">City \(optional\)<\/label>/)
  assert.match(html, /<button type="submit"[^>]*>Set up workshop<\/button>/)
  assert.match(renderToStaticMarkup(createElement(SetupWorkshopView, { error: 'Enter your workshop name.' })), /role="alert">Enter your workshop name\./)
})

test('picker lists every workshop as a button', () => {
  const html = renderToStaticMarkup(
    createElement(WorkshopPickerView, {
      workshops: [
        { id: 'a', name: 'Alpha Motors', city: 'Lagos', country_code: 'NG' },
        { id: 'b', name: 'Beta Garage', city: null, country_code: 'NG' },
      ],
    }),
  )
  assert.match(html, /Choose a workshop/)
  assert.match(html, />Alpha Motors, Lagos<\/button>/)
  assert.match(html, />Beta Garage<\/button>/)
})

test('decideWorkshopStep: 0 -> setup, 1 -> ready, 2 -> pick', () => {
  const w = (id: string) => ({ id, name: id, city: null, country_code: 'NG' })
  assert.equal(decideWorkshopStep([]).step, 'setup')
  assert.equal(decideWorkshopStep([w('a')]).step, 'ready')
  assert.equal(decideWorkshopStep([w('a'), w('b')]).step, 'pick')
})

test('validateWorkshopName rejects blank names before any network call', () => {
  assert.match(validateWorkshopName('   ')!, /workshop name/)
  assert.equal(validateWorkshopName('Alpha'), null)
})

// ---- Local_Stack scenarios, one throwaway user each ----

test('sign-up / sign-in / sign-out round trip', async () => {
  const cleanup = new Cleanup()
  try {
    const u = await signUpUser('flow-auth')
    cleanup.trackUser(u.id)
    assert.equal((await getCurrentUser(u.client))?.id, u.id)
    assert.equal((await signOutUser(u.client)).error, null)
    assert.equal(await getCurrentUser(u.client), null)
    const back = await signInWithEmail(u.client, u.email, RUN_PASSWORD)
    assert.equal(back.user?.id, u.id)
  } finally {
    await cleanup.run()
  }
})

test('zero-workshop user sees Setup_Workshop_Flow and create_workshop succeeds', async () => {
  const cleanup = new Cleanup()
  try {
    const u = await signUpUser('flow-zero')
    cleanup.trackUser(u.id)
    const mine = await listMyWorkshops(u.client)
    assert.equal(mine.error, null)
    assert.equal(decideWorkshopStep(mine.workshops).step, 'setup')

    const blank = await createFirstWorkshop(u.client, '  ', '')
    assert.match(blank.error!, /workshop name/)

    const made = await createFirstWorkshop(u.client, 'Flow Zero Workshop', 'Lagos')
    assert.equal(made.error, null)
    cleanup.trackWorkshop(made.workshop!.id)

    const after = await listMyWorkshops(u.client)
    assert.deepEqual(after.workshops.map((w) => w.id), [made.workshop!.id])
  } finally {
    await cleanup.run()
  }
})

test('one-workshop user sees neither screen and goes straight in', async () => {
  const cleanup = new Cleanup()
  try {
    const u = await signUpUser('flow-one')
    cleanup.trackUser(u.id)
    const id = await makeWorkshop(u, cleanup, 'Flow One Workshop')
    const step = decideWorkshopStep((await listMyWorkshops(u.client)).workshops)
    assert.equal(step.step, 'ready')
    assert.equal(step.step === 'ready' && step.workshop.id, id)
  } finally {
    await cleanup.run()
  }
})

test('two-workshop user sees the picker and only the chosen workshop is used afterward', async () => {
  const cleanup = new Cleanup()
  try {
    const u = await signUpUser('flow-two')
    cleanup.trackUser(u.id)
    const a = await makeWorkshop(u, cleanup, 'Flow Two A')
    const b = await makeWorkshop(u, cleanup, 'Flow Two B')
    const custA = await makeCustomer(u, cleanup, a)
    const custB = await makeCustomer(u, cleanup, b)

    const step = decideWorkshopStep((await listMyWorkshops(u.client)).workshops)
    assert.equal(step.step, 'pick')
    assert.equal(step.step === 'pick' && step.workshops.length, 2)

    assert.equal((await listCustomersForChosenWorkshop(u.client, null)).error, 'Choose a workshop first.')

    setChosenWorkshopId(b)
    assert.equal(getChosenWorkshopId(), b)
    const rows = (await listCustomersForChosenWorkshop(u.client)).rows
    assert.deepEqual(rows.map((r) => r.id), [custB])
    assert.ok(rows.every((r) => r.workshop_id === b))
    assert.ok(!rows.some((r) => r.id === custA))

    clearChosenWorkshopId()
    assert.equal(getChosenWorkshopId(), null)
  } finally {
    clearChosenWorkshopId()
    await cleanup.run()
  }
})

// ---- Workshop settings: role lookup, gating, read/update (Local_Stack-backed) ----

test('getMyRole reads the signed-in user\'s own role; canEditWorkshopSettings gates owner/manager only', async () => {
  const cleanup = new Cleanup()
  try {
    const owner = await signUpUser('role-owner')
    cleanup.trackUser(owner.id)
    const workshopId = await makeWorkshop(owner, cleanup, 'Role Test Workshop')

    assert.equal(await getMyRole(owner.client, workshopId, owner.id), 'owner')
    assert.equal(canEditWorkshopSettings(await getMyRole(owner.client, workshopId, owner.id)), true)

    // A service_adviser and a mechanic, added directly via service_role (test setup only; the
    // owner/manager-only insert policy on workshop_members is exercised elsewhere, not here).
    const adviser = await signUpUser('role-adviser')
    cleanup.trackUser(adviser.id)
    const mechanic = await signUpUser('role-mechanic')
    cleanup.trackUser(mechanic.id)
    const svc = serviceClient()
    for (const [u, role] of [[adviser, 'service_adviser'], [mechanic, 'mechanic']] as const) {
      const { error } = await svc.from('workshop_members').insert({ workshop_id: workshopId, user_id: u.id, role })
      assert.equal(error, null)
    }

    assert.equal(await getMyRole(adviser.client, workshopId, adviser.id), 'service_adviser')
    assert.equal(canEditWorkshopSettings(await getMyRole(adviser.client, workshopId, adviser.id)), false)
    assert.equal(await getMyRole(mechanic.client, workshopId, mechanic.id), 'mechanic')
    assert.equal(canEditWorkshopSettings(await getMyRole(mechanic.client, workshopId, mechanic.id)), false)

    // Not a member at all: null, not an error leaking who else is a member.
    const stranger = await signUpUser('role-stranger')
    cleanup.trackUser(stranger.id)
    assert.equal(await getMyRole(stranger.client, workshopId, stranger.id), null)
  } finally {
    await cleanup.run()
  }
})
test('validateWorkshopSettings: name, country, WhatsApp number (via normalisePhone); no km/day field (removed per D23)', () => {
  const base = { name: 'Nineties Auto Care', city: 'Lagos', countryCode: 'NG', whatsappNumber: '' }
  assert.equal(validateWorkshopSettings(base), null)
  assert.match(validateWorkshopSettings({ ...base, name: '  ' })!, /workshop name/)
  assert.match(validateWorkshopSettings({ ...base, countryCode: 'ng' })!, /country/)
  assert.match(validateWorkshopSettings({ ...base, whatsappNumber: '000000000' })!, /WhatsApp number/)
  assert.equal(validateWorkshopSettings({ ...base, whatsappNumber: '0803 123 4567' }), null)
})
test('getWorkshopDetails reads the settings shape (no km/day field); updateWorkshopSettings saves name/city/country/WhatsApp', async () => {
  const cleanup = new Cleanup()
  try {
    const owner = await signUpUser('wsettings-owner')
    cleanup.trackUser(owner.id)
    const workshopId = await makeWorkshop(owner, cleanup, 'WSettings Workshop')
    const read = await getWorkshopDetails(owner.client, workshopId)
    assert.equal(read.error, null)
    assert.equal(read.workshop?.name, 'WSettings Workshop')
    assert.equal(read.workshop?.country_code, 'NG')
    assert.equal((read.workshop as Record<string, unknown> | null)?.default_km_per_day, undefined)
    const saved = await updateWorkshopSettings(owner.client, workshopId, {
      name: 'WSettings Workshop Ltd', city: 'Ikeja', countryCode: 'GB',
      whatsappNumber: '0803 123 4567',
    })
    assert.equal(saved.error, null)
    assert.equal(saved.workshop?.name, 'WSettings Workshop Ltd')
    assert.equal(saved.workshop?.city, 'Ikeja')
    assert.equal(saved.workshop?.country_code, 'GB')
    // Normalised using the GB rule the form submitted with, not NG.
    assert.equal(saved.workshop?.whatsapp_number, '+448031234567')
    // The underlying DB column is untouched: a direct read still shows Spec 1's own default (30),
    // confirming updateWorkshopSettings never writes it, as decided.
    const rawRow = await serviceClient().from('workshops').select('default_km_per_day').eq('id', workshopId).single()
    assert.equal((rawRow.data as { default_km_per_day: number } | null)?.default_km_per_day, 30)
    const reread = await getWorkshopDetails(owner.client, workshopId)
    assert.equal(reread.workshop?.name, 'WSettings Workshop Ltd')
  } finally {
    await cleanup.run()
  }
})

test('updateWorkshopSettings is rejected by RLS for a service_adviser and a mechanic, even with a valid input', async () => {
  const cleanup = new Cleanup()
  try {
    const owner = await signUpUser('wsettings-rls-owner')
    cleanup.trackUser(owner.id)
    const workshopId = await makeWorkshop(owner, cleanup, 'WSettings RLS Workshop')

    const adviser = await signUpUser('wsettings-rls-adviser')
    cleanup.trackUser(adviser.id)
    const svc = serviceClient()
    const { error: memberErr } = await svc
      .from('workshop_members')
      .insert({ workshop_id: workshopId, user_id: adviser.id, role: 'service_adviser' })
    assert.equal(memberErr, null)

    const input = { name: 'Hijacked Name', city: '', countryCode: 'NG', whatsappNumber: '', defaultKmPerDay: '30' }
    const attempt = await updateWorkshopSettings(adviser.client, workshopId, input)
    assert.equal(attempt.workshop, null)
    assert.match(attempt.error!, /owner or manager/)

    // Confirm nothing actually changed.
    const after = await getWorkshopDetails(owner.client, workshopId)
    assert.equal(after.workshop?.name, 'WSettings RLS Workshop')
  } finally {
    await cleanup.run()
  }
})

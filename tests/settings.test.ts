import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { SettingsView } from '../src/components/Settings.tsx'
import Header from '../src/components/Header.tsx'
import { resolveRoute } from '../src/route.ts'
import {
  changePasswordForUser, friendlySettingsError, requestEmailChange, signInWithEmail,
  validateChangeEmail, validateChangePassword,
} from '../src/auth.ts'
import { Cleanup, RUN_PASSWORD, signUpUser } from './helpers.ts'

const render = (props: Parameters<typeof SettingsView>[0]) => renderToStaticMarkup(createElement(SettingsView, props))
const user = { id: 'u1', email: 'demo@example.com' }

test('#/settings resolves to the settings route', () => {
  assert.equal(resolveRoute('#/settings'), 'settings')
})

test('#/app resolves to the app route', () => {
  assert.equal(resolveRoute('#/app'), 'app')
})

test('header shows a settings link to #/settings and can hide it with showSettings={false}', () => {
  const shown = renderToStaticMarkup(createElement(Header, {}))
  assert.match(shown, /href="#\/settings"/)
  assert.equal(resolveRoute(shown.match(/href="(#\/settings)"/)![1]), 'settings')
  assert.doesNotMatch(renderToStaticMarkup(createElement(Header, { showSettings: false })), /#\/settings/)
})

test('header shows a "Staff sign in" link to #/sign-in when signed out, and a "Sign out" button when signed in', () => {
  const signedOut = renderToStaticMarkup(createElement(Header, { signedIn: false }))
  const href = signedOut.match(/<a class="app-tap app-staff-sign-in" href="([^"]+)">Staff sign in<\/a>/)?.[1]
  assert.ok(href, 'expected a "Staff sign in" link in the signed-out header')
  assert.equal(resolveRoute(href!), 'sign-in')
  assert.doesNotMatch(signedOut, />Sign out</)

  const signedIn = renderToStaticMarkup(createElement(Header, { signedIn: true }))
  assert.doesNotMatch(signedIn, /Staff sign in/)
  assert.match(signedIn, /<button type="button" class="app-tap app-staff-sign-in"[^>]*>Sign out<\/button>/)

  // Default (no signedIn prop passed) behaves as signed out, since Header has no session of its own.
  assert.match(renderToStaticMarkup(createElement(Header, {})), /Staff sign in/)
})

test('header shows the workshop name, defaulting to "Your workshop" when none is known', () => {
  assert.match(renderToStaticMarkup(createElement(Header, {})), /Your workshop/)
  assert.match(renderToStaticMarkup(createElement(Header, { workshopName: 'Nineties Auto Care' })), /Nineties Auto Care/)
})

test('signed-in settings has labelled password and email forms and a privacy link', () => {
  const html = render({ user })
  for (const id of ['settings-current-password', 'settings-new-password', 'settings-confirm-password', 'settings-new-email']) {
    assert.match(html, new RegExp(`<label for="${id}">`))
  }
  assert.match(html, />Change password<\/button>/)
  assert.match(html, />Change email<\/button>/)
  assert.equal(resolveRoute(html.match(/<a class="auth-link" href="([^"]+)">Privacy notice<\/a>/)![1]), 'privacy')
  assert.equal((html.match(/<h1\b/g) ?? []).length, 1)
})

const workshop = {
  id: 'w1', name: 'Nineties Auto Care', city: 'Lagos',
  country_code: 'NG', whatsapp_number: '+2348031234567',
}

test('Workshop settings is shown only for owner/manager (canEditWorkshop), hidden for others and in a demo session', () => {
  const shown = render({ user, canEditWorkshop: true, workshop })
  assert.match(shown, /<h2 id="settings-workshop-title" class="auth-h2">Workshop settings<\/h2>/)
  for (const id of ['settings-workshop-name', 'settings-workshop-city', 'settings-workshop-country', 'settings-workshop-whatsapp']) {
    assert.match(shown, new RegExp(`<label for="${id}">`))
  }
  // Removed per decision D23: the per-vehicle-use km/day defaults (src/lib/kmPerDay.ts) replaced
  // this single workshop-wide fallback field; the DB column itself is untouched.
  assert.doesNotMatch(shown, /settings-workshop-km|Default km\/day/)
  assert.match(shown, /<option value="NG"[^>]*>Nigeria \(NG\)<\/option>/)
  assert.match(shown, /<option value="GB"[^>]*>United Kingdom \(GB\)<\/option>/)
  assert.match(shown, /<option value="US"[^>]*>United States \(US\)<\/option>/)

  // Not owner/manager: hidden even though a workshop was passed in.
  assert.doesNotMatch(render({ user, canEditWorkshop: false, workshop }), /Workshop settings/)
  // Demo session: hidden even for an owner/manager.
  assert.doesNotMatch(render({ user, canEditWorkshop: true, isDemoSession: true, workshop }), /Workshop settings/)
  // No workshop loaded yet: hidden even for an owner/manager.
  assert.doesNotMatch(render({ user, canEditWorkshop: true, workshop: null }), /Workshop settings/)
})

test('password and email section headings use the design-system heading style (auth-h2)', () => {
  const html = render({ user })
  assert.match(html, /<h2 id="settings-password-title" class="auth-h2">Change password<\/h2>/)
  assert.match(html, /<h2 id="settings-email-title" class="auth-h2">Change email address<\/h2>/)
})

test('signed-out settings asks to sign in and has no forms; loading and feedback are announced', () => {
  const out = render({ user: null })
  assert.match(out, /href="#\/sign-in"/)
  assert.doesNotMatch(out, /<form/)
  assert.match(render({ user: null, loading: true }), /role="status"/)
  assert.match(render({ user, password: { error: 'Enter your current password.' } }), /role="alert">Enter your current password\./)
  assert.match(render({ user, email: { success: 'Check your current email' } }), /role="status">Check your current email/)
})

test('validation catches empty, short, same and mismatched passwords and bad emails', () => {
  assert.match(validateChangePassword('', 'newpass123', 'newpass123')!, /current password/)
  assert.match(validateChangePassword('old', 'short', 'short')!, /at least 8/)
  assert.match(validateChangePassword('samepass1', 'samepass1', 'samepass1')!, /different/)
  assert.match(validateChangePassword('oldpass12', 'newpass123', 'other12345')!, /do not match/)
  assert.equal(validateChangePassword('oldpass12', 'newpass123', 'newpass123'), null)
  assert.match(validateChangeEmail('')!, /new email/)
  assert.match(validateChangeEmail('nope')!, /valid email/)
  assert.match(validateChangeEmail('A@b.co', 'a@B.co')!, /already your email/)
  assert.equal(validateChangeEmail('new@b.co', 'a@b.co'), null)
})

test('friendly settings errors are specific and never expose codes', () => {
  assert.match(friendlySettingsError({ code: 'INVALID_PASSWORD', status: 400 }, 'password'), /current password is not correct/)
  assert.match(friendlySettingsError({ status: 0 }, 'email'), /can't reach the server/)
  assert.doesNotMatch(friendlySettingsError({ code: 'WEIRD_CODE', status: 400, message: 'stack' }, 'password'), /WEIRD|stack/)
})

// Local_Stack-backed: a real throwaway user changes password; old fails, new works.
test('changePassword against the local stack, and a change-email request', async () => {
  const cleanup = new Cleanup()
  try {
    const u = await signUpUser('settings')
    cleanup.trackUser(u.id)

    const wrong = await changePasswordForUser(u.client, 'not-the-password-1', 'Brand-New-Pw-1', 'Brand-New-Pw-1')
    assert.match(wrong.error!, /current password is not correct/)

    const NEW = `${RUN_PASSWORD}-new`
    assert.equal((await changePasswordForUser(u.client, RUN_PASSWORD, NEW, NEW)).error, null)

    await u.client.auth.signOut()
    assert.ok((await signInWithEmail(u.client, u.email, RUN_PASSWORD)).error)
    assert.equal((await signInWithEmail(u.client, u.email, NEW)).error, null)

    // The flow must either be accepted or fail with a friendly sentence, never a raw code.
    const r = await requestEmailChange(u.client, `t-new-${u.id.slice(0, 8)}@example.com`, u.email)
    if (r.error) assert.doesNotMatch(r.error, /[A-Z_]{6,}/)
  } finally {
    await cleanup.run()
  }
})

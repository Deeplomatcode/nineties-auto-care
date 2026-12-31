// Polish: friendly error and empty states on the Pit Wall and the customer page, each with a way to
// retry or go back. Rendered from plain props with react-dom/server, as the other UI tests do.
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import PitWall, { REFRESH_FAILED_TEXT, type PitWallProps, type PitWallState } from '../src/components/PitWall.tsx'
import CustomerLoadError, { BACK_TO_LIST, CUSTOMER_LOAD_FAILED } from '../src/components/CustomerLoadError.tsx'
import { NO_VEHICLES_TEXT, VehiclesListView } from '../src/components/Vehicles.tsx'
import { LOAD_FAILED } from '../src/pitWall.ts'

const decode = (h: string) => h.replace(/&#x27;/g, "'").replace(/&amp;/g, '&').replace(/&quot;/g, '"')
const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8')
const READY: PitWallState = {
  kind: 'ready', rows: [], vehicleCount: 4,
  returnRate: { kind: 'rate', percent: 82, returned: 9, resolved: 11 },
  accuracy: { kind: 'within', percent: 6, km: 40, count: 10 },
  agreement: { kind: 'rate', percent: 67, agreed: 2, compared: 3 },
}
function pw(over: Partial<PitWallProps> = {}): string {
  return decode(renderToStaticMarkup(createElement(PitWall, {
    state: READY, filter: 'all', expandedVehicleIds: new Set(), lostOpen: false, offline: false, demo: false, ...over,
  })))
}

// ---- Pit Wall ----
test('pit wall: a failed refresh behind a list shows a plain notice with a Refresh button', () => {
  const html = pw({ refreshFailed: true })
  assert.equal(REFRESH_FAILED_TEXT, "We couldn't refresh the list. You are seeing the last list we loaded.")
  assert.match(html, /<div class="pw-refresh-failed" role="status"><p>We couldn't refresh the list\. You are seeing the last list we loaded\.<\/p><button type="button" class="pw-action">Refresh<\/button><\/div>/)
})
test('pit wall: no notice when the refresh worked, and none while offline (the offline banner already says it)', () => {
  assert.doesNotMatch(pw({ refreshFailed: false }), /pw-refresh-failed/)
  assert.doesNotMatch(pw(), /pw-refresh-failed/)
  const offline = pw({ refreshFailed: true, offline: true })
  assert.doesNotMatch(offline, /pw-refresh-failed/)
  assert.match(offline, /Offline/)
})
test('pit wall: the first-load error keeps its words and its Try again button, and shows no refresh notice', () => {
  const html = pw({ state: { kind: 'error', message: LOAD_FAILED }, refreshFailed: true })
  assert.match(html, /role="alert"><p>We couldn't load today's reminders\. Check your connection and try again\.<\/p><button type="button" class="pw-action pw-action--primary">Try again<\/button>/)
  assert.doesNotMatch(html, /pw-refresh-failed/)
})
test('pit wall: the refresh notice is not shown on an empty workshop (Getting started has no list to be out of date)', () => {
  assert.doesNotMatch(pw({ state: { ...READY, vehicleCount: 0 } as PitWallState, refreshFailed: true }), /pw-refresh-failed/)
})
test('pit wall screen: a quiet failure keeps the list and sets the notice; a good load or a first-load failure clears it', () => {
  const src = read('../src/components/PitWallScreen.tsx')
  assert.match(src, /setRefreshFailed\(true\)/)
  assert.equal((src.match(/setRefreshFailed\(false\)/g) ?? []).length, 2)
  assert.match(src, /onRefresh=\{\(\) => void load\(true\)\}/)
  assert.match(src, /refreshFailed=\{refreshFailed\}/)
})
test('pit wall CSS: the notice uses tokens only and no fixed pixel width', () => {
  const css = read('../src/styles/pitwall.css')
  const block = css.slice(css.indexOf('.pw-refresh-failed {'), css.indexOf('.pw-state--error'))
  assert.match(block, /var\(--space-3\)/)
  assert.doesNotMatch(block, /#[0-9a-fA-F]{3,8}\b|rgba?\(|\b\d+px\b/)
})

// ---- Customer page ----
test('customer page: the load-error panel has a friendly message, Try again and a Back to list link', () => {
  const html = decode(renderToStaticMarkup(createElement(CustomerLoadError, { onRetry: () => {} })))
  assert.equal(CUSTOMER_LOAD_FAILED, "We couldn't open this customer. Check your connection and try again.")
  assert.match(html, /<h1 id="customer-load-error-title">Customer not available<\/h1>/)
  assert.match(html, /<p class="auth-error" role="alert">We couldn't open this customer\. Check your connection and try again\.<\/p>/)
  assert.match(html, /<button type="button" class="app-tap auth-button">Try again<\/button>/)
  assert.match(html, /<a class="auth-link" href="#\/customers">← Back to list<\/a>/)
  assert.equal(BACK_TO_LIST, 'Back to list')
})
test('customer page: a specific message passed in is shown instead of the default, and never a raw error', () => {
  const html = decode(renderToStaticMarkup(createElement(CustomerLoadError, { message: "We couldn't load this customer. Please try again.", onRetry: () => {} })))
  assert.match(html, /We couldn't load this customer\. Please try again\./)
  assert.doesNotMatch(html, /Error:|TypeError|stack|undefined|null/)
})
test('customer page: the screen shows the error panel when the customer is missing, instead of "Loading…" for ever', () => {
  const src = read('../src/components/CustomerDetailScreen.tsx')
  assert.match(src, /if \(loading\) return <p role="status" aria-live="polite">Loading…<\/p>/)
  assert.match(src, /if \(!customer\) return <CustomerLoadError message=\{error\} onRetry=\{\(\) => void load\(\)\} \/>/)
  assert.doesNotMatch(src, /if \(loading \|\| !customer\)/)
})
test('customer page: a thrown network error ends loading with the friendly message', () => {
  const src = read('../src/components/CustomerDetailScreen.tsx')
  const fn = src.slice(src.indexOf('async function load('), src.indexOf('async function loadAll('))
  assert.match(fn, /try \{\s*await loadAll\(\)\s*\} catch \{/)
  assert.match(fn, /setError\(CUSTOMER_LOAD_FAILED\)/)
  assert.match(fn, /setLoading\(false\)/)
})
test('customer page: a partial load error keeps the page and adds a Try again button', () => {
  const src = read('../src/components/CustomerDetailScreen.tsx')
  assert.match(src, /<p className="auth-error" role="alert">\{error\}<\/p>\s*<button type="button" className="app-tap auth-button" onClick=\{\(\) => void load\(\)\}>Try again<\/button>/)
})
test('customer page: the normal page still has its way back to the customers list', () => {
  const src = read('../src/components/CustomerDetailScreen.tsx')
  assert.match(src, /href="#\/customers">&larr; Back to customers<\/a>/)
})
test('customer page: a customer with no vehicles gets a plain next step', () => {
  const html = decode(renderToStaticMarkup(createElement(VehiclesListView, { vehicles: [] })))
  assert.equal(NO_VEHICLES_TEXT, "No vehicles yet. Add this customer's car, then record its service to start reminders.")
  assert.match(html, /<p>No vehicles yet\. Add this customer's car, then record its service to start reminders\.<\/p>/)
  assert.match(html, />Add a vehicle<\/button>/)
})
test('no new state text uses a car brand, a person name, a price or the word verified', () => {
  const text = [REFRESH_FAILED_TEXT, CUSTOMER_LOAD_FAILED, BACK_TO_LIST, NO_VEHICLES_TEXT].join(' ')
  assert.doesNotMatch(text, /verified|₦|NGN|Toyota|Honda|Lexus|Kia/i)
})

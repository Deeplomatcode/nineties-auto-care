import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import Nav, { navLinksFor } from '../src/components/Nav.tsx'

test('navLinksFor: owner/manager/service_adviser see Today, Customers, Import, Settings', () => {
  for (const role of ['owner', 'manager', 'service_adviser'] as const) {
    const links = navLinksFor(role, true).map((l) => l.label)
    assert.deepEqual(links, ['Today', 'Customers', 'Import', 'Settings'])
  }
})

test('navLinksFor: mechanic sees Vehicles, Settings (not Today or Customers)', () => {
  const links = navLinksFor('mechanic', true).map((l) => l.label)
  assert.deepEqual(links, ['Vehicles', 'Settings'])
})

test('navLinksFor: no role (not yet resolved) defaults to the owner/manager/adviser set', () => {
  const links = navLinksFor(null, true).map((l) => l.label)
  assert.deepEqual(links, ['Today', 'Customers', 'Import', 'Settings'])
})

test('navLinksFor: Settings is dropped only when showSettings is false (demo-session hiding)', () => {
  assert.deepEqual(navLinksFor('owner', false).map((l) => l.label), ['Today', 'Customers', 'Import'])
  assert.deepEqual(navLinksFor('mechanic', false).map((l) => l.label), ['Vehicles'])
})

test('Nav renders each link as a 48px tap target pointing at the right route', () => {
  const html = renderToStaticMarkup(createElement(Nav, { role: 'owner' }))
  assert.match(html, /<a class="app-tap app-nav-link" href="#\/app">Today<\/a>/)
  assert.match(html, /<a class="app-tap app-nav-link" href="#\/customers">Customers<\/a>/)
  assert.match(html, /<a class="app-tap app-nav-link" href="#\/settings">Settings<\/a>/)

  const mech = renderToStaticMarkup(createElement(Nav, { role: 'mechanic' }))
  assert.match(mech, /<a class="app-tap app-nav-link" href="#\/mechanic">Vehicles<\/a>/)
  assert.doesNotMatch(mech, /#\/customers|>Today</)
})

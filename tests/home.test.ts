import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import Home from '../src/components/Home.tsx'
import { resolveRoute } from '../src/route.ts'
import { readFileSync } from 'node:fs'

test('#/app renders the Pit Wall, starting in its loading state (Spec 4a replaces the placeholder)', () => {
  const html = renderToStaticMarkup(createElement(Home))
  assert.match(html, /Pit Wall/)
  assert.match(html, /Today&#x27;s reminders|Today's reminders/)
  assert.match(html, /Loading today&#x27;s reminders…|Loading today's reminders…/)
  assert.doesNotMatch(html, /coming in a later spec/)
})
test('CustomerDetailScreen has a "Back to customers" link to #/customers (source check: the component is a container that needs a signed-in session to render fully)', () => {
  const source = readFileSync(new URL('../src/components/CustomerDetailScreen.tsx', import.meta.url), 'utf8')
  assert.match(source, /Back to customers/)
  assert.match(source, /href="#\/customers"/)
})

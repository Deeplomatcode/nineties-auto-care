import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import Home from '../src/components/Home.tsx'
import { resolveRoute } from '../src/route.ts'
import { readFileSync } from 'node:fs'

test('#/app links to Customers until the real queue exists', () => {
  const html = renderToStaticMarkup(createElement(Home))
  const href = html.match(/<a[^>]*href="([^"]+)">Go to Customers<\/a>/)?.[1]
  assert.ok(href, 'expected a "Go to Customers" link on the #/app placeholder')
  assert.equal(resolveRoute(href!), 'customers')
})

test('CustomerDetailScreen has a "Back to customers" link to #/customers (source check: the component is a container that needs a signed-in session to render fully)', () => {
  const source = readFileSync(new URL('../src/components/CustomerDetailScreen.tsx', import.meta.url), 'utf8')
  assert.match(source, /Back to customers/)
  assert.match(source, /href="#\/customers"/)
})

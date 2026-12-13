import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import Privacy from '../src/components/Privacy.tsx'
import { resolveRoute } from '../src/route.ts'

const html = renderToStaticMarkup(createElement(Privacy))
const text = html.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'")

test('#/privacy resolves to the privacy route and App renders Privacy, not NotFound, for it', () => {
  assert.equal(resolveRoute('#/privacy'), 'privacy')
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8')
  assert.match(app, /route === 'privacy' && <Privacy \/>/)
  assert.doesNotMatch(app, /'privacy' \|\|/)
})

test('notice covers consent, mechanic limits, passport guarantee, erasure and the NDPA', () => {
  assert.match(text, /withdraw your consent at any time/)
  assert.match(text, /reminders stop/)
  assert.match(text, /Mechanics[\s\S]*cannot see customer names, phone numbers or costs/)
  assert.match(text, /never shows the owner's name, phone number, email, address, VIN, technician or any costs/)
  assert.match(text, /contact your workshop/)
  assert.match(text, /There is not yet a button/)
  assert.match(text, /Nigeria Data Protection Act 2023/)
})

test('notice covers the right to see/correct data and the retention policy', () => {
  assert.match(text, /right to see your data and to ask for it to be corrected/)
  assert.match(text, /contacting your workshop and asking them to look it up or fix it on your behalf/)
  assert.match(text, /Records are kept while you remain a customer of the workshop\. You can ask for them to be erased at any time\./)
})

test('notice contains no phone number pattern or email address', () => {
  assert.doesNotMatch(text, /\+?\d[\d\s-]{7,}\d/)
  assert.doesNotMatch(text, /\S+@\S+\.\S+/)
})

test('has a Back to home link to the landing route and a single h1', () => {
  const href = html.match(/<a class="privacy-back" href="([^"]+)">Back to home<\/a>/)![1]
  assert.equal(resolveRoute(href), 'landing')
  assert.equal((html.match(/<h1\b/g) ?? []).length, 1)
})

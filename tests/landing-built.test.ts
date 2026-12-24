// The built index.html must carry the landing text and a meta description, so it reads without JavaScript.
import { test, before } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { build } from 'vite'
import { HEADLINE, META_DESCRIPTION, PROBLEM_LINE, STEPS } from '../src/lib/landingCopy.ts'
const OUT = 'node_modules/.cache/landing-built-test'
let html = ''
before(async () => {
  await build({ logLevel: 'silent', build: { outDir: OUT, emptyOutDir: true } })
  html = readFileSync(`${OUT}/index.html`, 'utf8')
})
const text = (s: string) => s.replace(/&#39;|&#x27;/g, "'")
test('built HTML has the headline and problem line inside #root', () => {
  const root = html.match(/<div id="root">([\s\S]*?)<\/div>\s*<\/body>/)![1]
  assert.match(root, new RegExp(`<h1>${HEADLINE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}</h1>`))
  assert.ok(text(root).includes(PROBLEM_LINE))
})
test('built HTML lists every step, with the AI categories matching the app', () => {
  for (const s of STEPS) assert.ok(html.includes(`<strong>${s.label}</strong>`), s.label)
  assert.match(html, /book, another day, not happy, stop, something else/)
  assert.match(html, /Your staff send a reminder/)
})
test('built HTML has a meta description', () => {
  const m = html.match(/<meta name="description" content="([^"]+)"/)
  assert.ok(m)
  assert.equal(m![1], META_DESCRIPTION)
  assert.ok(m![1].length > 50 && m![1].length <= 160)
})
test('the text does not depend on JavaScript: it is still there with every script removed', () => {
  const noScripts = html.replace(/<script[\s\S]*?<\/script>/g, '')
  assert.match(noScripts, /<h1>/)
  assert.ok(text(noScripts).includes(PROBLEM_LINE))
  assert.match(noScripts, /name="description"/)
})

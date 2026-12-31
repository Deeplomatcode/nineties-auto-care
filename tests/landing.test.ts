import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import Landing from '../src/components/Landing.tsx'
import { DEMO_PASSPORT_TOKEN } from '../src/demo.ts'
import { resolveRoute } from '../src/route.ts'

const html = renderToStaticMarkup(createElement(Landing))
const css = readFileSync(new URL('../src/styles/landing.css', import.meta.url), 'utf8')
const count = (re: RegExp, s = html) => (s.match(re) ?? []).length

test('headline and problem line are present', () => {
  assert.match(html, /<h1[^>]*>Customers don(&#x27;|')t leave\. They forget\.<\/h1>/)
  assert.match(html, /Customers forget their service and come back late\. Nineties Auto Care helps your staff remind them on time\./)
  assert.doesNotMatch(html, /lose customers/)
})

test('hero card has exactly 4 ranked rows with distinct status classes', () => {
  assert.equal(count(/<li class="landing-row /g), 4)
  const statuses = [...html.matchAll(/landing-row--(\w+)/g)].map((m) => m[1])
  assert.deepEqual(statuses, ['overdue', 'due', 'contacted', 'booked'])
  assert.deepEqual([...html.matchAll(/landing-row__rank">(P\d)</g)].map((m) => m[1]), ['P1', 'P2', 'P3', 'P4'])
  for (const s of statuses) assert.match(css, new RegExp(`\\.landing-row--${s} \\{ --row-color: var\\(--status-${s}\\)`))
})

test('hero card has no car brand names, only generic descriptions and fictional plates', () => {
  assert.doesNotMatch(html, /Toyota|Honda|Lexus|Kia|Corolla|Accord|Rio\b/)
  for (const r of ['DEM 101 AA', 'DEM 204 BB', 'DEM 318 CC', 'DEM 427 DD']) {
    assert.match(html, new RegExp(r.replace(' ', '\\s')))
  }
})

test('hero card is inert: no links or buttons inside it', () => {
  const card = html.match(/<div class="landing-hero-card"[\s\S]*?<\/ul>/)![0]
  assert.doesNotMatch(card, /<(a|button|input)\b/)
})

test('six-step strip has exactly 6 items', () => {
  assert.equal(count(/<li class="landing-step"/g), 6)
  assert.match(html, /Your staff send a reminder/)
  assert.match(html, /The reply is sorted: book, another day, not happy, stop, something else\./)
  assert.doesNotMatch(html, /Reminders go out automatically/)
  assert.match(html, /Remind[\s\S]*Reply[\s\S]*AI understands[\s\S]*Action[\s\S]*Customer returns \(or not\)[\s\S]*Sharper dates/)
  assert.match(html, /Each new mileage reading sharpens the next due date\./)
  assert.doesNotMatch(html, /System learns|Future reminders and mileage estimates get more accurate/)
})

test('before/after table has two labelled columns', () => {
  assert.equal(count(/<th scope="col">/g), 2)
  assert.match(html, /<th scope="col">Without Nineties Auto Care<\/th>/)
  assert.match(html, /<th scope="col">With Nineties Auto Care<\/th>/)
  assert.ok(count(/<tr>/g) >= 4)
})

test('"Built on AWS" strip is text only', () => {
  const strip = html.match(/<p class="landing-aws">[\s\S]*?<\/p>/)![0]
  assert.match(strip, /Built on AWS Amplify, with Amazon Bedrock for AI reply sorting\./)
  assert.doesNotMatch(strip, /<(img|svg|picture|image|use)\b/i)
  assert.doesNotMatch(html, /<img\b/i)
})

test('footer has privacy link, source link and the Lagos line', () => {
  const footer = html.match(/<footer[\s\S]*<\/footer>/)![0]
  assert.match(footer, /<a href="#\/privacy">Privacy notice<\/a>/)
  assert.match(footer, /<a href="https:\/\/github\.com\/Deeplomatcode\/nineties-auto-care"[^>]*>Source code \(GitHub\)<\/a>/)
  assert.match(footer, /Made for Lagos workshops\. Designed for any workshop\./)
  assert.doesNotMatch(footer, /Nigerian|Competition/)
})

test('both buttons exist and the passport target resolves inside the app', () => {
  assert.match(html, /<button type="button" class="landing-btn landing-btn--primary">Try the live demo<\/button>/)
  const href = html.match(/<a class="landing-btn landing-btn--outline" href="([^"]+)">Scan a sample passport<\/a>/)![1]
  assert.equal(href, `#/passport/${DEMO_PASSPORT_TOKEN}`)
  assert.equal(resolveRoute(href), 'passport')
  assert.equal(resolveRoute(''), 'landing')
  assert.equal(resolveRoute('#/'), 'landing')
})

test('safety line sits between the problem line and the buttons; the demo button comes first', () => {
  assert.match(html, /Regular servicing keeps cars safer on the road, and workshops keep the customers they already have\./)
  const iProblem = html.indexOf('landing-problem')
  const iSafety = html.indexOf('landing-safety')
  const iPrimary = html.indexOf('landing-btn--primary')
  const iOutline = html.indexOf('landing-btn--outline')
  assert.ok(iProblem < iSafety && iSafety < iPrimary && iPrimary < iOutline)
})
test('two static previews sit directly under the buttons, before the sample reminders card', () => {
  assert.ok(html.indexOf('landing-btn--outline') < html.indexOf('landing-previews'))
  assert.ok(html.indexOf('landing-previews') < html.indexOf('landing-hero-card'))
  assert.equal(count(/<figure class="landing-preview"/g), 2)
})
test('passport preview: due date, Service history and one locked record recorded by Demo Workshop', () => {
  const p = html.match(/<figure class="landing-preview" aria-labelledby="landing-preview-passport">[\s\S]*?<\/figure>/)![0]
  assert.match(p, /Next service due/)
  assert.match(p, /15 Jan 2027/)
  assert.match(p, /<h2[^>]*>Service history<\/h2>/)
  assert.match(p, /Completed records are locked\./)
  assert.equal((p.match(/<li class="passport-entry"/g) ?? []).length, 1)
  assert.match(p, /Recorded by Demo Workshop/)
  assert.doesNotMatch(p, /<(a|button|input|img)\b/)
})
test('reminder preview: a plain chat bubble and a button-styled label that is not a control', () => {
  const m = html.match(/<figure class="landing-preview" aria-labelledby="landing-preview-message">[\s\S]*?<\/figure>/)![0]
  assert.match(m, /<p class="landing-chat__bubble">Hello there, this is Demo Workshop\. Your black SUV \(DEM 318 CC\) is due for its oil and filter change on 15 Jan 2027\./)
  assert.match(m, /<span class="landing-chat__send" aria-hidden="true">Send on WhatsApp<\/span>/)
  assert.doesNotMatch(m, /<(a|button|input|img|svg)\b/)
})
test('previews carry no logo, price, person name, phone number or the word verified', () => {
  const previews = html.match(/<div class="landing-previews">[\s\S]*?<\/figure><\/div>/)![0]
  assert.doesNotMatch(previews, /verified|₦|NGN|\bN\d|\$|\+\d|<img|<svg[^>]*class="[^"]*logo/i)
  assert.doesNotMatch(previews, /Toyota|Honda|Lexus|Kia|Corolla|Accord/)
})
test('previews are static: the landing sources make no network call', () => {
  const src = readFileSync(new URL('../src/components/Landing.tsx', import.meta.url), 'utf8')
  const body = src.slice(src.indexOf('function Previews'), src.indexOf('export default function Landing'))
  assert.doesNotMatch(body, /fetch\(|getBackend|useEffect|XMLHttpRequest/)
})
test('preview CSS adds no motion, gradient or fixed pixel width, and switches the stamp press-in off', () => {
  assert.match(css, /\.landing-preview \.passport-stamp \{ animation: none; \}/)
  const block = css.slice(css.indexOf('.landing-previews'), css.indexOf('/* Buttons'))
  assert.doesNotMatch(block, /\b[1-9]\d{2,}px/)
  assert.doesNotMatch(block, /width:\s*\d+px/)
})
test('tilt CSS matches design-system §10 and is switched off under reduced motion', () => {
  assert.match(css, /\.landing-hero-card__inner \{\s*transition: transform var\(--motion-enter\) var\(--ease-race\);\s*transform: rotateY\(-6deg\) rotate\(-1deg\);/)
  assert.match(css, /:focus-within \.landing-hero-card__inner \{\s*transform: rotateY\(0deg\) rotate\(0deg\);/)
  const rm = css.match(/@media \(prefers-reduced-motion: reduce\) \{([\s\S]*?\n\})\n/)![1]
  assert.match(rm, /\.landing-hero-card__inner \{\s*transform: none;\s*transition: none;\s*\}/)
})

test('tilt is the only transform or motion on the landing page', () => {
  const transforms = css.match(/transform:/g) ?? []
  assert.equal(transforms.length, 3) // base tilt, hover/focus straighten, reduced-motion override
  assert.doesNotMatch(css, /gradient|box-shadow|@keyframes/)
})

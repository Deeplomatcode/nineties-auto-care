// service-passport task 1.1: the uqr dependency is pinned, noticed and free of install scripts.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')

test('package.json pins uqr to exactly 0.1.3', () => {
  const pkg = JSON.parse(read('package.json'))
  assert.equal(pkg.dependencies?.uqr, '0.1.3')
})

test('THIRD_PARTY_NOTICES mentions uqr', () => {
  assert.match(read('THIRD_PARTY_NOTICES'), /\buqr\b/)
})

test('package-lock.json entry for uqr has no install script', () => {
  const lock = JSON.parse(read('package-lock.json'))
  const entry = lock.packages['node_modules/uqr']
  assert.ok(entry, 'uqr is missing from package-lock.json')
  assert.equal(entry.hasInstallScript, undefined)
})

// ---- service-passport task 11.1: car drawings (Requirements 9.1 to 9.4, 9.10) ------------------
import { readdirSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import CarDrawing, { HatchbackDrawing, PickupDrawing, SaloonDrawing, SuvDrawing } from '../src/components/passport/CarDrawing.tsx'
import { bodyTypeDrawing } from '../src/lib/passportModel.ts'

const DRAWING_FILE = 'src/components/passport/CarDrawing.tsx'
const drawingSource = () => read(DRAWING_FILE)
const FOUR = [SaloonDrawing, SuvDrawing, PickupDrawing, HatchbackDrawing]

test('drawings: exactly four drawing components, each returning one svg', () => {
  const src = drawingSource()
  const exported = [...src.matchAll(/export function (\w+Drawing)\b/g)].map((m) => m[1]).sort()
  assert.deepEqual(exported, ['HatchbackDrawing', 'PickupDrawing', 'SaloonDrawing', 'SuvDrawing'])
  assert.equal((src.match(/<svg\b/g) ?? []).length, 1, 'one shared svg frame, used by all four')
})
test('drawings: no <text>, <image> or <title> element', () => {
  assert.doesNotMatch(drawingSource(), /<(text|image|title|tspan)\b/i)
})
test('drawings: no hex colour', () => {
  assert.doesNotMatch(drawingSource(), /#[0-9a-fA-F]{3,8}\b/)
})
test('drawings: combined source is under 40 KB', () => {
  assert.ok(Buffer.byteLength(drawingSource(), 'utf8') < 40 * 1024)
})
test('drawings: svg is aria-hidden and not focusable, with no role', () => {
  const src = drawingSource()
  assert.match(src, /<svg[^>]*aria-hidden="true"/s)
  assert.match(src, /<svg[^>]*focusable="false"/s)
  assert.doesNotMatch(src, /\brole=/)
})
for (const [i, C] of FOUR.entries()) {
  test(`drawings: rendered component ${i + 1} outputs a single aria-hidden svg`, () => {
    const html = renderToStaticMarkup(createElement(C))
    assert.equal((html.match(/<svg\b/g) ?? []).length, 1)
    assert.match(html, /aria-hidden="true"/)
    assert.doesNotMatch(html, /<(text|image|title)\b/)
    assert.doesNotMatch(html, /#[0-9a-fA-F]{3,8}\b/)
  })
}
test('drawings: the four rendered outputs are all different', () => {
  const outputs = FOUR.map((C) => renderToStaticMarkup(createElement(C)))
  assert.equal(new Set(outputs).size, 4)
})
test('drawings: bodyTypeDrawing maps the four values and unknown or null to saloon', () => {
  assert.equal(bodyTypeDrawing('saloon'), 'saloon')
  assert.equal(bodyTypeDrawing('suv'), 'suv')
  assert.equal(bodyTypeDrawing('pickup'), 'pickup')
  assert.equal(bodyTypeDrawing('hatchback'), 'hatchback')
  for (const v of [null, undefined, '', 'bus', 'coupe']) assert.equal(bodyTypeDrawing(v), 'saloon')
})
test('drawings: the CarDrawing selector renders the matching drawing', () => {
  const render = (bodyType: string | null) => renderToStaticMarkup(createElement(CarDrawing, { bodyType }))
  assert.equal(render('suv'), renderToStaticMarkup(createElement(SuvDrawing)))
  assert.equal(render('pickup'), renderToStaticMarkup(createElement(PickupDrawing)))
  assert.equal(render('hatchback'), renderToStaticMarkup(createElement(HatchbackDrawing)))
  assert.equal(render('bus'), renderToStaticMarkup(createElement(SaloonDrawing)))
  assert.equal(render(null), renderToStaticMarkup(createElement(SaloonDrawing)))
})
const BRANDS = [
    'Toyota', 'Honda', 'Nissan', 'Mazda', 'Mitsubishi', 'Suzuki', 'Subaru', 'Lexus', 'Infiniti', 'Acura',
    'Ford', 'Chevrolet', 'Chevy', 'Dodge', 'Jeep', 'Chrysler', 'Cadillac', 'Buick', 'GMC', 'Tesla', 'Lincoln',
    'Volkswagen', 'Audi', 'BMW', 'Mercedes', 'Benz', 'Porsche', 'Opel', 'Vauxhall', 'Peugeot', 'Renault',
    'Citroen', 'Fiat', 'Volvo', 'Saab', 'Skoda', 'Seat', 'Mini', 'Jaguar', 'Bentley', 'Rolls', 'Royce',
    'Land Rover', 'Range Rover', 'Hyundai', 'Kia', 'Daewoo', 'Tata', 'Mahindra', 'Innoson', 'Geely', 'Chery',
    'BYD', 'Ferrari', 'Lamborghini', 'Maserati', 'Lotus', 'Hummer', 'Isuzu', 'Daihatsu',
    'Camry', 'Corolla', 'Hilux', 'Civic', 'Accord', 'Mustang', 'Prius', 'Sienna', 'Highlander', 'Rav4',
    'RAV-4', 'RAV4', 'CR-V', 'CRV', 'Navara', 'Hiace', 'Rio', 'Focus', 'CX-5', 'RX 350', 'RX',
    'Yaris', 'Avalon', 'Venza', 'Fortuner', 'Land Cruiser', 'Altima', 'Sentra', 'Almera', 'Patrol', 'X-Trail',
    'Pathfinder', 'Elantra', 'Sonata', 'Tucson', 'Santa Fe', 'Sportage', 'Sorento', 'Picanto', 'Cerato',
    'Odyssey', 'Escape', 'Explorer', 'F-150', 'Tacoma', 'Tundra',
]
function brandHits(files: string[]): string[] {
  const found: string[] = []
  for (const f of [...new Set(files)]) {
    const text = read(f)
    for (const b of BRANDS) {
      // "RX" is case-sensitive: the lower-case SVG attribute rx (rounded corners on the door handles) is not a model name.
      const re = new RegExp(`(?<![A-Za-z0-9])${b.replace(' ', '\\s+')}(?![A-Za-z0-9])`, b === 'RX' ? '' : 'i')
      if (re.test(text)) found.push(`${f}: ${b}`)
    }
  }
  return found
}
test('no well-known car maker name appears in drawings, demo workshop data or passport code', () => {
  const files: string[] = [DRAWING_FILE, 'seed-demo-workshop.sql']
  for (const f of readdirSync(new URL('../src/components/passport/', import.meta.url))) files.push(`src/components/passport/${f}`)
  for (const f of readdirSync(new URL('../src/lib/', import.meta.url))) if (/^passport.*\.ts$/.test(f)) files.push(`src/lib/${f}`)
  const resets = readdirSync(new URL('../migrations/', import.meta.url)).filter((f) => /reset_demo_workshop.*\.sql$/.test(f)).sort()
  assert.ok(resets.length > 0)
  files.push(`migrations/${resets[resets.length - 1]}`)
  assert.deepEqual(brandHits(files), [])
})
// Requirement 9.10 forbids real makes and models in demo data; seed.sql uses invented ones.
test('seed.sql has no car maker or model name', () => {
  assert.deepEqual(brandHits(['seed.sql']), [])
})
// ---- service-passport task 12.2: the passport stylesheet and components (Requirements 1.7, 1.8, 6.9, 15.1 to 15.5, 15.7, 15.8, 15.12, 16.10)
// Only the CSS text and the component source can be checked here. Layout, the stamp motion, contrast
// on a real screen and 360px / 200% zoom behaviour are NOT verified by these tests (no browser).
const CSS_FILE = 'src/styles/passport.css'
const passportCss = () => read(CSS_FILE)
const stripComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '')
const cssCode = () => stripComments(passportCss())
const PASSPORT_SOURCES = ['src/components/PassportPage.tsx', ...readdirSync(new URL('../src/components/passport/', import.meta.url)).filter((f) => f.endsWith('.tsx')).map((f) => `src/components/passport/${f}`)]
type Rule = { selector: string; body: string }
function flatRules(css: string): Rule[] {
  return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ selector: m[1].trim(), body: m[2] }))
}
const decl = (body: string, prop: string) => body.match(new RegExp(`(?:^|[;\\s])${prop}\\s*:\\s*([^;]+)`))?.[1].trim()
test('passport.css: exactly one @keyframes, press from scale(1.04) to scale(1)', () => {
  const css = cssCode()
  assert.equal((css.match(/@keyframes\b/g) ?? []).length, 1)
  assert.match(css, /@keyframes passport-stamp-press\s*\{\s*from\s*\{\s*transform:\s*scale\(1\.04\);\s*\}\s*to\s*\{\s*transform:\s*scale\(1\);\s*\}\s*\}/)
})
test('passport.css: one animation use, on the stamp, with var(--motion-tap) and var(--ease-race)', () => {
  const css = cssCode()
  const outside = css.replace(/@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[^{}]*\{[^{}]*\}\s*\}/, '')
  assert.equal((outside.match(/(?<![\w-])animation\s*:/g) ?? []).length, 1)
  assert.match(css, /\.passport-stamp\s*\{\s*animation:\s*passport-stamp-press var\(--motion-tap\) var\(--ease-race\) both;\s*animation-delay:\s*calc\(min\(var\(--stamp-index, 0\), 4\) \* 40ms\);\s*\}/)
  assert.equal((css.match(/animation-name|animation-iteration|animation-duration/g) ?? []).length, 0)
})
test('drawings: approved frame, tyres, rims and hubs (D48)', () => {
  const src = drawingSource()
  assert.match(src, /viewBox="0 0 320 130"/)
  assert.match(src, /maxWidth: '520px', margin: '0 auto'/)
  assert.match(src, /className="car-tyre"[^>]*cy=\{102\}[^>]*fill="var\(--color-ink\)" stroke="var\(--color-ink\)" strokeWidth=\{1\.5\}/)
  assert.match(src, /r=\{Math\.round\(r \* 0\.47\)\}/)
  assert.match(src, /r=\{2\} fill="var\(--color-ink\)"/)
  const css = cssCode()
  assert.match(css, /\[data-theme="night"\] \.car-tyre\s*\{\s*fill:\s*var\(--color-surface-alt\);\s*\}/)
})
test('drawings: each rendered drawing has its approved wheels, with rim radius round(0.47 x tyre radius)', () => {
  const expected: [() => unknown, [number, number][]][] = [
    [SaloonDrawing, [[76, 18], [244, 18]]], [SuvDrawing, [[74, 19], [240, 19]]],
    [HatchbackDrawing, [[88, 18], [236, 18]]], [PickupDrawing, [[74, 19], [246, 19]]],
  ]
  for (const [Comp, wheels] of expected) {
    const html = renderToStaticMarkup(createElement(Comp as never))
    const tyres = [...html.matchAll(/class="car-tyre" cx="(\d+)" cy="102" r="(\d+)"/g)].map((m) => [Number(m[1]), Number(m[2])])
    assert.deepEqual(tyres, wheels)
    for (const [cx, r] of wheels) assert.match(html, new RegExp(`cx="${cx}" cy="102" r="${Math.round(r * 0.47)}"`))
  }
})
test('passport.css: stamp border is not the brand colour; the per-record report link is a quiet text link', () => {
  const rules = flatRules(cssCode())
  const stamp = rules.find((r) => r.selector === '.passport-stamp' && /border:/.test(r.body))
  assert.ok(stamp, '.passport-stamp border rule is missing')
  assert.doesNotMatch(stamp.body, /--color-brand/)
  const entry = rules.find((r) => r.selector === '.passport-btn--entry')
  assert.ok(entry, '.passport-btn--entry rule is missing')
  assert.equal(decl(entry.body, 'color'), 'var(--color-muted)')
  assert.equal(decl(entry.body, 'border-color'), 'transparent')
  assert.doesNotMatch(entry.body, /min-height/, 'the 48px tap target comes from .passport-btn and must not be overridden')
})
test('passport.css: reduced motion sets animation: none for the stamp', () => {
  assert.match(cssCode(), /@media \(prefers-reduced-motion: reduce\)\s*\{\s*\.passport-stamp\s*\{\s*animation:\s*none;\s*\}\s*\}/)
})
test('passport.css: no hex colour, no transition, no @import or url(), no fixed height', () => {
  const css = cssCode()
  assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}\b/)
  assert.doesNotMatch(passportCss(), /transition/i)
  assert.doesNotMatch(css, /@import|url\(/)
  assert.doesNotMatch(css, /(?<![\w-])(height|max-height)\s*:/)
})
test('passport.css: buttons and links have a 48px minimum width and height', () => {
  const btn = flatRules(cssCode()).find((r) => r.selector === '.passport-btn')
  assert.ok(btn, '.passport-btn rule is missing')
  assert.equal(decl(btn.body, 'min-height'), '48px')
  assert.equal(decl(btn.body, 'min-width'), '48px')
})
test('passport.css: visible focus ring, 3px volt outline with a 2px dark offset', () => {
  const ring = flatRules(cssCode()).find((r) => r.selector.includes(':focus-visible'))
  assert.ok(ring, 'focus ring rule is missing')
  assert.equal(decl(ring.body, 'outline'), '3px solid var(--color-volt)')
  assert.equal(decl(ring.body, 'outline-offset'), '2px')
  assert.match(ring.body, /box-shadow:\s*0 0 0 2px var\(--color-on-volt\)/)
})
// Token values come from the :root and night blocks of src/styles/global.css (design-system §4).
function tokenTable(theme: 'day' | 'night'): Record<string, string> {
  const g = stripComments(read('src/styles/global.css'))
  const block = (re: RegExp) => g.match(re)?.[1] ?? ''
  const table: Record<string, string> = {}
  const add = (b: string) => { for (const m of b.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) table[m[1]] = m[2].trim() }
  add(block(/:root\s*\{([^}]*)\}/))
  if (theme === 'night') add(block(/\[data-theme="night"\]\s*\{([^}]*)\}/))
  return table
}
function resolveToken(name: string, t: Record<string, string>): string {
  let v = t[name]
  for (let i = 0; i < 5 && v && v.startsWith('var('); i++) v = t[v.slice(4, -1)]
  assert.ok(v && /^#[0-9A-Fa-f]{6}$/.test(v), `${name} does not resolve to a hex colour (${v})`)
  return v
}
function luminance(hex: string): number {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4))
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
}
function ratio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}
// Every text colour on the page, with the surface it sits on.
const TEXT_PAIRS: [string, string, string][] = [
  ['--color-ink', '--color-surface', 'header, hero, history entries'],
  ['--color-ink', '--color-bg', 'page text, bar label, spec values'],
  ['--color-ink', '--color-surface-alt', 'Verified_Stamp text, footer'],
  ['--color-muted', '--color-surface', 'hero labels, record reference, Corrected on'],
  ['--color-muted', '--color-bg', 'vehicle detail labels'],
  ['--color-bg', '--color-ink', 'solid button text'],
  ['--status-overdue-text', '--color-surface', 'Overdue state'],
  ['--status-due-text', '--color-surface', 'Due soon state'],
]
test('passport.css: every text colour used is covered by the contrast table', () => {
  const used = new Set([...cssCode().matchAll(/(?<![\w-])color\s*:\s*var\((--[\w-]+)\)/g)].map((m) => m[1]))
  const covered = new Set(TEXT_PAIRS.map((p) => p[0]))
  for (const u of used) assert.ok(covered.has(u), `${u} is used as a text colour but is not in the contrast table`)
})
for (const theme of ['day', 'night'] as const) {
  for (const [fg, bg, where] of TEXT_PAIRS) {
    test(`contrast ${theme}: ${fg} on ${bg} (${where}) is at least 4.5:1`, () => {
      const t = tokenTable(theme)
      const r = ratio(resolveToken(fg, t), resolveToken(bg, t))
      assert.ok(r >= 4.5, `${fg} on ${bg} in ${theme} is ${r.toFixed(2)}:1`)
    })
  }
}
test('global.css: the Night block does not override the fill tokens --status-overdue and --status-due', () => {
  const night = stripComments(read('src/styles/global.css')).match(/\[data-theme="night"\]\s*\{([^}]*)\}/)?.[1] ?? ''
  assert.ok(night.length > 0, 'Night block not found')
  for (const tok of ['--status-overdue', '--status-due']) {
    assert.doesNotMatch(night, new RegExp(`${tok}\\s*:`), `${tok} must not be set in the Night block`)
  }
})
test('global.css: --status-overdue-text and --status-due-text exist in :root and in the Night block', () => {
  const g = stripComments(read('src/styles/global.css'))
  const root = g.match(/:root\s*\{([^}]*)\}/)?.[1] ?? ''
  const night = g.match(/\[data-theme="night"\]\s*\{([^}]*)\}/)?.[1] ?? ''
  assert.match(root, /--status-overdue-text:\s*var\(--status-overdue\);/)
  assert.match(root, /--status-due-text:\s*var\(--status-due\);/)
  assert.match(night, /--status-overdue-text:\s*#F14F69;/)
  assert.match(night, /--status-due-text:\s*#E06600;/)
})
test('passport.css: Barlow Condensed rules always set a font size of 16px or more', () => {
  const t = tokenTable('day')
  const size = (v: string): number => {
    const tok = v.match(/^var\((--[\w-]+)\)$/)
    const raw = tok ? t[tok[1]] : v
    assert.ok(raw, `unknown size ${v}`)
    if (raw.endsWith('rem')) return parseFloat(raw) * 16
    if (raw.endsWith('px')) return parseFloat(raw)
    assert.fail(`size ${v} is not rem or px`)
  }
  let checked = 0
  for (const r of flatRules(cssCode())) {
    if (!/var\(--font-display\)/.test(decl(r.body, 'font-family') ?? '')) continue
    const fs = decl(r.body, 'font-size')
    assert.ok(fs, `${r.selector} uses Barlow Condensed without a font-size`)
    assert.ok(size(fs) >= 16, `${r.selector} sets ${fs}`)
    checked++
  }
  assert.ok(checked >= 5)
})
test('passport.css: dates and numbers use the data font', () => {
  const rules = flatRules(cssCode())
  for (const sel of ['.passport-num', '.passport-hero__number', '.passport-bar__label', '.passport-spec__value']) {
    const r = rules.find((x) => x.selector === sel)
    assert.ok(r, `${sel} is missing`)
    assert.match(decl(r.body, 'font-family') ?? '', /var\(--font-data\)/)
  }
})
test('passport page: critical assets (components, stylesheet, one drawing file) are under 100 KB', () => {
  const total = [...PASSPORT_SOURCES, CSS_FILE, DRAWING_FILE].reduce((n, f) => n + Buffer.byteLength(read(f), 'utf8'), 0)
  assert.ok(total < 100 * 1024, `${total} bytes`)
})
test('passport page: noindex and no-referrer meta tags are added while mounted and removed after', () => {
  const src = read('src/components/PassportPage.tsx')
  assert.match(src, /addMeta\('robots', 'noindex'\)/)
  assert.match(src, /addMeta\('referrer', 'no-referrer'\)/)
  assert.match(src, /document\.head\.appendChild\(el\)/)
  assert.match(src, /el\.remove\(\)/)
  assert.match(src, /useEffect/)
})
test('passport components: no web address other than wa.me, no img element, no external font or script', () => {
  for (const f of PASSPORT_SOURCES) {
    const src = read(f)
    for (const m of src.matchAll(/https?:\/\/[^\s'"`)]*/g)) assert.match(m[0], /^https:\/\/wa\.me\//, `${f}: ${m[0]}`)
    assert.doesNotMatch(src, /<img\b|<script\b|<link\b|<iframe\b|\bfetch\(/i, f)
  }
})
test('passport components: no word from the design system "Never use" list', () => {
  const NEVER = ['DRS', 'ERS', 'undercut', 'overcut', 'scrub', 'marbles', 'parc fermé', 'parc ferme']
  for (const f of [...PASSPORT_SOURCES, CSS_FILE]) {
    for (const w of NEVER) assert.doesNotMatch(read(f), new RegExp(`(?<![A-Za-z])${w}(?![A-Za-z])`, 'i'), `${f}: ${w}`)
  }
})

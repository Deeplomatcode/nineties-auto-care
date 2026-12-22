// CSS checks for the reply capture styles (reply-capture-ai task 24, Requirements 15.6 to 15.11).
// Reads the stylesheets as text. It cannot judge how the screen looks; the manual browser check does that.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const css = readFileSync(new URL('../src/styles/pitwall.css', import.meta.url), 'utf8')
const global = readFileSync(new URL('../src/styles/global.css', import.meta.url), 'utf8')
const stripped = css.replace(/\/\*[\s\S]*?\*\//g, '')

function rule(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const m = new RegExp(`(?:^|\\n|\\})\\s*${escaped}\\s*\\{([^}]*)\\}`).exec(stripped)
  assert.ok(m, `no rule found for ${selector}`)
  return m[1]
}

test('.pw-choice has a 48px minimum height and shows the selected state with more than colour', () => {
  assert.match(rule('.pw-choice'), /min-height:\s*48px/)
  assert.match(rule('.pw-choice--selected'), /border:\s*2px solid/)
})

test('every colour in pitwall.css is a var(--token), with no hex, rgb or named colour', () => {
  assert.doesNotMatch(stripped, /#[0-9a-fA-F]{3,8}\b/)
  assert.doesNotMatch(stripped, /\b(?:rgba?|hsla?)\(/)
  const colourProps = /(?:^|[;{\s])(?:background(?:-color)?|color|border(?:-[a-z]+)?-color|outline-color|fill|stroke|accent-color)\s*:\s*([^;}]+)/g
  for (const m of stripped.matchAll(colourProps)) {
    const v = m[1].trim()
    if (/^(transparent|inherit|currentColor|none)$/.test(v)) continue
    assert.match(v, /var\(--/, `colour value "${v}" is not a token`)
  }
  // Shorthands that carry a colour: border and outline.
  for (const m of stripped.matchAll(/(?:^|[;{\s])(?:border(?:-top|-bottom|-left|-right)?|outline)\s*:\s*([^;}]+)/g)) {
    const v = m[1].trim()
    if (v === '0' || v === 'none' || v.startsWith('var(--border')) continue
    assert.match(v, /var\(--/, `border/outline "${v}" has no token colour`)
  }
})

test('keyboard focus is visible on the choices and the void sheet title', () => {
  assert.match(global, /:focus-visible\s*\{[^}]*outline:\s*3px solid var\(--color-volt\)/)
  assert.match(stripped, /\.pw-choice:focus-within\s*\{[^}]*outline:\s*3px solid var\(--color-volt\)/)
  assert.match(stripped, /\.pw-choice:has\(:focus-visible\)\s*\{[^}]*outline:\s*3px solid var\(--color-volt\)/)
  assert.match(stripped, /\.reading-sheet__title:focus-visible\s*\{[^}]*3px solid var\(--color-volt\)/)
})

test('everything animated is switched off under prefers-reduced-motion', () => {
  const animated = [...stripped.matchAll(/^([^{}@]+)\{[^}]*\banimation:/gm)].map((m) => m[1].trim())
  assert.ok(animated.length > 0)
  const block = /@media \(prefers-reduced-motion: reduce\)\s*\{([\s\S]*?)\n\}/.exec(stripped)
  assert.ok(block, 'no reduced-motion rule')
  for (const sel of animated.flatMap((a) => a.split(','))) {
    assert.ok(block[1].includes(sel.trim()), `${sel.trim()} is animated but not in the reduced-motion rule`)
  }
  // The choice's background transition is covered by the global reduced-motion block.
  assert.match(global, /prefers-reduced-motion: reduce[\s\S]*transition-duration: 0\.01ms/)
})

test('new reply styles wrap text and avoid fixed widths that cause sideways scrolling', () => {
  assert.match(rule('.pw-choice__label'), /overflow-wrap:\s*anywhere/)
  assert.match(rule('.pw-why__word-list'), /flex-wrap:\s*wrap/)
  assert.match(rule('.reading-history__item'), /overflow-wrap:\s*anywhere/)
  const added = stripped.slice(stripped.indexOf('.pw-reply-sheet'))
  assert.doesNotMatch(added, /(?<![-\w])width:\s*\d+px/)
})

test('the three health figures sit in three columns on wider screens', () => {
  assert.match(stripped, /\.pw-health\s*\{\s*grid-template-columns:\s*repeat\(3,/)
})

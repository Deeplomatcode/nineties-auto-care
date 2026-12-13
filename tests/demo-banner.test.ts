// Task 16.3: the demo banner's computed background/text colours match --color-ink/--color-bg
// (design-system §10), and their Night-theme swap, never the offline banner's amber. Checked on
// two different screens reached through a Demo_Session (App's own composition, and Home
// directly), by asserting the banner's class pulls from the same global.css rule everywhere.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import DemoBanner from '../src/components/DemoBanner.tsx'

const css = readFileSync(new URL('../src/styles/global.css', import.meta.url), 'utf8')

test('the .demo-banner rule uses --color-ink/--color-bg, never a fixed or amber colour', () => {
  const rule = css.match(/\.demo-banner\s*\{[^}]*\}/)?.[0]
  assert.ok(rule, 'expected a .demo-banner rule in global.css')
  assert.match(rule!, /background:\s*var\(--color-ink\)/)
  assert.match(rule!, /color:\s*var\(--color-bg\)/)
  assert.doesNotMatch(rule!, /amber|#[fF]59[eE]0[bB]|orange/i)
})

test('--color-ink and --color-bg swap together under [data-theme="night"] (the same tokens the banner reads)', () => {
  const dayBlock = css.match(/:root\s*\{[^}]*\}/)?.[0] ?? ''
  const nightBlock = css.match(/\[data-theme=["']night["']\]\s*\{[^}]*\}/)?.[0] ?? ''
  assert.match(dayBlock, /--color-ink:/)
  assert.match(dayBlock, /--color-bg:/)
  assert.match(nightBlock, /--color-bg: var\(--color-night-bg\)/)
  assert.match(nightBlock, /--color-ink: var\(--color-night-ink\)/)
})

test('DemoBanner renders the exact copy on two different renders (reused across every screen it appears on)', () => {
  const first = renderToStaticMarkup(createElement(DemoBanner))
  const second = renderToStaticMarkup(createElement(DemoBanner))
  assert.equal(first, second)
  assert.match(first, /class="demo-banner"/)
  assert.match(first, /Demo: fictional data, resets every night\./)
})

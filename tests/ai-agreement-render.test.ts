// reply-capture-ai task 22.1: the third Workshop Health figure, "AI agreed with staff" (Requirements 9.6-9.11).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import WorkshopHealthStrip, { DEMO_FIGURES_NOTE } from '../src/components/WorkshopHealthStrip.tsx'
import type { AiAgreement } from '../src/lib/aiAgreement.ts'

const decode = (h: string) => h.replace(/&#x27;/g, "'").replace(/&amp;/g, '&').replace(/&quot;/g, '"')
const textOf = (h: string) => decode(h.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ')

function strip(agreement: AiAgreement, demo = false): string {
  return renderToStaticMarkup(createElement(WorkshopHealthStrip, {
    returnRate: { kind: 'rate', percent: 82, returned: 9, resolved: 11 },
    accuracy: { kind: 'within', percent: 6, count: 10 },
    agreement,
    demo,
  }))
}
const RATE: AiAgreement = { kind: 'rate', percent: 67, agreed: 2, compared: 3 }

test('shows "AI agreed with staff" as a whole-number percentage with the counts', () => {
  const text = textOf(strip(RATE))
  assert.match(text, /AI agreed with staff/)
  assert.match(text, /67% — 2 of 3 replies/)
})

test('under 3 compared replies it shows "Not enough replies yet" and no percentage for this figure', () => {
  const html = strip({ kind: 'not_enough' })
  assert.match(textOf(html), /AI agreed with staff Not enough replies yet/)
  assert.doesNotMatch(textOf(html), /\d+% — \d+ of \d+ replies/)
})

test('tapping the figure opens its one-line definition, linked by aria-controls', () => {
  const html = strip(RATE)
  assert.match(html, /aria-controls="pw-ai-agreement-definition"/)
  assert.match(html, /<p id="pw-ai-agreement-definition" class="pw-measure__definition" hidden="">Of the replies the AI sorted, how often staff chose the same category\.<\/p>/)
})

test('the demo note appears beside the third figure in a Demo_Session only', () => {
  const count = (h: string) => (textOf(h).match(new RegExp(DEMO_FIGURES_NOTE, 'g')) ?? []).length
  assert.equal(count(strip(RATE, true)), 3)
  assert.equal(count(strip(RATE, false)), 0)
  assert.match(strip(RATE, true), /id="pw-ai-agreement-definition"[^>]*>[^<]*<\/p><p class="pw-measure__demo">Figures from fictional demo data<\/p>/)
})

test('no trend arrow or trend wording on the figure', () => {
  for (const a of [RATE, { kind: 'not_enough' } as AiAgreement]) {
    assert.doesNotMatch(textOf(strip(a, true)), /[↑↓▲▼⬆⬇↗↘]|trend|up from|down from/i)
  }
})

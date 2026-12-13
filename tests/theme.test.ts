import { test } from 'node:test'
import assert from 'node:assert/strict'
import { applyTheme, readTheme, saveTheme, THEME_STORAGE_KEY } from '../src/theme.ts'

function fakeStorage() {
  const m = new Map<string, string>()
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) }
}
function fakeRoot() {
  const a = new Map<string, string>()
  return { a, setAttribute: (n: string, v: string) => void a.set(n, v), removeAttribute: (n: string) => void a.delete(n) }
}

test('theme defaults to day, night sets and day removes data-theme', () => {
  const s = fakeStorage(), r = fakeRoot()
  assert.equal(readTheme(s), 'day')
  applyTheme('night', r)
  assert.equal(r.a.get('data-theme'), 'night')
  applyTheme('day', r)
  assert.equal(r.a.has('data-theme'), false)
})

test('saved choice persists across reads', () => {
  const s = fakeStorage()
  saveTheme('night', s)
  assert.equal(s.getItem(THEME_STORAGE_KEY), 'night')
  assert.equal(readTheme(s), 'night')
  saveTheme('day', s)
  assert.equal(readTheme(s), 'day')
})

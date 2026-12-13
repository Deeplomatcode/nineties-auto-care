export type Theme = 'day' | 'night'

export const THEME_STORAGE_KEY = 'nac-theme'

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>
type RootLike = { setAttribute(n: string, v: string): void; removeAttribute(n: string): void }

/** Reads the saved choice. Daylight is the default (design-system §4). */
export function readTheme(storage?: StorageLike): Theme {
  try {
    const s = storage ?? window.localStorage
    return s.getItem(THEME_STORAGE_KEY) === 'night' ? 'night' : 'day'
  } catch {
    return 'day'
  }
}

/** Sets data-theme="night" on the root, or removes it for Daylight. */
export function applyTheme(theme: Theme, root?: RootLike): void {
  const r = root ?? document.documentElement
  if (theme === 'night') r.setAttribute('data-theme', 'night')
  else r.removeAttribute('data-theme')
}

/** Saves the choice. Storage failures (private mode) are ignored; the toggle still works for the session. */
export function saveTheme(theme: Theme, storage?: StorageLike): void {
  try {
    ;(storage ?? window.localStorage).setItem(THEME_STORAGE_KEY, theme)
  } catch {
    /* ignore */
  }
}

/** Call once before first render so there is no flash of the wrong theme. */
export function initTheme(): Theme {
  const t = readTheme()
  applyTheme(t)
  return t
}

import { useState } from 'react'
import { applyTheme, readTheme, saveTheme, type Theme } from '../theme'

export default function ThemeToggle() {
  const [theme, setTheme] = useState<Theme>(() => readTheme())
  const isNight = theme === 'night'

  function toggle() {
    const next: Theme = isNight ? 'day' : 'night'
    setTheme(next)
    applyTheme(next)
    saveTheme(next)
  }

  return (
    <button
      type="button"
      className="app-tap app-toggle"
      aria-pressed={isNight}
      onClick={toggle}
    >
      <svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        {isNight ? (
          <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
        ) : (
          <>
            <circle cx="12" cy="12" r="4" />
            <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41" />
          </>
        )}
      </svg>
      <span>{isNight ? 'Night' : 'Daylight'}</span>
    </button>
  )
}

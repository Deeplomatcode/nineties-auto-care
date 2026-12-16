import { useState } from 'react'
import ThemeToggle from './ThemeToggle'
import { signOutEverywhere } from '../session'

import { formatLagosHeaderDate } from '../lib/display'

// "Mon 15 Dec 2026", Africa/Lagos, from the shared date formatter (Spec 4a Requirement 20.3).
const dateText = formatLagosHeaderDate(new Date())

// `showSettings` is the single switch for the settings entry point. A later demo-session check
// only has to pass `showSettings={false}` (via Layout) to hide it.
export default function Header({
  workshopName = 'Your workshop',
  showSettings = true,
  signedIn = false,
}: {
  workshopName?: string
  showSettings?: boolean
  signedIn?: boolean
}) {
  const [signingOut, setSigningOut] = useState(false)
  return (
    <header className="app-header">
      <div className="app-header__id">
        <p className="app-header__name">{workshopName}</p>
        <p className="app-header__date">{dateText}</p>
      </div>
      <nav className="app-header__actions" aria-label="Header">
        <ThemeToggle />
        {signedIn ? (
        <button
          type="button"
          className="app-tap app-staff-sign-in"
          disabled={signingOut}
          onClick={async () => {
            setSigningOut(true)
            await signOutEverywhere()
            setSigningOut(false)
          }}
        >
          {signingOut ? 'Signing out…' : 'Sign out'}
        </button>
        ) : (
        <a className="app-tap app-staff-sign-in" href="#/sign-in">
          Staff sign in
        </a>
        )}
        {showSettings && (
        <a className="app-tap app-settings" href="#/settings" aria-label="Settings">
          <svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
            <circle cx="12" cy="12" r="3" />
          </svg>
        </a>
        )}
      </nav>
    </header>
  )
}

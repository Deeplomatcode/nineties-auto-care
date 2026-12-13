import { useState } from 'react'
import type { SessionUser } from '../auth'

export interface SignInViewProps {
  user: SessionUser | null
  loading?: boolean
  busy?: boolean
  error?: string | null
  onSignIn?: (email: string, password: string) => void
  onSignOut?: () => void
}

/** Presentational sign-in / signed-in screen. State and network calls live in SignInScreen. */
export function SignInView({ user, loading, busy, error, onSignIn, onSignOut }: SignInViewProps) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')

  if (loading) {
    return <p role="status" aria-live="polite">Checking your sign-in…</p>
  }

  if (user) {
    return (
      <section className="auth" aria-labelledby="auth-title">
        <h1 id="auth-title">You're signed in</h1>
        <p>Signed in as <strong>{user.email ?? user.name ?? 'your account'}</strong>.</p>
        <button type="button" className="app-tap auth-button" onClick={onSignOut} disabled={busy}>
          Sign out
        </button>
        {error && <p className="auth-error" role="alert">{error}</p>}
        <p><a className="auth-link" href="#/privacy">Privacy notice</a></p>
      </section>
    )
  }

  return (
    <section className="auth" aria-labelledby="auth-title">
      <h1 id="auth-title">Sign in</h1>
      <form
        className="auth-form"
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          onSignIn?.(email, password)
        }}
      >
        <div className="auth-field">
          <label htmlFor="auth-email">Email address</label>
          <input
            id="auth-email" name="email" type="email" autoComplete="email" inputMode="email"
            value={email} onChange={(e) => setEmail(e.target.value)}
            aria-describedby={error ? 'auth-error' : undefined}
          />
        </div>
        <div className="auth-field">
          <label htmlFor="auth-password">Password</label>
          <input
            id="auth-password" name="password" type="password" autoComplete="current-password"
            value={password} onChange={(e) => setPassword(e.target.value)}
          />
        </div>
        {error && <p id="auth-error" className="auth-error" role="alert">{error}</p>}
        <button type="submit" className="app-tap auth-button auth-button--primary" disabled={busy}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
      <p className="auth-note">
        By signing in you agree to how we handle customer information. Read the{' '}
        <a className="auth-link" href="#/privacy">Privacy notice</a>.
      </p>
    </section>
  )
}

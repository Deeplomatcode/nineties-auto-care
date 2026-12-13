import { useState } from 'react'
import type { SessionUser } from '../auth'
import { COUNTRY_RULES } from '../lib/normalisePhone'
import type { WorkshopDetails, WorkshopSettingsInput } from '../workshops'

export interface SettingsFeedback {
  error?: string | null
  success?: string | null
}

export interface SettingsViewProps {
  user: SessionUser | null
  loading?: boolean
  busy?: boolean
  password?: SettingsFeedback
  email?: SettingsFeedback
  onChangePassword?: (current: string, next: string, confirm: string) => void
  onChangeEmail?: (newEmail: string) => void
  /** Owner/manager only (also enforced by RLS server-side); never shown in a demo session. */
  canEditWorkshop?: boolean
  isDemoSession?: boolean
  workshop?: WorkshopDetails | null
  workshopFeedback?: SettingsFeedback
  onSaveWorkshop?: (input: WorkshopSettingsInput) => void
}

const COUNTRY_LABELS: Record<string, string> = { NG: 'Nigeria (NG)', GB: 'United Kingdom (GB)', US: 'United States (US)' }

function WorkshopSettingsSection({
  workshop,
  busy,
  feedback,
  onSave,
}: {
  workshop: WorkshopDetails
  busy?: boolean
  feedback?: SettingsFeedback
  onSave?: (input: WorkshopSettingsInput) => void
}) {
  const [name, setName] = useState(workshop.name)
  const [city, setCity] = useState(workshop.city ?? '')
  const [countryCode, setCountryCode] = useState(workshop.country_code)
  const [whatsappNumber, setWhatsappNumber] = useState(workshop.whatsapp_number ?? '')
  const countries = Object.keys(COUNTRY_RULES)
  const has = !!(feedback?.error || feedback?.success)

  return (
    <form
      className="auth-form auth-section"
      noValidate
      aria-labelledby="settings-workshop-title"
      onSubmit={(e) => {
        e.preventDefault()
        onSave?.({ name, city, countryCode, whatsappNumber })
      }}
    >
      <h2 id="settings-workshop-title" className="auth-h2">Workshop settings</h2>
      <div className="auth-field">
        <label htmlFor="settings-workshop-name">Workshop name</label>
        <input
          id="settings-workshop-name" name="name" type="text" autoComplete="organization"
          value={name} onChange={(e) => setName(e.target.value)}
        />
      </div>
      <div className="auth-field">
        <label htmlFor="settings-workshop-city">City</label>
        <input
          id="settings-workshop-city" name="city" type="text" autoComplete="address-level2"
          value={city} onChange={(e) => setCity(e.target.value)}
        />
      </div>
      <div className="auth-field">
        <label htmlFor="settings-workshop-country">Country</label>
        <select
          id="settings-workshop-country" name="countryCode" className="auth-select"
          value={countryCode} onChange={(e) => setCountryCode(e.target.value)}
        >
          {countries.map((c) => (
            <option key={c} value={c}>{COUNTRY_LABELS[c] ?? c}</option>
          ))}
        </select>
      </div>
      <div className="auth-field">
        <label htmlFor="settings-workshop-whatsapp">WhatsApp number</label>
        <input
          id="settings-workshop-whatsapp" name="whatsappNumber" type="tel" autoComplete="tel" inputMode="tel"
          value={whatsappNumber} onChange={(e) => setWhatsappNumber(e.target.value)}
          aria-describedby={has ? 'settings-workshop-feedback' : undefined}
        />
      </div>
      <Feedback id="settings-workshop-feedback" f={feedback} />
      <button type="submit" className="app-tap auth-button auth-button--primary" disabled={busy}>
        {busy ? 'Saving…' : 'Save workshop settings'}
      </button>
    </form>
  )
}

function Feedback({ id, f }: { id: string; f?: SettingsFeedback }) {
  if (f?.error) return <p id={id} className="auth-error" role="alert">{f.error}</p>
  if (f?.success) return <p id={id} className="auth-success" role="status">{f.success}</p>
  return null
}

/** Presentational account settings screen. State and network calls live in SettingsScreen. */
export function SettingsView({
  user, loading, busy, password, email, onChangePassword, onChangeEmail,
  canEditWorkshop = false, isDemoSession = false, workshop, workshopFeedback, onSaveWorkshop,
}: SettingsViewProps) {
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [confirm, setConfirm] = useState('')
  const [newEmail, setNewEmail] = useState('')

  if (loading) return <p role="status" aria-live="polite">Loading your settings…</p>

  if (!user) {
    return (
      <section className="auth" aria-labelledby="settings-title">
        <h1 id="settings-title">Account settings</h1>
        <p>Sign in to change your password or email address.</p>
        <p><a className="auth-link" href="#/sign-in">Go to sign in</a></p>
        <p><a className="auth-link" href="#/privacy">Privacy notice</a></p>
      </section>
    )
  }

  const pwHas = !!(password?.error || password?.success)
  const emHas = !!(email?.error || email?.success)

  return (
    <section className="auth" aria-labelledby="settings-title">
      <h1 id="settings-title">Account settings</h1>
      <p>Signed in as <strong>{user.email ?? user.name ?? 'your account'}</strong>.</p>

      {isDemoSession ? (
        <p>Account settings are not available in the live demo.</p>
      ) : (
        <>
          <form
            className="auth-form auth-section"
            noValidate
            aria-labelledby="settings-password-title"
            onSubmit={(e) => {
              e.preventDefault()
              onChangePassword?.(current, next, confirm)
            }}
          >
            <h2 id="settings-password-title" className="auth-h2">Change password</h2>
            <div className="auth-field">
              <label htmlFor="settings-current-password">Current password</label>
              <input
                id="settings-current-password" name="currentPassword" type="password" autoComplete="current-password"
                value={current} onChange={(e) => setCurrent(e.target.value)}
                aria-describedby={pwHas ? 'settings-password-feedback' : undefined}
              />
            </div>
            <div className="auth-field">
              <label htmlFor="settings-new-password">New password</label>
              <input
                id="settings-new-password" name="newPassword" type="password" autoComplete="new-password"
                value={next} onChange={(e) => setNext(e.target.value)}
              />
            </div>
            <div className="auth-field">
              <label htmlFor="settings-confirm-password">Confirm new password</label>
              <input
                id="settings-confirm-password" name="confirmPassword" type="password" autoComplete="new-password"
                value={confirm} onChange={(e) => setConfirm(e.target.value)}
              />
            </div>
            <Feedback id="settings-password-feedback" f={password} />
            <button type="submit" className="app-tap auth-button auth-button--primary" disabled={busy}>
              {busy ? 'Saving…' : 'Change password'}
            </button>
          </form>

          <form
            className="auth-form auth-section"
            noValidate
            aria-labelledby="settings-email-title"
            onSubmit={(e) => {
              e.preventDefault()
              onChangeEmail?.(newEmail)
            }}
          >
            <h2 id="settings-email-title" className="auth-h2">Change email address</h2>
            <p className="auth-note">We send a confirmation link to your current email. Your email changes after you open it.</p>
            <div className="auth-field">
              <label htmlFor="settings-new-email">New email address</label>
              <input
                id="settings-new-email" name="newEmail" type="email" autoComplete="email" inputMode="email"
                value={newEmail} onChange={(e) => setNewEmail(e.target.value)}
                aria-describedby={emHas ? 'settings-email-feedback' : undefined}
              />
            </div>
            <Feedback id="settings-email-feedback" f={email} />
            <button type="submit" className="app-tap auth-button auth-button--primary" disabled={busy}>
              {busy ? 'Saving…' : 'Change email'}
            </button>
          </form>

          {canEditWorkshop && workshop && (
            <WorkshopSettingsSection workshop={workshop} busy={busy} feedback={workshopFeedback} onSave={onSaveWorkshop} />
          )}
        </>
      )}

      <p><a className="auth-link" href="#/privacy">Privacy notice</a></p>
    </section>
  )
}

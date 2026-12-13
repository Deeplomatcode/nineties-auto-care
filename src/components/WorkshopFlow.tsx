import { useState } from 'react'
import type { WorkshopSummary } from '../workshops'

export interface SetupWorkshopViewProps {
  busy?: boolean
  error?: string | null
  onCreate?: (name: string, city: string) => void
}

/** First run for a user with no workshop. Calls create_workshop via the container. */
export function SetupWorkshopView({ busy, error, onCreate }: SetupWorkshopViewProps) {
  const [name, setName] = useState('')
  const [city, setCity] = useState('')
  return (
    <section className="auth" aria-labelledby="setup-title">
      <h1 id="setup-title">Set up your workshop</h1>
      <p>Tell us about your workshop. You can change this later.</p>
      <form
        className="auth-form"
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          onCreate?.(name, city)
        }}
      >
        <div className="auth-field">
          <label htmlFor="setup-name">Workshop name</label>
          <input
            id="setup-name" name="name" type="text" autoComplete="organization"
            value={name} onChange={(e) => setName(e.target.value)}
            aria-describedby={error ? 'setup-error' : undefined}
          />
        </div>
        <div className="auth-field">
          <label htmlFor="setup-city">City (optional)</label>
          <input
            id="setup-city" name="city" type="text" autoComplete="address-level2"
            value={city} onChange={(e) => setCity(e.target.value)}
          />
        </div>
        {error && <p id="setup-error" className="auth-error" role="alert">{error}</p>}
        <button type="submit" className="app-tap auth-button auth-button--primary" disabled={busy}>
          {busy ? 'Setting up…' : 'Set up workshop'}
        </button>
      </form>
    </section>
  )
}

export interface WorkshopPickerViewProps {
  workshops: WorkshopSummary[]
  onPick?: (workshop: WorkshopSummary) => void
}

/** Shown when the user belongs to more than one workshop. Only the chosen one is used. */
export function WorkshopPickerView({ workshops, onPick }: WorkshopPickerViewProps) {
  return (
    <section className="auth" aria-labelledby="picker-title">
      <h1 id="picker-title">Choose a workshop</h1>
      <p>You belong to more than one workshop. Which one do you want to work in now?</p>
      <ul className="auth-form" style={{ listStyle: 'none', padding: 0, margin: 0 }}>
        {workshops.map((w) => (
          <li key={w.id}>
            <button type="button" className="app-tap auth-button" onClick={() => onPick?.(w)}>
              {w.name}{w.city ? `, ${w.city}` : ''}
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}

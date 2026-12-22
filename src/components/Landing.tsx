import { useState, type ReactNode } from 'react'
import { getBackend } from '../backend'
import { tryTheLiveDemo } from '../demo'

export const HEADLINE = "Customers don't leave. They forget."
export const PROBLEM_LINE = 'Workshops lose customers because nobody remembers to call them back on time.'
export const REPO_URL = 'https://github.com/Deeplomatcode/nineties-auto-care'
export const FOOTER_LINE = 'Made for Lagos workshops. Designed for any workshop.'
export const AWS_LINE = 'Built on AWS Amplify, with Amazon Bedrock for AI reply sorting.'

type Status = 'overdue' | 'due' | 'contacted' | 'booked'

// Fictional, static sample rows (design-system §10 hero preview card).
export const HERO_ROWS: { rank: string; status: Status; label: string; who: string; reason: string }[] = [
  { rank: 'P1', status: 'overdue', label: 'Overdue', who: 'Grey saloon · DEM 101 AA', reason: 'Overdue by 12 days' },
  { rank: 'P2', status: 'due', label: 'Due soon', who: 'White pickup · DEM 204 BB', reason: 'Due in 5 days' },
  { rank: 'P3', status: 'contacted', label: 'Contacted', who: 'Black SUV · DEM 318 CC', reason: 'Message sent yesterday' },
  { rank: 'P4', status: 'booked', label: 'Booked', who: 'Red hatchback · DEM 427 DD', reason: 'Booked Thursday' },
]

export const STEPS: { label: string; text: string }[] = [
  { label: 'Remind', text: 'A reminder goes out before the service is due, by date or by mileage.' },
  { label: 'Reply', text: 'The customer answers in their own words.' },
  { label: 'AI understands', text: 'The reply is sorted: booking, question, later, or stop.' },
  { label: 'Action', text: 'Your team sees what to do next and does it.' },
  { label: 'Customer returns (or not)', text: 'You record whether the customer came back.' },
  { label: 'System learns', text: 'Future reminders and mileage estimates get more accurate.' },
]

export const COMPARISON: { without: string; with: string }[] = [
  { without: 'Reminders depend on memory', with: 'Reminders go out automatically, by date or mileage' },
  { without: 'Customer details sit in a notebook or WhatsApp chats', with: 'Every customer and vehicle is in one place' },
  { without: 'Replies get missed or forgotten', with: 'Replies are sorted so your team knows what to do' },
  { without: 'You only find out a customer left months later', with: 'You see who returned and who did not' },
  { without: 'Mechanics ask the office for service history', with: 'Mechanics see the vehicle history on their phone' },
]

const ICON_PATHS: Record<Status, ReactNode> = {
  overdue: (
    <>
      <path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z" />
      <line x1="4" x2="4" y1="22" y2="15" />
    </>
  ),
  due: (
    <>
      <circle cx="12" cy="12" r="10" />
      <polyline points="12 6 12 12 16 14" />
    </>
  ),
  contacted: (
    <>
      <path d="m22 2-7 20-4-9-9-4Z" />
      <path d="M22 2 11 13" />
    </>
  ),
  booked: <path d="M20 6 9 17l-5-5" />,
}

function StatusIcon({ status }: { status: Status }) {
  return (
    <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      {ICON_PATHS[status]}
    </svg>
  )
}

function HeroCard() {
  return (
    <div className="landing-hero-card" role="img" aria-label={`Sample of the reminders list: ${HERO_ROWS.map((r) => `${r.rank} ${r.label}, ${r.reason}`).join('; ')}.`}>
      <div className="landing-hero-card__inner">
        <p className="landing-card-title">Today's reminders</p>
        <ul className="landing-rows" aria-hidden="true">
          {HERO_ROWS.map((r) => (
            <li key={r.rank} className={`landing-row landing-row--${r.status}`}>
              <span className="landing-row__bar" />
              <span className="landing-row__rank">{r.rank}</span>
              <span className="landing-row__body">
                <span className="landing-row__who">{r.who}</span>
                <span className="landing-row__reason">{r.reason}</span>
              </span>
              <span className="landing-chip">
                <StatusIcon status={r.status} />
                {r.label}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}

export default function Landing() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function onTryTheLiveDemo() {
    setBusy(true)
    setError(null)
    // The password is a build-time constant (__DEMO_PASSWORD__, vite.config.ts, from
    // .secrets/demo-password), never shown to the visitor; no credential entry on this button.
    const r = await tryTheLiveDemo(getBackend(), __DEMO_PASSWORD__)
    setBusy(false)
    if (r.error) {
      setError(r.error)
      return
    }
    window.location.hash = '#/app'
  }

  return (
    <div className="landing">
      <section className="landing-hero" aria-labelledby="landing-title">
        <div className="landing-hero__text">
          <h1 id="landing-title" className="landing-title">{HEADLINE}</h1>
          <p className="landing-problem">{PROBLEM_LINE}</p>
          <div className="landing-actions">
            <button type="button" className="landing-btn landing-btn--primary" onClick={onTryTheLiveDemo} disabled={busy}>
              {busy ? 'Starting the demo…' : 'Try the live demo'}
            </button>
            <a className="landing-btn landing-btn--outline" href="#/passport-sample">Scan a sample passport</a>
          </div>
          {error && <p className="auth-error" role="alert">{error}</p>}
        </div>
        <HeroCard />
      </section>

      <section className="landing-section" aria-labelledby="loop-title">
        <h2 id="loop-title" className="landing-h2">How it works</h2>
        <ol className="landing-steps">
          {STEPS.map((s, i) => (
            <li key={s.label} className="landing-step">
              <span className="landing-step__num">{i + 1}</span>
              <span className="landing-step__label">{s.label}</span>
              <span className="landing-step__text">{s.text}</span>
            </li>
          ))}
        </ol>
      </section>

      <section className="landing-section" aria-labelledby="compare-title">
        <h2 id="compare-title" className="landing-h2">What changes</h2>
        <div className="landing-compare">
          <table>
            <thead>
              <tr>
                <th scope="col">Without Nineties Auto Care</th>
                <th scope="col">With Nineties Auto Care</th>
              </tr>
            </thead>
            <tbody>
              {COMPARISON.map((r) => (
                <tr key={r.without}>
                  <td>{r.without}</td>
                  <td>{r.with}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <p className="landing-aws">{AWS_LINE}</p>

      <footer className="landing-footer">
        <nav className="landing-footer__links" aria-label="Footer">
          <a href="#/privacy">Privacy notice</a>
          <a href={REPO_URL} rel="noopener noreferrer">Source code (GitHub)</a>
        </nav>
        <p className="landing-footer__line">{FOOTER_LINE}</p>
      </footer>
    </div>
  )
}

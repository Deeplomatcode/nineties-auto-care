import { useState, type ReactNode } from 'react'
import { getBackend } from '../backend'
import { DEMO_PASSPORT_TOKEN, tryTheLiveDemo } from '../demo'

import { HEADLINE, PROBLEM_LINE, SAFETY_LINE, STEPS } from '../lib/landingCopy'
import { buildReminderMessage } from '../lib/whatsappMessage'
import { formatPassportDate, formatServiceMileage, type HistoryEntry, type PassportView } from '../lib/passportModel'
import Hero from './passport/Hero'
import HistoryList from './passport/HistoryList'
export { HEADLINE, PROBLEM_LINE, SAFETY_LINE, STEPS }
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

// Fictional, static data for the two small previews under the buttons. Nothing is loaded from the
// network, and the dates are fixed so the sample never changes with the clock.
export const PREVIEW_WORKSHOP = 'Demo Workshop'
const PREVIEW_DUE_DATE = '2027-01-15'
export const PREVIEW_HERO: PassportView['hero'] = {
  kind: 'next_service',
  dateText: formatPassportDate(PREVIEW_DUE_DATE),
  mileageText: null,
  progress: { elapsedDays: 150, pct: 83, fill: 83, overdue: false, overdueDays: 0, label: '83% of interval' },
  state: 'due_soon',
  stateWord: 'Due soon',
}
export const PREVIEW_HISTORY: HistoryEntry[] = [
  {
    reference: 'A1B2C3D4',
    title: 'Oil and filter change',
    dateText: formatPassportDate('2026-07-15'),
    mileageText: formatServiceMileage(45200),
    correctedOnText: null,
  },
]
// Built with the same function the Pit Wall uses for the real message. "there" stands in for the
// customer's first name, so no name appears on this page.
export const PREVIEW_MESSAGE = buildReminderMessage({
  customerName: 'there',
  workshopName: PREVIEW_WORKSHOP,
  vehicleLabel: 'black SUV',
  plate: 'DEM 318 CC',
  serviceType: 'Oil and filter change',
  trigger: 'date',
  dueDate: PREVIEW_DUE_DATE,
  dueMileage: null,
  overdue: false,
})
export const COMPARISON: { without: string; with: string }[] = [
  { without: 'Reminders depend on memory', with: 'Your staff get a list of who to remind, by date or mileage' },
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

function Previews() {
  return (
    <div className="landing-previews">
      <figure className="landing-preview" aria-labelledby="landing-preview-passport">
        <figcaption id="landing-preview-passport" className="landing-preview__caption">What the customer sees: a sample service passport</figcaption>
        <div className="landing-preview__body">
          <Hero hero={PREVIEW_HERO} />
          <HistoryList entries={PREVIEW_HISTORY} workshopName={PREVIEW_WORKSHOP} reportHref={() => null} />
        </div>
      </figure>
      <figure className="landing-preview" aria-labelledby="landing-preview-message">
        <figcaption id="landing-preview-message" className="landing-preview__caption">What your staff send: a sample reminder</figcaption>
        <div className="landing-chat">
          <p className="landing-chat__bubble">{PREVIEW_MESSAGE}</p>
          {/* Looks like the Pit Wall's send button but is a sample only, so it is not a control. */}
          <span className="landing-chat__send" aria-hidden="true">Send on WhatsApp</span>
        </div>
      </figure>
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
          <p className="landing-safety">{SAFETY_LINE}</p>
          <div className="landing-actions">
            <button type="button" className="landing-btn landing-btn--primary" onClick={onTryTheLiveDemo} disabled={busy}>
              {busy ? 'Starting the demo…' : 'Try the live demo'}
            </button>
            <a className="landing-btn landing-btn--outline" href={`#/passport/${DEMO_PASSPORT_TOKEN}`}>Scan a sample passport</a>
          </div>
          {error && <p className="auth-error" role="alert">{error}</p>}
          <Previews />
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

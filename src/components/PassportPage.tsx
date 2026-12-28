// Public service passport page (service-passport task 12). It renders ONLY text returned by the
// loader plus its own labels, and shows no owner, price, VIN, full plate or technician detail.
// The loader is injected so the page can be tested without a backend. Task 8 (src/passport.ts)
// supplies the real one and Task 13 wires the page into the app.
import { useCallback, useEffect, useState } from 'react'
import { buildPassportView, type PassportData } from '../lib/passportModel'
import { contactLink, reportLink } from '../lib/passportLinks'
import ThemeToggle from './ThemeToggle'
import Hero from './passport/Hero'
import VehicleSpec from './passport/VehicleSpec'
import HistoryList from './passport/HistoryList'
import { ContactButton } from './passport/ReportButton'
import ReportButton from './passport/ReportButton'
export type PassportLoadResult =
  | { kind: 'ok'; data: PassportData }
  | { kind: 'invalid' }
  | { kind: 'network' }
export type PassportLoader = (token: string) => Promise<PassportLoadResult>
export type PassportState = { kind: 'loading' } | PassportLoadResult
export const FOOTER_TEXT = "This passport shows the workshop's own records only. No owner contact details or prices are published."
export const LOADING_TEXT = 'Loading passport…'
export const NETWORK_ERROR_TEXT = "We couldn't load this passport. Check your network and try again."
export const INVALID_HEADING = 'This passport link is no longer valid'
export const INVALID_TEXT = 'Please ask the workshop for the current QR code.'
export const NO_WHATSAPP_TEXT = 'This workshop has not added a WhatsApp number yet.'
export const PAGE_TITLE = 'Service passport'
/** Used until the real loader is passed in: the page then shows its network-error state. */
export const unwiredLoader: PassportLoader = async () => ({ kind: 'network' })
function Footer({ lastUpdated }: { lastUpdated?: string }) {
  return (
    <footer className="passport-footer">
      <p className="passport-footer__text">{FOOTER_TEXT}</p>
      {lastUpdated ? <p className="passport-footer__updated">{`Last updated ${lastUpdated}`}</p> : null}
    </footer>
  )
}
function Shell({ name, lastUpdated, children }: { name: string; lastUpdated?: string; children: React.ReactNode }) {
  return (
    <div className="passport">
      <header className="passport-header">
        <p className="passport-header__name">{name || PAGE_TITLE}</p>
        <ThemeToggle />
      </header>
      <main className="passport-main">{children}</main>
      <Footer lastUpdated={lastUpdated} />
    </div>
  )
}
/** The page for one state. Pure: the same state and clock always give the same markup. */
export function PassportPageView({ state, now, onRetry }: { state: PassportState; now: Date; onRetry?: () => void }) {
  if (state.kind === 'loading') {
    return (
      <Shell name="">
        <h1 className="passport-h1">{PAGE_TITLE}</h1>
        <p className="passport-status" role="status">{LOADING_TEXT}</p>
      </Shell>
    )
  }
  if (state.kind === 'network') {
    return (
      <Shell name="">
        <h1 className="passport-h1">{PAGE_TITLE}</h1>
        <p className="passport-status" role="alert">{NETWORK_ERROR_TEXT}</p>
        <button type="button" className="passport-btn passport-btn--solid" onClick={onRetry}>Try again</button>
      </Shell>
    )
  }
  if (state.kind === 'invalid') {
    return (
      <Shell name="">
        <h1 className="passport-h1">{INVALID_HEADING}</h1>
        <p className="passport-status">{INVALID_TEXT}</p>
      </Shell>
    )
  }
  const data = state.data
  const view = buildPassportView(data, now)
  const vehicle = { make: data.make, model: data.model, year: data.year, masked_plate: data.masked_plate }
  const contactHref = contactLink(data.workshop_whatsapp, vehicle)
  const hasNumber = contactHref !== null
  return (
    <Shell name={view.workshopName} lastUpdated={view.lastUpdatedText}>
      <h1 className="passport-h1">{PAGE_TITLE}</h1>
      <Hero hero={view.hero} />
      <VehicleSpec vehicle={view.vehicle} drawing={view.drawing} />
      <HistoryList
        entries={view.history}
        workshopName={view.workshopName}
        reportHref={(ref) => (hasNumber ? reportLink(data.workshop_whatsapp, vehicle, ref) : null)}
      />
      <section className="passport-actions" aria-label="Contact the workshop">
        {hasNumber ? (
          <>
            <ContactButton href={contactHref} />
            <ReportButton href={reportLink(data.workshop_whatsapp, vehicle) ?? contactHref} />
          </>
        ) : (
          <p className="passport-status">{NO_WHATSAPP_TEXT}</p>
        )}
      </section>
    </Shell>
  )
}
/** Adds a meta tag to the head while the page is mounted; returns the remover. */
function addMeta(name: string, content: string): () => void {
  const el = document.createElement('meta')
  el.setAttribute('name', name)
  el.setAttribute('content', content)
  document.head.appendChild(el)
  return () => el.remove()
}
export default function PassportPage({
  token,
  loader = unwiredLoader,
  now,
}: {
  token: string
  loader?: PassportLoader
  now?: Date
}) {
  const [state, setState] = useState<PassportState>({ kind: 'loading' })
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const removeRobots = addMeta('robots', 'noindex')
    const removeReferrer = addMeta('referrer', 'no-referrer')
    return () => {
      removeRobots()
      removeReferrer()
    }
  }, [])
  useEffect(() => {
    let cancelled = false
    setState({ kind: 'loading' })
    loader(token)
      .then((r) => { if (!cancelled) setState(r) })
      .catch(() => { if (!cancelled) setState({ kind: 'network' }) })
    return () => { cancelled = true }
  }, [token, loader, attempt])
  const retry = useCallback(() => setAttempt((n) => n + 1), [])
  return <PassportPageView state={state} now={now ?? new Date()} onRetry={retry} />
}

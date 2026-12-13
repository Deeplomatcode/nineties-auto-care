// design-system.md §10: shown across every screen reached from "Try the live demo", including
// the sample passport. background: var(--color-ink); color: var(--color-bg) — the two tokens
// swap together under [data-theme="night"], so the banner is always dark-on-light in Daylight
// and light-on-dark in Night, and never the amber the offline banner (§5) uses (amber only ever
// means a connection problem, never "this is a demo").
export default function DemoBanner() {
  return (
    <p className="demo-banner" role="status">
      Demo: fictional data, resets every night.
    </p>
  )
}

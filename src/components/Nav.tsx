import type { WorkshopRole } from '../workshops'

export interface NavLink {
  href: string
  label: string
}

/**
 * Signed-in nav by role (owner/manager/service_adviser see "Today" and "Customers"; a mechanic
 * sees "Vehicles", their own screen, instead). "Settings" is common to every role; the screen
 * itself gates what is inside it by role and demo session, so it is never excluded here on role
 * grounds — only `showSettings` (a later demo-session check) can drop it.
 */
export function navLinksFor(role: WorkshopRole | null, showSettings: boolean): NavLink[] {
  const settings: NavLink = { href: '#/settings', label: 'Settings' }
  const links: NavLink[] =
    role === 'mechanic'
      ? [{ href: '#/mechanic', label: 'Vehicles' }]
      : [
          { href: '#/app', label: 'Today' },
          { href: '#/customers', label: 'Customers' },
          { href: '#/import', label: 'Import' },
        ]
  return showSettings ? [...links, settings] : links
}

/** The second, thin row under the 56px header: signed-in navigation by role. Not shown at all
 * when signed out (Nav itself is not rendered then). */
export default function Nav({ role, showSettings = true }: { role: WorkshopRole | null; showSettings?: boolean }) {
  const links = navLinksFor(role, showSettings)
  return (
    <nav className="app-nav" aria-label="Main">
      {links.map((l) => (
        <a key={l.href} className="app-tap app-nav-link" href={l.href}>
          {l.label}
        </a>
      ))}
    </nav>
  )
}

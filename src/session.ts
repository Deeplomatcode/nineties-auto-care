// A small shared "who is signed in, and in which workshop" store, resolved once at app start-up
// (see `resolveSession`, called from App before the first route renders) so every route and the
// header read the same values, instead of each screen resolving its own copy on mount.
import { getCurrentUser, signOutUser, type SessionUser } from './auth'
import { getBackend } from './backend'
import {
  clearChosenWorkshopId,
  decideWorkshopStep,
  getMyRole,
  listMyWorkshops,
  setChosenWorkshopId,
  type WorkshopRole,
  type WorkshopSummary,
} from './workshops'

// The email that identifies a Demo_Session, regardless of how the visitor got there (the
// landing page's "Try the live demo" button, or a reload while already signed in as this user).
// Checking the signed-in user's own email, not a separate flag set only at sign-in time, means
// isDemoSession is correct immediately on a cold load/reload too, the same way the rest of the
// session store is resolved once at app start-up (resolveSession).
export const DEMO_USER_EMAIL = 'demo@example.com'

let currentUser: SessionUser | null = null
let currentWorkshop: WorkshopSummary | null = null
let currentRole: WorkshopRole | null = null
/** True until `resolveSession` finishes its first run. Routes that need to know "signed in or
 * not" (the route guard, the landing-page redirect) must wait for this, or they will wrongly
 * treat a signed-in user as signed out for one render. */
let resolved = false
const listeners = new Set<() => void>()

function notify(): void {
  for (const l of listeners) l()
}

export function getSessionUser(): SessionUser | null {
  return currentUser
}

export function setSessionUser(user: SessionUser | null): void {
  if (currentUser === user) return
  currentUser = user
  notify()
}

export function getSessionWorkshop(): WorkshopSummary | null {
  return currentWorkshop
}

/** The signed-in workshop's own country, for phone normalisation and display formatting
 * (toLocalPhoneFormat, currencySymbolFor). Defaults to 'NG' only when no workshop is known yet
 * (e.g. mid-setup); every real screen that uses this reads it after a workshop is chosen. */
export function getSessionCountryCode(): string {
  return currentWorkshop?.country_code ?? 'NG'
}

export function getSessionRole(): WorkshopRole | null {
  return currentRole
}

/**
 * True while the signed-in user is the Demo_User (Open proposal 2, design.md), regardless of how
 * they got there. The single source of truth every screen and Nav checks to hide account
 * settings and Setup_Workshop_Flow (Requirement 3.8) and to show the demo banner (Requirement
 * 3.5) — never a separate per-screen check.
 */
export function isDemoSession(): boolean {
  return currentUser?.email === DEMO_USER_EMAIL
}

/** Set together: the chosen workshop and the signed-in user's role in it. Both clear on sign-out. */
export function setSessionWorkshop(workshop: WorkshopSummary | null, role: WorkshopRole | null): void {
  if (currentWorkshop === workshop && currentRole === role) return
  currentWorkshop = workshop
  currentRole = role
  notify()
}

export function isSessionResolved(): boolean {
  return resolved
}

export function subscribeSession(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/**
 * Resolves the session once: who is signed in (if anyone), and, if they already have exactly one
 * workshop or had previously picked one, which workshop and role. Called once from App before the
 * first route renders. A user who still needs Setup_Workshop_Flow or the Workshop_Picker (zero or
 * several workshops, no prior pick) is left signed in with no workshop; SignInScreen resolves that
 * part interactively when they are on #/sign-in, the only place those two screens render.
 */
export async function resolveSession(): Promise<void> {
  try {
    const u = await getCurrentUser(getBackend())
    setSessionUser(u)
    if (u) {
      const r = await listMyWorkshops(getBackend())
      if (!r.error) {
        const step = decideWorkshopStep(r.workshops)
        if (step.step === 'ready') {
          setChosenWorkshopId(step.workshop.id)
          const role = await getMyRole(getBackend(), step.workshop.id, u.id)
          setSessionWorkshop(step.workshop, role)
        }
      }
    }
  } catch {
    setSessionUser(null)
  } finally {
    resolved = true
    notify()
  }
}

// ---- Where to send a signed-out visitor back to, after they sign in ----

const RETURN_TO_KEY = 'nac.returnTo'

/** Remembers the route a signed-out visitor was turned away from, so sign-in can send them back. */
export function setReturnTo(hash: string): void {
  try {
    sessionStorage.setItem(RETURN_TO_KEY, hash)
  } catch {
    // sessionStorage unavailable (e.g. private mode): fall through to the default destination.
  }
}

/** Reads and clears the remembered route; null if none was set. */
export function takeReturnTo(): string | null {
  try {
    const v = sessionStorage.getItem(RETURN_TO_KEY)
    sessionStorage.removeItem(RETURN_TO_KEY)
    return v
  } catch {
    return null
  }
}

/**
 * Signs out from wherever the user is (e.g. the header's own "Sign out" button, not only the
 * sign-in screen's), clears this store, clears the chosen workshop, and sends them home.
 */
export async function signOutEverywhere(): Promise<void> {
  await signOutUser(getBackend())
  setSessionUser(null)
  setSessionWorkshop(null, null)
  clearChosenWorkshopId()
  if (window.location.hash !== '#/') window.location.hash = '#/'
}

import { useEffect, useState, useSyncExternalStore } from 'react'
import Layout from './components/Layout'
import Landing from './components/Landing'
import Privacy from './components/Privacy'
import SignInScreen from './components/SignInScreen'
import SettingsScreen from './components/SettingsScreen'
import Home from './components/Home'
import CustomersScreen from './components/CustomersScreen'
import CustomerDetailScreen from './components/CustomerDetailScreen'
import MechanicScreen from './components/MechanicScreen'
import ImportScreen from './components/ImportScreen'
import DemoBanner from './components/DemoBanner'
import { customerIdFromHash, isSignedInOnlyRoute, resolveRoute, roleRedirect } from './route'
import {
  getSessionRole,
  getSessionUser,
  getSessionWorkshop,
  isDemoSession,
  resolveSession,
  setReturnTo,
  subscribeSession,
} from './session'

function subscribe(cb: () => void) {
  window.addEventListener('hashchange', cb)
  return () => window.removeEventListener('hashchange', cb)
}
const getHash = () => window.location.hash

export function PassportPlaceholder() {
  return (
    <>
      <h1>Vehicle passport</h1>
      <p>The vehicle passport page is coming soon.</p>
      <p><a href="#/">Back to the home page</a></p>
    </>
  )
}

export function NotFound() {
  return (
    <>
      <h1>We couldn't find that page</h1>
      <p><a href="#/">Back to the home page</a></p>
    </>
  )
}

export default function App() {
  const hash = useSyncExternalStore(subscribe, getHash)
  const route = resolveRoute(hash)
  const signedIn = useSyncExternalStore(subscribeSession, getSessionUser) !== null
  const workshop = useSyncExternalStore(subscribeSession, getSessionWorkshop)
  const role = useSyncExternalStore(subscribeSession, getSessionRole)
  const demoSession = useSyncExternalStore(subscribeSession, isDemoSession)

  // Resolved once at start-up, before the first real route renders: every route and the header
  // read the same session store afterward, instead of each screen resolving its own copy on
  // mount (which left #/, #/settings and #/app all stale on a cold load or a reload).
  const [sessionReady, setSessionReady] = useState(false)
  useEffect(() => {
    let live = true
    resolveSession().then(() => live && setSessionReady(true))
    return () => {
      live = false
    }
  }, [])

  // A signed-in user with a chosen workshop never sees the landing page: #/ sends them straight
  // to their signed-in home instead of the public marketing page.
  useEffect(() => {
    if (!sessionReady) return
    if (route === 'landing' && signedIn && workshop) window.location.hash = '#/app'
  }, [sessionReady, route, signedIn, workshop])

  // Spec 4a: a mechanic who opens #/app goes to #/mechanic (Requirement 14.1).
  useEffect(() => {
    if (!sessionReady) return
    const target = roleRedirect(route, role)
    if (target) window.location.hash = target
  }, [sessionReady, route, role])
  // Route guard: a signed-out visitor is sent to #/sign-in, remembering where they were headed so
  // sign-in can return them there afterward.
  useEffect(() => {
    if (!sessionReady) return
    if (isSignedInOnlyRoute(route) && !signedIn) {
      setReturnTo(window.location.hash || '#/')
      window.location.hash = '#/sign-in'
    }
  }, [sessionReady, route, signedIn])

  if (!sessionReady) {
    return (
      <Layout signedIn={false}>
        <p role="status" aria-live="polite">Loading…</p>
      </Layout>
    )
  }

  // While the guard's redirect for a signed-out visitor is in flight (the hash change above has
  // not re-rendered yet), render nothing for the guarded route rather than the real screen for an
  // instant.
  if (isSignedInOnlyRoute(route) && !signedIn) {
    return <Layout signedIn={false} />
  }

  return (
    <Layout signedIn={signedIn} workshopName={workshop?.name} role={role}>
      {demoSession && <DemoBanner />}
      {route === 'landing' && (!signedIn || !workshop) && <Landing />}
      {route === 'passport-sample' && <PassportPlaceholder />}
      {route === 'privacy' && <Privacy />}
      {route === 'sign-in' && <SignInScreen />}
      {route === 'settings' && <SettingsScreen />}
      {route === 'app' && !roleRedirect(route, role) && <Home />}
      {route === 'customers' && <CustomersScreen />}
      {route === 'customer-detail' && customerIdFromHash(hash) && (
        <CustomerDetailScreen customerId={customerIdFromHash(hash)!} />
      )}
      {route === 'mechanic' && <MechanicScreen />}
      {route === 'import' && <ImportScreen />}
      {route === 'not-found' && <NotFound />}
    </Layout>
  )
}

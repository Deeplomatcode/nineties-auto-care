import { useState } from 'react'
import { signInWithEmail, signOutUser, type SessionUser } from '../auth'
import { getBackend } from '../backend'
import {
  getSessionUser,
  getSessionWorkshop,
  isDemoSession,
  setSessionUser,
  setSessionWorkshop,
  takeReturnTo,
} from '../session'
import {
  clearChosenWorkshopId,
  createFirstWorkshop,
  decideWorkshopStep,
  getMyRole,
  listMyWorkshops,
  setChosenWorkshopId,
  type WorkshopStep,
  type WorkshopSummary,
} from '../workshops'
import { SignInView } from './SignIn'
import { SetupWorkshopView, WorkshopPickerView } from './WorkshopFlow'

/** Where a just-signed-in user with a chosen workshop goes: back to where they were turned away
 * from (the route guard's `setReturnTo`), or #/app by default. Never back to #/sign-in itself. */
function goAfterSignIn(): void {
  const back = takeReturnTo()
  const dest = back && back !== '#/sign-in' ? back : '#/app'
  if (window.location.hash !== dest) window.location.hash = dest
}

/**
 * Container: by the time this renders, App's start-up `resolveSession()` has already resolved
 * whether anyone is signed in (its own loading state covers that wait), so this reads the shared
 * session store for its initial values instead of resolving its own copy. It still owns
 * sign-in/sign-out and, for a user with zero or several workshops, Setup_Workshop_Flow and the
 * Workshop_Picker (the only two places that need interactive input App's start-up pass can't give).
 */
export default function SignInScreen() {
  const [user, setUser] = useState<SessionUser | null>(getSessionUser())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [step, setStep] = useState<WorkshopStep | null>(getSessionWorkshop() ? { step: 'ready', workshop: getSessionWorkshop()! } : null)
  const [stepError, setStepError] = useState<string | null>(null)

  async function enterWorkshop(workshop: WorkshopSummary, userId: string): Promise<void> {
    setChosenWorkshopId(workshop.id)
    const role = await getMyRole(getBackend(), workshop.id, userId)
    setSessionWorkshop(workshop, role)
    setStep({ step: 'ready', workshop })
    goAfterSignIn()
  }

  async function resolveStep(userId: string): Promise<void> {
    const r = await listMyWorkshops(getBackend())
    if (r.error) {
      setStepError(r.error)
      setStep(null)
      return
    }
    setStepError(null)
    // design.md, Open proposal 2 (b): Setup_Workshop_Flow (and create_workshop) is skipped for a
    // Demo_Session regardless of membership count. The Demo_User belongs to exactly one
    // workshop (Demo Workshop) by design, so this only matters if a future gap ever let the
    // Demo_User end up with zero or several workshops; even then, this never shows setup.
    if (isDemoSession() && r.workshops.length !== 1) {
      setStepError('This demo account is not set up correctly. Please refresh and try again.')
      setStep(null)
      return
    }
    const next = decideWorkshopStep(r.workshops)
    if (next.step === 'ready') {
      await enterWorkshop(next.workshop, userId)
      return
    }
    setStep(next)
  }

  // A signed-in user who already has a chosen workshop (App's start-up resolution found one)
  // goes straight to their destination; no second resolution here.
  if (user && step?.step === 'ready') {
    goAfterSignIn()
  }

  if (user && step?.step === 'setup') {
    return (
      <SetupWorkshopView
        busy={busy}
        error={stepError}
        onCreate={async (name, city) => {
          setBusy(true)
          setStepError(null)
          const r = await createFirstWorkshop(getBackend(), name, city)
          if (r.workshop && user) {
            await enterWorkshop(r.workshop, user.id)
          } else {
            setStepError(r.error)
          }
          setBusy(false)
        }}
      />
    )
  }

  if (user && step?.step === 'pick') {
    return (
      <WorkshopPickerView
        workshops={step.workshops}
        onPick={(w: WorkshopSummary) => {
          if (user) void enterWorkshop(w, user.id)
        }}
      />
    )
  }

  return (
    <SignInView
      user={user}
      busy={busy}
      error={error ?? stepError}
      onSignIn={async (email, password) => {
        setBusy(true)
        setError(null)
        const r = await signInWithEmail(getBackend(), email, password)
        setUser(r.user)
        setSessionUser(r.user)
        setError(r.error)
        if (r.user) await resolveStep(r.user.id)
        setBusy(false)
      }}
      onSignOut={async () => {
        setBusy(true)
        setError(null)
        const r = await signOutUser(getBackend())
        if (!r.error) {
          setUser(null)
          setSessionUser(null)
          setSessionWorkshop(null, null)
          setStep(null)
          clearChosenWorkshopId()
        }
        setError(r.error)
        setBusy(false)
      }}
    />
  )
}

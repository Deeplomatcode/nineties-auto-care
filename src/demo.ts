// "Try the live demo" sign-in logic, pulled out of Landing.tsx so it can be tested against the
// Local_Stack without needing the Vite-only __DEMO_PASSWORD__ build-time global (the password is
// passed in as a plain parameter here; Landing.tsx is the only caller that reads the global).
import type { createClient } from '@aws-amplifygen3/backend-client-js'
import { signInWithEmail } from './auth'
import { setSessionUser, setSessionWorkshop } from './session'
import { decideWorkshopStep, getMyRole, listMyWorkshops, setChosenWorkshopId, type WorkshopRole, type WorkshopSummary } from './workshops'

/** Fictional, public by design: the Demo_Token of the demo vehicle's passport (32 lowercase hex).
 * Must equal the token in the passport migrations (reissue_vehicle_passport / reset_demo_workshop_passport). */
export const DEMO_PASSPORT_TOKEN = 'de0de0de0de0de0de0de0de0de0de0de'
export const DEMO_EMAIL = 'demo@example.com'

export interface TryLiveDemoResult {
  workshop: WorkshopSummary | null
  role: WorkshopRole | null
  error: string | null
}

/**
 * Signs in as the Demo_User with the given password (the build-time constant in real use),
 * resolves their one workshop (the Demo_User always belongs to exactly one, Demo Workshop, by
 * design), and sets the shared session store exactly as a normal sign-in would. No credential
 * entry is ever shown to the visitor; the password never appears in this function's own code.
 */
export async function tryTheLiveDemo(
  client: Pick<ReturnType<typeof createClient>, 'auth' | 'from' | 'rpc'>,
  password: string,
): Promise<TryLiveDemoResult> {
  const signIn = await signInWithEmail(client, DEMO_EMAIL, password)
  if (!signIn.user) return { workshop: null, role: null, error: signIn.error ?? "We couldn't start the demo. Please try again." }
  setSessionUser(signIn.user)

  const workshops = await listMyWorkshops(client)
  if (workshops.error) return { workshop: null, role: null, error: workshops.error }

  const step = decideWorkshopStep(workshops.workshops)
  if (step.step !== 'ready') {
    // The Demo_User always belongs to exactly one workshop by design; this should not happen.
    return { workshop: null, role: null, error: 'The demo is not set up correctly right now. Please try again shortly.' }
  }

  setChosenWorkshopId(step.workshop.id)
  const role = await getMyRole(client, step.workshop.id, signIn.user.id)
  setSessionWorkshop(step.workshop, role)
  return { workshop: step.workshop, role, error: null }
}

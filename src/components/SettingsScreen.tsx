import { useEffect, useState } from 'react'
import { changePasswordForUser, getCurrentUser, requestEmailChange, type SessionUser } from '../auth'
import { getBackend } from '../backend'
import { getChosenWorkshopId } from '../workshops'
import {
  canEditWorkshopSettings,
  getMyRole,
  getWorkshopDetails,
  updateWorkshopSettings,
  type WorkshopDetails,
  type WorkshopRole,
} from '../workshops'
import { isDemoSession as isDemoSessionNow } from '../session'
import { SettingsView, type SettingsFeedback } from './Settings'

export interface SettingsScreenProps {
  /** Hides every account-settings control and Workshop_Settings entirely in a demo session,
   * regardless of the Demo_User's role (design.md, Open proposal 2 (b)). Defaults to the real,
   * single-source-of-truth session check; a caller can still override it (used by tests). */
  isDemoSession?: boolean
}

/** Container: reads the session on load, then handles change-password, change-email and (for owner/manager) workshop settings. */
export default function SettingsScreen({ isDemoSession = isDemoSessionNow() }: SettingsScreenProps) {
  const [user, setUser] = useState<SessionUser | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [password, setPassword] = useState<SettingsFeedback>({})
  const [email, setEmail] = useState<SettingsFeedback>({})
  const [role, setRole] = useState<WorkshopRole | null>(null)
  const [workshop, setWorkshop] = useState<WorkshopDetails | null>(null)
  const [workshopFeedback, setWorkshopFeedback] = useState<SettingsFeedback>({})

  useEffect(() => {
    let live = true
    getCurrentUser(getBackend())
      .then(async (u) => {
        if (!live) return
        setUser(u)
        const workshopId = getChosenWorkshopId()
        if (u && workshopId && !isDemoSession) {
          const r = await getMyRole(getBackend(), workshopId, u.id)
          if (!live) return
          setRole(r)
          if (canEditWorkshopSettings(r)) {
            const w = await getWorkshopDetails(getBackend(), workshopId)
            if (live && w.workshop) setWorkshop(w.workshop)
          }
        }
      })
      .catch(() => live && setUser(null))
      .finally(() => live && setLoading(false))
    return () => {
      live = false
    }
  }, [isDemoSession])

  return (
    <SettingsView
      user={user}
      loading={loading}
      busy={busy}
      password={password}
      email={email}
      canEditWorkshop={canEditWorkshopSettings(role)}
      isDemoSession={isDemoSession}
      workshop={workshop}
      workshopFeedback={workshopFeedback}
      onChangePassword={async (current, next, confirm) => {
        setBusy(true)
        setPassword({})
        const r = await changePasswordForUser(getBackend(), current, next, confirm)
        setPassword(r.error ? { error: r.error } : { success: 'Your password has been changed.' })
        setBusy(false)
      }}
      onChangeEmail={async (newEmail) => {
        setBusy(true)
        setEmail({})
        const r = await requestEmailChange(getBackend(), newEmail, user?.email)
        setEmail(
          r.error
            ? { error: r.error }
            : { success: 'Check your current email for a confirmation link. Your email changes after you open it.' },
        )
        setBusy(false)
      }}
      onSaveWorkshop={async (input) => {
        if (!workshop) return
        setBusy(true)
        setWorkshopFeedback({})
        const r = await updateWorkshopSettings(getBackend(), workshop.id, input)
        if (r.workshop) {
          setWorkshop(r.workshop)
          setWorkshopFeedback({ success: 'Workshop settings saved.' })
        } else {
          setWorkshopFeedback({ error: r.error })
        }
        setBusy(false)
      }}
    />
  )
}

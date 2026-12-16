// Offline banner (design-system §5, Spec 4a Requirement 13.5). Amber only ever means a connection
// problem, never "this is a demo" (the demo banner is ink-on-background). White text on the amber
// status colour keeps 4.5:1 contrast in both Daylight and Night.
import { OfflineIcon } from './icons'

export const OFFLINE_WITH_LIST = 'Offline \u2014 showing last saved data'
export const OFFLINE_NO_LIST = "Offline \u2014 we'll load your list when you're back online"

export default function OfflineBanner({ hasList }: { hasList: boolean }) {
  return (
    <p className="pw-offline" role="status">
      <OfflineIcon />
      <span>{hasList ? OFFLINE_WITH_LIST : OFFLINE_NO_LIST}</span>
    </p>
  )
}

// The Pit Wall screen's presentation (Spec 4a, design-system §5): every state the home screen can
// be in, drawn from plain props so each one can be rendered and tested without a backend.
// PitWallScreen.tsx is the container that loads the data and holds the state.
import type { ComponentProps, ReactNode } from 'react'
import type { QueueRow } from '../lib/pitWall'
import { countByStatus, rankRows } from '../lib/pitWall'
import type { AiAgreement } from '../lib/aiAgreement'
import type { MileageAccuracy, ReturnRate } from '../lib/workshopHealth'
import OfflineBanner from './OfflineBanner'
import RaceControlStrip, { type QueueFilter } from './RaceControlStrip'
import ReminderRow from './ReminderRow'
import WorkshopHealthStrip from './WorkshopHealthStrip'
import { ChevronIcon } from './icons'

export const LOADING_TEXT = "Loading today's reminders\u2026"
export const REFRESH_FAILED_TEXT = "We couldn't refresh the list. You are seeing the last list we loaded."
export const NOTHING_DUE_TEXT = 'No cars need action today. New reminders are added every night.'
export const GETTING_STARTED_LINE = "Reminders appear here the morning after a car's service is recorded."

export type PitWallState =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; rows: QueueRow[]; vehicleCount: number; returnRate: ReturnRate; accuracy: MileageAccuracy; agreement: AiAgreement }

export interface PitWallProps {
  state: PitWallState
  filter: QueueFilter
  onFilter?: (f: QueueFilter) => void
  expandedVehicleIds: ReadonlySet<string>
  onToggleExpand?: (vehicleId: string) => void
  lostOpen: boolean
  onToggleLost?: () => void
  offline: boolean
  demo: boolean
  onRetry?: () => void
  /** True when a refresh behind a list that is already on screen failed (the list may be out of date). */
  refreshFailed?: boolean
  /** Reloads the list quietly, keeping the old list on screen while it runs. */
  onRefresh?: () => void
  /** Polite announcements of status changes (Requirement 15.6). */
  announcement?: string
  /** The action wiring for each row (Checkpoint E): callbacks, the armed Mark lost, busy, messages. */
  rowActions?: (row: QueueRow) => Partial<ComponentProps<typeof ReminderRow>>
  /** The open Send or Book sheet, if any. */
  sheet?: ReactNode
}

function Title() {
  return (
    <h1 className="pw-title" id="pw-title">
      <span className="pw-eyebrow">Pit Wall</span>
      <span>Today's reminders</span>
    </h1>
  )
}

function GettingStarted() {
  return (
    <section className="pw-empty" aria-labelledby="pw-getting-started">
      <h2 className="pw-h2" id="pw-getting-started">
        <span className="pw-eyebrow">Formation lap</span>
        <span>Getting started</span>
      </h2>
      <p>{GETTING_STARTED_LINE}</p>
      <div className="pw-empty__actions">
        <a className="pw-action pw-action--primary" href="#/customers">Add a customer</a>
        <a className="pw-action" href="#/import">Import a spreadsheet</a>
      </div>
    </section>
  )
}

export default function PitWall(props: PitWallProps) {
  const { state, filter, offline } = props
  const hasList = state.kind === 'ready'
  return (
    <section className="pw" aria-labelledby="pw-title">
      {offline && <OfflineBanner hasList={hasList} />}
      <Title />
      <p className="pw-live" aria-live="polite" role="status">{props.announcement ?? ''}</p>
      {state.kind === 'loading' && !offline && (
        <p role="status" aria-live="polite" className="pw-state">{LOADING_TEXT}</p>
      )}
      {state.kind === 'error' && (
        <div className="pw-state pw-state--error" role="alert">
          <p>{state.message}</p>
          <button type="button" className="pw-action pw-action--primary" onClick={props.onRetry}>Try again</button>
        </div>
      )}
      {state.kind === 'ready' && state.vehicleCount === 0 && <GettingStarted />}
      {state.kind === 'ready' && state.vehicleCount > 0 && <ReadyQueue {...props} state={state} />}
      {props.sheet}
    </section>
  )
}

function ReadyQueue(props: PitWallProps & { state: Extract<PitWallState, { kind: 'ready' }> }) {
  const { state, filter } = props
  const counts = countByStatus(state.rows)
  const shown = filter === 'all' ? state.rows : state.rows.filter((r) => r.status === filter)
  const ranked = rankRows(shown)
  const active = filter === 'all' ? ranked.filter((r) => r.status !== 'lost') : ranked
  const lost = filter === 'all' ? ranked.filter((r) => r.status === 'lost') : []
  const row = (r: QueueRow) => (
    <ReminderRow
      key={r.vehicleId}
      row={r}
      expanded={props.expandedVehicleIds.has(r.vehicleId)}
      onToggleExpand={() => props.onToggleExpand?.(r.vehicleId)}
      offline={props.offline}
      {...(props.rowActions?.(r) ?? {})}
    />
  )
  return (
    <>
      {props.refreshFailed && !props.offline && (
        <div className="pw-refresh-failed" role="status">
          <p>{REFRESH_FAILED_TEXT}</p>
          <button type="button" className="pw-action" onClick={props.onRefresh}>Refresh</button>
        </div>
      )}
      <RaceControlStrip counts={counts} total={state.rows.length} filter={filter} onFilter={props.onFilter} />
      <WorkshopHealthStrip returnRate={state.returnRate} accuracy={state.accuracy} agreement={state.agreement} demo={props.demo} />
      {state.rows.length === 0 ? (
        <p className="pw-state">{NOTHING_DUE_TEXT}</p>
      ) : (
        <>
          {active.length > 0 && <ul className="pw-list" aria-label="Cars, most urgent first">{active.map(row)}</ul>}
          {filter !== 'all' && active.length === 0 && <p className="pw-state">No cars with this status right now.</p>}
          {lost.length > 0 && (
            <div className="pw-lost">
              <button
                type="button"
                className="pw-action pw-lost__toggle"
                aria-expanded={props.lostOpen}
                aria-controls="pw-lost-list"
                onClick={props.onToggleLost}
              >
                <span className="pw-action__text">
                  <span className="pw-eyebrow">Retired</span>
                  <span>No response / lost ({lost.length})</span>
                </span>
                <ChevronIcon />
              </button>
              <ul id="pw-lost-list" className="pw-list" aria-label="No response or lost" hidden={!props.lostOpen}>
                {lost.map(row)}
              </ul>
            </div>
          )}
        </>
      )}
    </>
  )
}

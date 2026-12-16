// Race Control strip (design-system §5, Spec 4a Requirement 3.5–3.6): the hero count and the
// filter chips. Filters are toggle buttons in a labelled group, each with its count.
import { needsActionText, type QueueStatus } from '../lib/pitWall'

export type QueueFilter = 'all' | QueueStatus

export const FILTERS: { key: QueueFilter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'overdue', label: 'Overdue' },
  { key: 'due_soon', label: 'Due soon' },
  { key: 'contacted', label: 'Contacted' },
  { key: 'booked', label: 'Booked' },
  { key: 'lost', label: 'Lost' },
]

export default function RaceControlStrip({
  counts,
  total,
  filter,
  onFilter,
}: {
  counts: Record<QueueStatus, number> & { needsAction: number }
  total: number
  filter: QueueFilter
  onFilter?: (f: QueueFilter) => void
}) {
  return (
    <section className="pw-race-control" aria-labelledby="pw-race-control-title">
      <p className="pw-eyebrow-line">
        <span className="pw-eyebrow">Race control</span>
        <span id="pw-race-control-title" className="pw-label">Manager alerts</span>
      </p>
      <p className="pw-hero-count">{needsActionText(counts.needsAction)}</p>
      <div className="pw-filters" role="group" aria-label="Show cars by status">
        {FILTERS.map((f) => {
          const n = f.key === 'all' ? total : counts[f.key]
          return (
            <button
              key={f.key}
              type="button"
              className={`pw-filter pw-filter--${f.key}`}
              aria-pressed={filter === f.key}
              onClick={() => onFilter?.(f.key)}
            >
              <span>{f.label}</span>
              <span className="pw-filter__count">{n}</span>
            </button>
          )
        })}
      </div>
    </section>
  )
}

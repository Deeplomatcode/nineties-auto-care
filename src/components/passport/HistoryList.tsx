// Service history, newest first (service-passport task 12). The entries arrive already
// sorted and formatted from buildPassportView.
import { NO_COMPLETED_SERVICE_TEXT, type HistoryEntry } from '../../lib/passportModel'
import ReportButton from './ReportButton'
import VerifiedStamp from './VerifiedStamp'
export const HISTORY_LOCK_NOTE = 'Completed records are locked. Any correction is added as a new, dated entry.'
export default function HistoryList({
  entries,
  workshopName,
  reportHref,
}: {
  entries: HistoryEntry[]
  workshopName: string
  /** The report link for one record reference, or null when the workshop has no number. */
  reportHref: (reference: string) => string | null
}) {
  return (
    <section className="passport-history" aria-labelledby="passport-history-title">
      <h2 id="passport-history-title" className="passport-h2">Service history</h2>
      <p className="passport-history__note">{HISTORY_LOCK_NOTE}</p>
      {entries.length === 0 ? (
        <p className="passport-empty">{NO_COMPLETED_SERVICE_TEXT}</p>
      ) : (
        <ul className="passport-history__list">
          {entries.map((e, i) => {
            const href = reportHref(e.reference)
            return (
              <li key={`${e.reference}-${i}`} className="passport-entry">
                <h3 className="passport-entry__title">{e.title}</h3>
                <p className="passport-entry__meta">
                  {e.dateText && <span className="passport-num">{e.dateText}</span>}
                  {e.dateText && <span className="passport-entry__sep" aria-hidden="true">{'\u00b7'}</span>}
                  <span className="passport-num">{e.mileageText}</span>
                </p>
                {e.reference && <p className="passport-entry__ref">{'Record '}<span className="passport-num">{e.reference}</span></p>}
                {e.correctedOnText && <p className="passport-entry__corrected">{`Corrected on ${e.correctedOnText}`}</p>}
                <VerifiedStamp workshopName={workshopName} index={i} />
                {href && <ReportButton href={href} entry />}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

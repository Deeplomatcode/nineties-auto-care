// "Next service due" hero (service-passport task 12). Shows only what buildPassportView returns:
// the due date and/or due mileage of the latest record, the interval bar, and the due state as an
// icon plus a word (never colour alone).
import type { PassportView } from '../../lib/passportModel'
import { StatusIcon } from '../icons'
import IntervalBar from './IntervalBar'
type HeroData = PassportView['hero']
const STATE_ICON = { overdue: 'overdue', due_soon: 'due_soon', on_schedule: 'booked' } as const
export default function Hero({ hero }: { hero: HeroData }) {
  return (
    <section className="passport-hero" aria-labelledby="passport-hero-title">
      <h2 id="passport-hero-title" className="passport-hero__title">Next service due</h2>
      {hero.kind !== 'next_service' ? (
        <p className="passport-hero__empty">{hero.text}</p>
      ) : (
        <>
          <dl className="passport-hero__values">
            {hero.dateText && (
              <div className="passport-hero__value">
                {hero.mileageText && <dt className="passport-hero__label">By date</dt>}
                <dd className="passport-hero__number">{hero.dateText}</dd>
              </div>
            )}
            {hero.mileageText && (
              <div className="passport-hero__value">
                {hero.dateText && <dt className="passport-hero__label">By mileage</dt>}
                <dd className="passport-hero__number">{hero.mileageText}</dd>
              </div>
            )}
          </dl>
          {hero.state && hero.stateWord && (
            <p className={`passport-state passport-state--${hero.state}`}>
              <StatusIcon status={STATE_ICON[hero.state]} size={24} />
              <span>{hero.stateWord}</span>
            </p>
          )}
          {hero.progress && <IntervalBar progress={hero.progress} />}
        </>
      )}
    </section>
  )
}

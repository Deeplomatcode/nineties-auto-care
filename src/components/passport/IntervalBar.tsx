// The interval bar (service-passport task 12): a filled track with a text label and an accessible
// name, so the state is never shown by colour or width alone.
import type { CSSProperties } from 'react'
import { dueState, type IntervalProgress } from '../../lib/passportModel'
export default function IntervalBar({ progress }: { progress: IntervalProgress }) {
  const state = dueState(progress)
  const style = { width: `${progress.fill}%` } as CSSProperties
  return (
    <div className="passport-bar">
      <div
        className={`passport-bar__track passport-bar__track--${state}`}
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={progress.fill}
        aria-valuetext={progress.label}
        aria-label={`Service interval used: ${progress.label}`}
      >
        <div className="passport-bar__fill" style={style} />
      </div>
      <p className="passport-bar__label">{progress.label}</p>
    </div>
  )
}

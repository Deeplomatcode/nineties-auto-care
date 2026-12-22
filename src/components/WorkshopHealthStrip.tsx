// Workshop Health strip (design-system §5, Spec 4a Requirement 12; reply-capture-ai Requirement 9.6-9.12):
// three labelled numbers, all-time, no trend arrows and no gauges. Each number's one-line definition opens in place on tap.
import { useState } from 'react'
import { AI_AGREEMENT_DEFINITION, aiAgreementText, type AiAgreement } from '../lib/aiAgreement'
import {
  MILEAGE_ACCURACY_DEFINITION, mileageAccuracyText, RETURN_RATE_DEFINITION, returnRateText,
  type MileageAccuracy, type ReturnRate,
} from '../lib/workshopHealth'

export const DEMO_FIGURES_NOTE = 'Figures from fictional demo data'

function Measure({
  id, eyebrow, label, value, definition, demo,
}: { id: string; eyebrow?: string; label: string; value: string; definition: string; demo: boolean }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="pw-measure">
      <button
        type="button"
        className="pw-measure__button"
        aria-expanded={open}
        aria-controls={`${id}-definition`}
        onClick={() => setOpen((o) => !o)}
      >
        <span className="pw-eyebrow-line">
          {eyebrow && <span className="pw-eyebrow">{eyebrow}</span>}
          <span className="pw-label">{label}</span>
        </span>
        <span className="pw-measure__value">{value}</span>
      </button>
      <p id={`${id}-definition`} className="pw-measure__definition" hidden={!open}>
        {definition}
      </p>
      {demo && <p className="pw-measure__demo">{DEMO_FIGURES_NOTE}</p>}
    </div>
  )
}

export default function WorkshopHealthStrip({
  returnRate,
  accuracy,
  agreement,
  demo,
}: {
  returnRate: ReturnRate
  accuracy: MileageAccuracy
  agreement: AiAgreement
  demo: boolean
}) {
  return (
    <section className="pw-health" aria-label="Workshop health">
      <Measure id="pw-return-rate" eyebrow="Finish rate" label="Return rate" value={returnRateText(returnRate)}
        definition={RETURN_RATE_DEFINITION} demo={demo} />
      <Measure id="pw-accuracy" eyebrow="Strategy accuracy" label="Mileage estimate accuracy" value={mileageAccuracyText(accuracy)}
        definition={MILEAGE_ACCURACY_DEFINITION} demo={demo} />
      <Measure id="pw-ai-agreement" label="AI agreed with staff" value={aiAgreementText(agreement)}
        definition={AI_AGREEMENT_DEFINITION} demo={demo} />
    </section>
  )
}

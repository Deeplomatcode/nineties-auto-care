// Car drawings for the public service passport (service-passport task 11).
// Four original side-view silhouettes drawn for this project from generic proportions. They carry
// no lettering, badge, logo or model-specific detail. Colour comes only from design-system tokens,
// so Daylight and Night both work. The drawings are decorative: aria-hidden, no title, no text.
import type { ReactNode } from 'react'
import { bodyTypeDrawing, type BodyTypeDrawing } from '../../lib/passportModel'

const BODY = { fill: 'var(--color-surface-alt)', stroke: 'var(--color-ink)', strokeWidth: 3, strokeLinejoin: 'round' as const }
const GLASS = { fill: 'var(--color-bg)', stroke: 'var(--color-ink)', strokeWidth: 2, strokeLinejoin: 'round' as const }

function Frame({ children }: { children: ReactNode }) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 320 120"
      width="100%"
      preserveAspectRatio="xMidYMid meet"
      style={{ display: 'block', maxWidth: '100%', height: 'auto' }}
    >
      {children}
    </svg>
  )
}

function Wheel({ cx, cy, r }: { cx: number; cy: number; r: number }) {
  return (
    <>
      <circle cx={cx} cy={cy} r={r + 5} fill="var(--color-bg)" />
      <circle cx={cx} cy={cy} r={r} fill="var(--color-ink)" />
      <circle cx={cx} cy={cy} r={Math.round(r * 0.42)} fill="var(--color-surface-alt)" />
    </>
  )
}

/** Three-box saloon: bonnet, cabin, separate boot. */
export function SaloonDrawing() {
  return (
    <Frame>
      <path {...BODY} d="M16 90 V72 Q16 66 24 65 L84 58 L112 36 Q116 32 124 32 H196 Q204 32 209 36 L236 58 L296 65 Q304 66 304 74 V90 Z" />
      <path {...GLASS} d="M96 56 L117 39 H150 V56 Z" />
      <path {...GLASS} d="M158 56 V39 H196 Q200 39 203 42 L226 56 Z" />
      <path d="M154 56 V86" fill="none" stroke="var(--color-ink)" strokeWidth="2" strokeLinecap="round" />
      <Wheel cx={78} cy={90} r={17} />
      <Wheel cx={248} cy={90} r={17} />
    </Frame>
  )
}

/** Hatchback: shorter body, roof running back to a short sloping rear. */
export function HatchbackDrawing() {
  return (
    <Frame>
      <path {...BODY} d="M30 90 V72 Q30 66 38 65 L92 58 L120 36 Q124 32 132 32 H214 Q222 32 226 38 L280 66 Q290 70 290 78 V90 Z" />
      <path {...GLASS} d="M100 56 L123 39 H152 V56 Z" />
      <path {...GLASS} d="M160 56 V39 H210 Q214 39 217 43 L232 56 Z" />
      <path d="M156 56 V86" fill="none" stroke="var(--color-ink)" strokeWidth="2" strokeLinecap="round" />
      <Wheel cx={88} cy={90} r={17} />
      <Wheel cx={236} cy={90} r={17} />
    </Frame>
  )
}

/** SUV: taller, boxy body with a higher ride and larger wheels. */
export function SuvDrawing() {
  return (
    <Frame>
      <path {...BODY} d="M14 84 V62 Q14 56 22 54 L80 48 L100 26 Q103 22 110 22 H266 Q274 22 276 30 L298 50 V84 Z" />
      <path {...GLASS} d="M104 46 L112 30 H150 V46 Z" />
      <path {...GLASS} d="M158 46 V30 H250 Q256 30 258 34 L272 46 Z" />
      <path d="M154 46 V80" fill="none" stroke="var(--color-ink)" strokeWidth="2" strokeLinecap="round" />
      <Wheel cx={72} cy={92} r={20} />
      <Wheel cx={244} cy={92} r={20} />
    </Frame>
  )
}

/** Pickup: a cab at the front and an open load bed behind it. */
export function PickupDrawing() {
  return (
    <Frame>
      <path {...BODY} d="M14 88 V66 Q14 60 22 58 L74 54 L100 32 Q104 28 110 28 H170 Q176 28 180 34 L186 56 H296 Q304 56 304 62 V88 Z" />
      <path {...GLASS} d="M82 52 L104 35 H146 V52 Z" />
      <path {...GLASS} d="M154 52 V35 H168 Q172 35 174 39 L180 52 Z" />
      <path d="M150 52 V84" fill="none" stroke="var(--color-ink)" strokeWidth="2" strokeLinecap="round" />
      <path {...GLASS} d="M192 56 H298 V64 H192 Z" />
      <Wheel cx={70} cy={88} r={18} />
      <Wheel cx={246} cy={88} r={18} />
    </Frame>
  )
}

/** Picks the drawing for a body type. Anything unknown or missing shows the saloon. */
export default function CarDrawing({ bodyType }: { bodyType?: string | null }) {
  const kind: BodyTypeDrawing = bodyTypeDrawing(bodyType)
  if (kind === 'suv') return <SuvDrawing />
  if (kind === 'pickup') return <PickupDrawing />
  if (kind === 'hatchback') return <HatchbackDrawing />
  return <SaloonDrawing />
}

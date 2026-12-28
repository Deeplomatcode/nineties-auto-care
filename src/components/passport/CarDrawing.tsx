// Car drawings for the public service passport (service-passport task 11, shapes approved in the
// passport review, D48). Four original side-view silhouettes drawn for this project from generic
// proportions. They carry no lettering, badge, logo or model-specific detail. Colour comes only from
// design-system tokens, so Daylight and Night both work (passport.css turns the tyres to the raised
// surface colour in Night). The drawings are decorative: aria-hidden, no title, no text.
import type { ReactNode } from 'react'
import { bodyTypeDrawing, type BodyTypeDrawing } from '../../lib/passportModel'
const BODY = { fill: 'var(--color-surface-alt)', stroke: 'var(--color-ink)', strokeWidth: 2, strokeLinejoin: 'round' as const }
const GLASS = { fill: 'var(--color-bg)', stroke: 'var(--color-ink)', strokeWidth: 1.5, strokeLinejoin: 'round' as const }
const LINE = { fill: 'none', stroke: 'var(--color-ink)', strokeWidth: 1.5, strokeLinecap: 'round' as const }
type Point = [number, number]
type Shape = {
  body: string
  glass: string[]
  lines: string
  handles: Point[]
  lights: string[]
  wheels: { cx: number; r: number }[]
}
function Frame({ children }: { children: ReactNode }) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 320 130"
      width="100%"
      preserveAspectRatio="xMidYMid meet"
      style={{ display: 'block', maxWidth: '520px', margin: '0 auto', height: 'auto' }}
    >
      {children}
    </svg>
  )
}
/** Tyre, rim (47% of the tyre radius, rounded) and hub. All wheels sit on y = 102. */
function Wheel({ cx, r }: { cx: number; r: number }) {
  return (
    <>
      <circle className="car-tyre" cx={cx} cy={102} r={r} fill="var(--color-ink)" stroke="var(--color-ink)" strokeWidth={1.5} />
      <circle cx={cx} cy={102} r={Math.round(r * 0.47)} fill="var(--color-surface-alt)" stroke="var(--color-ink)" strokeWidth={1.5} />
      <circle cx={cx} cy={102} r={2} fill="var(--color-ink)" />
    </>
  )
}
function Drawing({ shape }: { shape: Shape }) {
  return (
    <Frame>
      <path {...BODY} d={shape.body} />
      {shape.glass.map((d) => <path key={d} {...GLASS} d={d} />)}
      <path {...LINE} d={shape.lines} />
      {shape.handles.map(([x, y]) => <rect key={`${x},${y}`} x={x} y={y} width={13} height={3} rx={1.5} fill="var(--color-ink)" />)}
      {shape.lights.map((d) => <path key={d} {...GLASS} d={d} />)}
      {shape.wheels.map((w) => <Wheel key={w.cx} cx={w.cx} r={w.r} />)}
    </Frame>
  )
}
const SALOON: Shape = {
  body: 'M14 100 V80 Q14 72 22 71 L88 64 L114 38 Q118 34 126 34 H200 Q208 34 213 38 L238 62 L292 68 Q302 69 302 78 V100 H267 A23 23 0 0 0 221 100 H99 A23 23 0 0 0 53 100 Z',
  glass: ['M118 60 L132 40 H164 V60 Z', 'M172 40 H198 Q204 40 208 44 L226 60 H172 Z'],
  lines: 'M112 64 V96 M168 36 V98 M226 62 V84 M14 92 H40 M276 92 H302',
  handles: [[146, 70], [204, 70]],
  lights: ['M16 76 H32 Q34 76 34 78 V82 H16 Z', 'M296 72 H302 V84 H296 Z'],
  wheels: [{ cx: 76, r: 18 }, { cx: 244, r: 18 }],
}
const SUV: Shape = {
  body: 'M18 100 V74 Q18 66 26 64 L84 58 L106 26 Q110 20 118 20 H266 Q278 20 282 30 L294 58 Q298 62 298 70 V100 H264 A24 24 0 0 0 216 100 H98 A24 24 0 0 0 50 100 Z',
  glass: ['M112 56 L126 28 H164 V56 Z', 'M172 28 H222 V56 H172 Z', 'M230 28 H266 Q274 28 277 35 L284 56 H230 Z'],
  lines: 'M106 60 V96 M168 24 V98 M226 24 V78 M18 90 H44 M270 90 H298',
  handles: [[146, 66], [204, 66]],
  lights: ['M20 70 H36 Q38 70 38 72 V76 H20 Z', 'M291 66 H297 V80 H291 Z'],
  wheels: [{ cx: 74, r: 19 }, { cx: 240, r: 19 }],
}
const HATCHBACK: Shape = {
  body: 'M30 100 V80 Q30 72 38 71 L98 64 L124 36 Q128 32 136 32 H222 Q232 32 236 40 L282 66 Q290 70 290 78 V100 H259 A23 23 0 0 0 213 100 H111 A23 23 0 0 0 65 100 Z',
  glass: ['M128 60 L140 38 H172 V60 Z', 'M180 38 H207 V60 H180 Z', 'M214 38 H220 Q228 38 231 44 L246 60 H214 Z'],
  lines: 'M122 64 V96 M176 34 V98 M210 34 V96 M30 92 H54 M270 92 H290',
  handles: [[150, 70], [190, 70]],
  lights: ['M32 76 H46 Q48 76 48 78 V82 H32 Z', 'M284 70 H290 V82 H284 Z'],
  wheels: [{ cx: 88, r: 18 }, { cx: 236, r: 18 }],
}
/** Two-door cab and open bed. */
const PICKUP: Shape = {
  body: 'M14 100 V78 Q14 70 22 69 L80 62 L104 34 Q108 30 116 30 H166 Q172 30 174 36 L178 62 H300 Q304 62 304 66 V100 H270 A24 24 0 0 0 222 100 H98 A24 24 0 0 0 50 100 Z',
  glass: ['M110 58 L122 36 H150 V58 Z', 'M158 36 H166 Q170 36 171 40 L174 58 H158 Z'],
  lines: 'M106 64 V96 M154 32 V96 M184 66 H300 M14 92 H40 M280 92 H304',
  handles: [[130, 70]],
  lights: ['M16 74 H32 Q34 74 34 76 V80 H16 Z', 'M298 68 H304 V82 H298 Z'],
  wheels: [{ cx: 74, r: 19 }, { cx: 246, r: 19 }],
}
/** Three-box saloon: bonnet, cabin, separate boot. */
export function SaloonDrawing() {
  return <Drawing shape={SALOON} />
}
/** Hatchback: shorter body, roof running back to a short sloping rear. */
export function HatchbackDrawing() {
  return <Drawing shape={HATCHBACK} />
}
/** SUV: taller, boxy body with a higher ride and larger wheels. */
export function SuvDrawing() {
  return <Drawing shape={SUV} />
}
/** Pickup: a two-door cab at the front and an open load bed behind it. */
export function PickupDrawing() {
  return <Drawing shape={PICKUP} />
}
/** Picks the drawing for a body type. Anything unknown or missing shows the saloon. */
export default function CarDrawing({ bodyType }: { bodyType?: string | null }) {
  const kind: BodyTypeDrawing = bodyTypeDrawing(bodyType)
  if (kind === 'suv') return <SuvDrawing />
  if (kind === 'pickup') return <PickupDrawing />
  if (kind === 'hatchback') return <HatchbackDrawing />
  return <SaloonDrawing />
}

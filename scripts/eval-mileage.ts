// Offline test of next-due prediction on a fictional fleet with known true mileage.
// It reads nothing from the network or the database and writes nothing: it prints a report.
// Usage: npx tsx scripts/eval-mileage.ts [--seed N]
// Plain-words write-up of the results: docs/mileage-test.md.
import { HABIT_CHANGE_THRESHOLD, resolveKmPerDayTier, type ReadingPoint } from '../src/lib/kmPerDayTiers.ts'
import { effectiveDaysToDue, estimatedCurrentMileage, wholeDaysBetween } from '../src/lib/effectiveDaysToDue.ts'

const DAY_MS = 86_400_000
const START = Date.UTC(2026, 0, 1)
export const AS_OF_DAY = 365
export const REMAINING_KM = 2000
export const RECENT_READINGS = 3
const MAX_HORIZON_DAYS = 5000

export type Group = 'steady' | 'changing habits' | 'low mileage' | 'gap in readings'
export const GROUPS: Group[] = ['steady', 'changing habits', 'low mileage', 'gap in readings']

export interface Car {
  id: number
  group: Group
  note: string
  /** Readings the workshop holds (day number, true odometer km). */
  readings: { day: number; km: number }[]
  trueOdoAsOf: number
  /** Day (counted from the start) on which the car really reaches the due mileage. */
  trueDueDay: number
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const iso = (day: number) => new Date(START + day * DAY_MS).toISOString()
const isoDate = (day: number) => iso(day).slice(0, 10)

interface Plan {
  group: Group
  note: string
  rate: (rnd: () => number) => number
  /** Rate multiplier after a habit change, and the day it happens (null: none). */
  change: (rnd: () => number) => { day: number; factor: number } | null
  readingDays: (rnd: () => number) => number[]
}

function monthlyDays(from: number, to: number, rnd: () => number): number[] {
  const days: number[] = []
  for (let d = from; d <= to; d += 30) days.push(Math.max(0, Math.round(d + (rnd() - 0.5) * 10)))
  return days
}

function planFor(group: Group, index: number): Plan {
  const normalRate = (rnd: () => number) => 25 + rnd() * 35
  switch (group) {
    case 'steady':
      return { group, note: 'same habit all year', rate: normalRate, change: () => null, readingDays: (r) => monthlyDays(0, 360, r) }
    case 'changing habits':
      return {
        group,
        note: index % 2 === 0 ? 'drives far less after a job change' : 'drives far more after a job change',
        rate: normalRate,
        change: (r) => ({ day: 200 + Math.round(r() * 100), factor: index % 2 === 0 ? 0.4 + r() * 0.2 : 1.6 + r() * 0.4 }),
        readingDays: (r) => monthlyDays(0, 360, r),
      }
    case 'low mileage':
      return { group, note: 'mostly parked', rate: (r) => 6 + r() * 9, change: () => null, readingDays: (r) => monthlyDays(0, 360, r) }
    case 'gap in readings': {
      const midGap = index < 5
      const changes = index % 5 < 3
      return {
        group,
        note: `${midGap ? 'no readings for 5 months in the middle' : 'no reading for the last 6 months'}${changes ? ', habit changed during the gap' : ''}`,
        rate: normalRate,
        change: (r) => (changes ? { day: 130 + Math.round(r() * 40), factor: r() < 0.5 ? 0.5 : 1.7 } : null),
        readingDays: (r) => (midGap ? [...monthlyDays(0, 120, r), ...monthlyDays(270, 360, r)] : monthlyDays(0, 180, r)),
      }
    }
  }
}

export function buildFleet(seed: number): Car[] {
  const rnd = mulberry32(seed)
  const cars: Car[] = []
  let id = 1
  for (const group of GROUPS) {
    for (let i = 0; i < 10; i++) {
      const plan = planFor(group, i)
      const baseRate = plan.rate(rnd)
      const change = plan.change(rnd)
      const rateOnDay = (day: number) => (change && day >= change.day ? baseRate * change.factor : baseRate)
      // True odometer by day, with day-to-day wobble of +/- 40% around the habit.
      const odo: number[] = [10_000 + Math.round(rnd() * 80_000)]
      for (let d = 1; d <= AS_OF_DAY; d++) odo.push(odo[d - 1] + rateOnDay(d) * (0.6 + rnd() * 0.8))
      const days = [...new Set(plan.readingDays(rnd))].filter((d) => d <= AS_OF_DAY).sort((a, b) => a - b)
      const readings = days.map((day) => ({ day, km: Math.round(odo[day]) }))
      // The future continues at the latest habit.
      const dueKm = odo[AS_OF_DAY] + REMAINING_KM
      let o = odo[AS_OF_DAY]
      let d = AS_OF_DAY
      while (o < dueKm && d < AS_OF_DAY + MAX_HORIZON_DAYS) {
        d++
        o += rateOnDay(d) * (0.6 + rnd() * 0.8)
      }
      cars.push({ id: id++, group, note: plan.note, readings, trueOdoAsOf: odo[AS_OF_DAY], trueDueDay: d })
    }
  }
  return cars
}

export type Method = 'current' | 'recent' | 'mixed'
export const METHODS: Method[] = ['current', 'recent', 'mixed']
export const THRESHOLDS = [0.2, 0.3, 0.4]

const points = (c: Car, readings = c.readings): ReadingPoint[] => readings.map((r) => ({ reading_km: r.km, read_at: iso(r.day) }))

/** Predicted due day for a car, using the real functions from src/lib. Null when no prediction is possible. */
export function predictDueDay(car: Car, fleet: Car[], method: Method, threshold = HABIT_CHANGE_THRESHOLD): number | null {
  const peers = fleet.filter((o) => o.id !== car.id).map((o) => points(o))
  // 'current' = the long-history rate only (mixed rule switched off). 'mixed' = the real rule in src/lib.
  const all = resolveKmPerDayTier({
    ownReadings: points(car),
    peerReadings: peers,
    vehicleUse: 'private',
    asOf: iso(AS_OF_DAY),
    habitChangeThreshold: method === 'mixed' ? threshold : null,
  })
  let rate = all.value
  if (method === 'recent') {
    const recent = resolveKmPerDayTier({ ownReadings: points(car, car.readings.slice(-RECENT_READINGS)), peerReadings: [], vehicleUse: 'private', habitChangeThreshold: null })
    // Use the recent rate only when it really comes from the car's own recent readings.
    if (recent.source === 'own_history') rate = recent.value
  }
  const last = car.readings[car.readings.length - 1]
  const daysSince = wholeDaysBetween(isoDate(last.day), isoDate(AS_OF_DAY))
  const est = estimatedCurrentMileage(last.km, rate, daysSince)
  const result = effectiveDaysToDue({
    nextDueDate: null,
    nextDueMileage: Math.round(car.trueOdoAsOf + REMAINING_KM),
    estimatedCurrentMileage: est,
    kmPerDay: rate,
    today: isoDate(AS_OF_DAY),
  })
  return result === null ? null : AS_OF_DAY + result.days
}

export interface Score {
  cars: number
  meanErrorDays: number
  medianErrorDays: number
  tooLate: number
  tooLateOverWeek: number
  tooEarly: number
  noPrediction: number
}

export interface CarResult {
  car: Car
  predicted: Record<Method, number | null>
  /** predicted minus true, in days: positive means the reminder would come after the true due day. */
  signedError: Record<Method, number | null>
}

export function evaluate(fleet: Car[], threshold = HABIT_CHANGE_THRESHOLD): CarResult[] {
  return fleet.map((car) => {
    const predicted = {
      current: predictDueDay(car, fleet, 'current'),
      recent: predictDueDay(car, fleet, 'recent'),
      mixed: predictDueDay(car, fleet, 'mixed', threshold),
    }
    const signed = (m: Method) => (predicted[m] === null ? null : predicted[m]! - car.trueDueDay)
    return { car, predicted, signedError: { current: signed('current'), recent: signed('recent'), mixed: signed('mixed') } }
  })
}

export function score(results: CarResult[], method: Method): Score {
  const errs = results.map((r) => r.signedError[method]).filter((e): e is number => e !== null)
  const abs = errs.map(Math.abs).sort((a, b) => a - b)
  const mean = abs.reduce((a, b) => a + b, 0) / (abs.length || 1)
  const median = abs.length ? (abs.length % 2 ? abs[(abs.length - 1) / 2] : (abs[abs.length / 2 - 1] + abs[abs.length / 2]) / 2) : 0
  return {
    cars: results.length,
    meanErrorDays: mean,
    medianErrorDays: median,
    tooLate: errs.filter((e) => e > 0).length,
    tooLateOverWeek: errs.filter((e) => e > 7).length,
    tooEarly: errs.filter((e) => e < 0).length,
    noPrediction: results.length - errs.length,
  }
}

const f1 = (n: number) => n.toFixed(1)
const pct = (t: number) => `${Math.round(t * 100)}%`
function printScore(label: string, results: CarResult[]) {
  const sc = METHODS.map((m) => score(results, m))
  const cell = (pick: (s: Score) => string) => METHODS.map((m, i) => `${m} ${pick(sc[i]).padStart(5)}`).join(' | ')
  console.log(`${label.padEnd(16)} n=${String(sc[0].cars).padStart(2)}  mean err days: ${cell((s) => f1(s.meanErrorDays))}   too late >7d: ${cell((s) => String(s.tooLateOverWeek))}`)
}
function stability(threshold: number) {
  const keys = ['all', ...GROUPS]
  const stats: Record<string, Record<Method, { err: number; late: number; late7: number }>> = {}
  for (const k of keys) stats[k] = Object.fromEntries(METHODS.map((m) => [m, { err: 0, late: 0, late7: 0 }])) as never
  for (let s = 1000; s < 1200; s++) {
    const res = evaluate(buildFleet(s), threshold)
    for (const k of keys) {
      const sub = k === 'all' ? res : res.filter((x) => x.car.group === k)
      for (const m of METHODS) {
        const sc = score(sub, m)
        stats[k][m].err += sc.meanErrorDays / 200
        stats[k][m].late += sc.tooLate / 200
        stats[k][m].late7 += sc.tooLateOverWeek / 200
      }
    }
  }
  return stats
}
function main() {
  const seedArg = process.argv.indexOf('--seed')
  const seed = seedArg > -1 ? Number(process.argv[seedArg + 1]) : 1
  const fleet = buildFleet(seed)
  const th = HABIT_CHANGE_THRESHOLD
  const results = evaluate(fleet, th)
  console.log(`Fictional fleet of ${fleet.length} cars, seed ${seed}. Prediction made on day ${AS_OF_DAY}; ${REMAINING_KM} km left to the due mileage.`)
  console.log(`current = long-history rate only. recent = rate from the last ${RECENT_READINGS} readings (falls back to current).`)
  console.log(`mixed = long-history rate, switching to the recent rate only on a real habit change (src/lib/kmPerDayTiers.ts, threshold ${pct(th)}).\n`)
  printScore('ALL CARS', results)
  for (const g of GROUPS) printScore(g, results.filter((r) => r.car.group === g))
  console.log('\nPer car (signed error in days: + means reminder would come after the true due day):')
  for (const r of results) {
    const e = (m: Method) => (r.signedError[m] === null ? 'n/a' : (r.signedError[m]! > 0 ? '+' : '') + r.signedError[m])
    console.log(`#${String(r.car.id).padStart(2)} ${r.car.group.padEnd(16)} true due in ${String(r.car.trueDueDay - AS_OF_DAY).padStart(4)}d  current ${e('current').padStart(5)}  recent ${e('recent').padStart(5)}  mixed ${e('mixed').padStart(5)}  ${r.car.note}`)
  }
  console.log("\nStability check over 200 other fictional fleets (seeds 1000-1199). Average of each fleet's mean error, in days.")
  console.log('group              current   recent | mixed 20%  mixed 30%  mixed 40%   (cars more than 7 days late, per fleet)')
  const sweeps = THRESHOLDS.map((t) => ({ t, st: stability(t) }))
  for (const k of ['all', ...GROUPS]) {
    const base = sweeps[0].st[k]
    const errs = sweeps.map((w) => f1(w.st[k].mixed.err).padStart(9)).join('  ')
    const lates = sweeps.map((w) => f1(w.st[k].mixed.late7)).join(' / ')
    console.log(`${k.padEnd(16)} ${f1(base.current.err).padStart(8)} ${f1(base.recent.err).padStart(8)} | ${errs}   late>7d: current ${f1(base.current.late7)}, recent ${f1(base.recent.late7)}, mixed ${lates}`)
  }
}
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop() as string)) main()

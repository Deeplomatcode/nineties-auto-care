// Daily cap on AI calls per workshop. The Lagos day runs midnight to midnight in Africa/Lagos
// (UTC+1, no daylight saving). The database function claim_ai_call is the real implementation;
// createCapModel is the in-memory reference the tests compare it with.

export const DEMO_WORKSHOP_ID = 'd0000000-0000-4000-9000-000000000001'

const DEMO_CAP = 40
const DEFAULT_CAP = 300

export function capFor(workshopId: string): number {
  return workshopId === DEMO_WORKSHOP_ID ? DEMO_CAP : DEFAULT_CAP
}

const LAGOS_OFFSET_MS = 60 * 60 * 1000

/** The calendar day (YYYY-MM-DD) in Africa/Lagos for an instant. */
export function lagosDay(date: Date): string {
  return new Date(date.getTime() + LAGOS_OFFSET_MS).toISOString().slice(0, 10)
}

export interface CapModel {
  attempt(workshopId: string, instant: Date): boolean
}

export function createCapModel(cap: number): CapModel {
  const counts = new Map<string, number>()
  return {
    attempt(workshopId, instant) {
      const key = `${workshopId}|${lagosDay(instant)}`
      const used = counts.get(key) ?? 0
      if (!(used < cap)) return false
      counts.set(key, used + 1)
      return true
    },
  }
}

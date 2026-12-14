// Spec 3, Requirements 4 and 7: which lead time (if any) a Due_Cycle should fire now.

/** The only lead times Spec 1's reminders.lead_days check constraint allows, largest first. */
export const LEAD_TIMES = [30, 14, 7, 0] as const

/**
 * The smallest lead time L (from `leadTimes`, default all four) with effectiveDays <= L, or null when no reminder should be created:
 * either no L qualifies, or a reminder with lead_days <= L already exists. It never back-fills a
 * larger lead time that was already passed.
 */
export function nextLeadTimeToFire(
  effectiveDays: number,
  existingLeadDays: readonly number[],
  leadTimes: readonly number[] = LEAD_TIMES,
): number | null {
  let smallest: number | null = null
  for (const l of leadTimes) {
    if (effectiveDays <= l && (smallest === null || l < smallest)) smallest = l
  }
  if (smallest === null) return null
  const chosen: number = smallest
  if (existingLeadDays.some((existing) => existing <= chosen)) return null
  return chosen
}

/** Returns the configured lead times unchanged, or throws naming every value that is not allowed. */
export function validateConfiguredLeadTimes(configured: number[]): number[] {
  const allowed: readonly number[] = LEAD_TIMES
  const bad = configured.filter((v) => !allowed.includes(v))
  if (bad.length > 0) {
    throw new Error(
      `Invalid reminder lead time${bad.length > 1 ? 's' : ''}: ${bad.join(', ')}. Allowed values are ${LEAD_TIMES.join(', ')}.`,
    )
  }
  return configured
}

export const DEFAULT_LEAD_DAYS_SETTING = '30,14,7,0'

/**
 * Reads the REMINDER_LEAD_DAYS setting (comma-separated, e.g. "30,14,7,0"). Unset or blank means the
 * default. Anything invalid (a value outside 30/14/7/0, a non-number, or an empty list) returns the
 * default together with an `error` the job logs; a bad setting never stops the run.
 */
export function parseLeadDaysSetting(raw: string | undefined | null): { leadTimes: number[]; error?: string } {
  const fallback = [...LEAD_TIMES]
  if (raw === undefined || raw === null || raw.trim() === '') return { leadTimes: fallback }
  const parts = raw.split(',').map((p) => p.trim())
  if (parts.some((p) => p === '' || !/^-?\d+$/.test(p))) {
    return { leadTimes: fallback, error: `REMINDER_LEAD_DAYS "${raw}" is not a comma-separated list of whole numbers; using ${DEFAULT_LEAD_DAYS_SETTING}.` }
  }
  try {
    const values = [...new Set(validateConfiguredLeadTimes(parts.map(Number)))].sort((a, b) => b - a)
    return { leadTimes: values }
  } catch (err) {
    return { leadTimes: fallback, error: `${(err as Error).message} Using ${DEFAULT_LEAD_DAYS_SETTING}.` }
  }
}

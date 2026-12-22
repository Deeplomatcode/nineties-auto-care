// Reply categories, their labels, and the rule for when the AI's category is shown as a suggestion.

export const CATEGORIES = ['book', 'reschedule', 'unhappy', 'stop', 'other'] as const

export type ReplyCategory = (typeof CATEGORIES)[number]

const LABELS: Record<ReplyCategory, string> = {
  book: 'Wants to book',
  reschedule: 'Wants another day',
  unhappy: 'Not happy, needs a call',
  stop: 'Wants us to stop messages',
  other: 'Something else',
}

export function categoryLabel(category: ReplyCategory): string {
  return LABELS[category]
}

export const CONFIDENCE_THRESHOLD = 0.6

/** The AI's category when it is confident enough to suggest, otherwise null. */
export function suggestedCategory(result: { category: ReplyCategory; confidence: number }): ReplyCategory | null {
  return result.confidence >= CONFIDENCE_THRESHOLD ? result.category : null
}

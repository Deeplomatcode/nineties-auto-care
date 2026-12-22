// Rules for the text a user pastes or shares as a customer reply.
// Length is counted in JavaScript string length, the same count a text box uses for its limit.
export const REPLY_LENGTH_CAP = 1000

export type ReplyInputResult =
  | { ok: true; text: string }
  | { ok: false; reason: 'empty' | 'too_long' }

// Accepts text with at least one non-space character and at most REPLY_LENGTH_CAP characters.
// The text is returned unchanged: never trimmed or shortened.
export function validateReplyInput(text: string): ReplyInputResult {
  if (text.trim().length === 0) return { ok: false, reason: 'empty' }
  if (text.length > REPLY_LENGTH_CAP) return { ok: false, reason: 'too_long' }
  return { ok: true, text }
}

// Characters remaining under the cap. Negative when the text is over the cap.
export function charsLeft(text: string): number {
  return REPLY_LENGTH_CAP - text.length
}

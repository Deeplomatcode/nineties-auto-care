// "AI agreed with staff" figure for the Workshop Health Strip.

export const AI_AGREEMENT_DEFINITION = 'Of the replies the AI sorted, how often staff chose the same category.'

const MIN_COMPARED = 3

export interface AgreementReply {
  ai_category: string | null
  final_category: string | null
}

export type AiAgreement =
  | { kind: 'rate'; percent: number; agreed: number; compared: number }
  | { kind: 'not_enough' }

export function aiAgreement(replies: readonly AgreementReply[]): AiAgreement {
  let compared = 0
  let agreed = 0
  for (const r of replies) {
    if (r.ai_category == null || r.final_category == null) continue
    compared += 1
    if (r.ai_category === r.final_category) agreed += 1
  }
  if (compared < MIN_COMPARED) return { kind: 'not_enough' }
  return { kind: 'rate', percent: Math.round((agreed / compared) * 100), agreed, compared }
}

export function aiAgreementText(result: AiAgreement): string {
  if (result.kind === 'not_enough') return 'Not enough replies yet'
  return `${result.percent}% — ${result.agreed} of ${result.compared} replies`
}

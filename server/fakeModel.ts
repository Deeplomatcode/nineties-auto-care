// A local test model for the browser check and the tests. It reads the same delimited, masked reply
// the real model would get, and answers with a fixed keyword rule in the real answer format. The server
// only uses it when AMPLIFY_TARGET_ENV is exactly "local" (server/config.ts). It never touches the network.

import { figuresIn } from '../src/lib/mileageFromReply'
import type { ModelFn } from './bedrock'

const RULES: { category: string; pattern: RegExp }[] = [
  { category: 'stop', pattern: /stop (sending|messag)|no more messages|remove my number|unsubscribe/i },
  { category: 'unhappy', pattern: /not happy|no happy|angry|complain|bad service|nobody|call me/i },
  { category: 'reschedule', pattern: /another day|next week|reschedule|move (my|the) booking|cannot come|can't come|no fit come/i },
  { category: 'book', pattern: /book|appointment|saturday|monday|tuesday|wednesday|thursday|friday|tomorrow|fit come|i will come/i },
]

function replyFrom(prompt: string): string {
  const m = /<customer_reply>\n([\s\S]*)\n<\/customer_reply>/.exec(prompt)
  return m ? m[1] : ''
}

export function createFakeModel(): ModelFn {
  return async (input) => {
    const reply = replyFrom(input.messages[0]?.content[0]?.text ?? '')
    let category = 'other'
    let keyWords: string[] = []
    for (const rule of RULES) {
      const hit = rule.pattern.exec(reply)
      if (hit) {
        category = rule.category
        keyWords = [hit[0]]
        break
      }
    }
    const figure = figuresIn(reply).find((n) => n >= 1000) ?? null
    return JSON.stringify({
      category,
      confidence: category === 'other' ? 0.7 : 0.9,
      key_words: keyWords,
      mileage_km: figure,
    })
  }
}

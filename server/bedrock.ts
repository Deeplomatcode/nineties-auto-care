// The only file that imports the Bedrock SDK. It sends one prepared request and returns the text of
// the answer, nothing else. No retry: the SDK's own retries are switched off, so one request is one call.

import { BedrockRuntimeClient, ConverseCommand } from '@aws-sdk/client-bedrock-runtime'
import type { ConverseInput } from '../src/lib/replyGuard'

/** Sends one request to the model and returns its text. Rejects on any failure or when aborted. */
export type ModelFn = (input: ConverseInput, signal: AbortSignal) => Promise<string>

export function createBedrockModel(region: string): ModelFn {
  const client = new BedrockRuntimeClient({ region, maxAttempts: 1 })
  return async (input, signal) => {
    const out = await client.send(new ConverseCommand(input), { abortSignal: signal })
    const blocks = out.output?.message?.content ?? []
    const text = blocks.map((b) => ('text' in b && typeof b.text === 'string' ? b.text : '')).join('')
    if (text.length === 0) throw new Error('empty_model_answer')
    return text
  }
}

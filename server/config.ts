// Server settings, read once at start-up from the environment. Nothing here is a secret: the
// backend address and publishable key are safe to hold, and the model id and Region come from the
// Bedrock integration. The daily caps live in src/lib/aiCap.ts (40 for the Demo_Workshop, 300 for any
// other workshop) and are chosen from the reply's own workshop, never from the request.

import { capFor } from '../src/lib/aiCap'

export { capFor }

/** How long one model call may run before it is stopped. */
export const MODEL_TIMEOUT_MS = 10_000

// The local stack's own fixed address and key, the same values vite.config.ts uses for a local build.
// A build for any other target (scripts/build-api.mjs) sets API_LOCAL_DEFAULTS to "off" at build time.
// The bundler then folds the check below and removes both values from the output, so a deployed
// server can never fall back to the local stack. Run from source (dev:api, tests) the variable is
// unset, so the defaults stay available, and only when AMPLIFY_TARGET_ENV is exactly "local".
// The check is written out in each line so the bundler folds it where it stands.
const LOCAL_BACKEND_URL = process.env.API_LOCAL_DEFAULTS !== 'off' ? 'http://localhost:3001' : undefined
const LOCAL_PUBLISHABLE_KEY = process.env.API_LOCAL_DEFAULTS !== 'off' ? 'hpk_v1.local' : undefined

/** The model id used with the local test model, when none is set. It is still checked like a real one. */
const LOCAL_DEFAULT_MODEL_ID = 'eu.amazon.nova-lite-v1:0'

export type Env = Record<string, string | undefined>

export class ConfigError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ConfigError'
  }
}

export interface ServerConfig {
  host: string
  port: number
  backendUrl: string
  publishableKey: string
  /** Empty when not set. sortReply then answers `ai_not_configured` instead of calling anything. */
  bedrockRegion: string
  modelId: string
  /** Use the local test model instead of Bedrock. Only ever true when the target is `local`. */
  useFakeModel: boolean
  /** Lowers the daily cap (never raises it). Used to prove the cap behaviour without 40 or 300 calls. */
  capOverride: number | undefined
}

/** Strict: exactly the text `local`. An unset, empty, padded or differently cased value is not local. */
export function isLocalTarget(env: Env): boolean {
  return env.AMPLIFY_TARGET_ENV === 'local'
}

/** True when the local test model was asked for. Throws if it was asked for anywhere but locally. */
export function resolveFakeModel(env: Env): boolean {
  const requested = env.AI_FAKE_MODEL === '1'
  if (!requested) return false
  if (!isLocalTarget(env)) {
    throw new ConfigError('The local test model can only be used when AMPLIFY_TARGET_ENV is "local".')
  }
  return true
}

/** The cap that applies to a workshop: its fixed cap, or a lower override when one is configured. */
export function effectiveCap(workshopId: string, override?: number): number {
  const fixed = capFor(workshopId)
  return override !== undefined && override < fixed ? override : fixed
}

function parseCapOverride(raw: string | undefined): number | undefined {
  if (raw === undefined || raw === '') return undefined
  if (!/^[1-9][0-9]{0,5}$/.test(raw)) {
    throw new ConfigError('AI_DAILY_CAP_OVERRIDE must be a whole number of 1 or more.')
  }
  return Number(raw)
}

export function readConfig(env: Env = process.env): ServerConfig {
  const useFakeModel = resolveFakeModel(env)
  const local = isLocalTarget(env)

  const backendUrl = env.AMPLIFY_BACKEND_URL ?? (local ? LOCAL_BACKEND_URL : undefined)
  const publishableKey = env.AMPLIFY_BACKEND_PUBLISHABLE_KEY ?? (local ? LOCAL_PUBLISHABLE_KEY : undefined)
  if (!backendUrl || !publishableKey) {
    throw new ConfigError('AMPLIFY_BACKEND_URL and AMPLIFY_BACKEND_PUBLISHABLE_KEY must both be set.')
  }

  const port = env.PORT === undefined || env.PORT === '' ? 8787 : Number(env.PORT)
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new ConfigError('PORT must be a whole number from 1 to 65535.')
  }

  return {
    host: env.HOST || '127.0.0.1',
    port,
    backendUrl,
    publishableKey,
    bedrockRegion: env.BEDROCK_REGION ?? '',
    modelId: env.BEDROCK_MODEL_ID ?? (useFakeModel ? LOCAL_DEFAULT_MODEL_ID : ''),
    useFakeModel,
    capOverride: parseCapOverride(env.AI_DAILY_CAP_OVERRIDE),
  }
}

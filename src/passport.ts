// Public passport data access (service-passport task 8). One RPC, no table reads: the database
// function get_vehicle_passport(p_token) decides what a visitor may see, and works the same for an
// anonymous visitor and a signed-in staff member (the client picks the credentials by itself).
// The token is never logged and never put in an error message.
import { getBackend } from './backend'
import { passportFromRows, type PassportData, type PassportRow } from './lib/passportModel'

/** Same shape as PassportLoadResult in components/PassportPage.tsx. */
export type PassportFetchResult =
  | { kind: 'ok'; data: PassportData }
  | { kind: 'invalid' }
  | { kind: 'network' }

/** The smallest slice of the backend client this module needs; lets tests run without a network. */
export interface PassportClient {
  rpc(name: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: unknown }>
}

export async function fetchPassport(token: string, client?: PassportClient): Promise<PassportFetchResult> {
  try {
    const backend: PassportClient = client ?? (getBackend() as unknown as PassportClient)
    const { data, error } = await backend.rpc('get_vehicle_passport', { p_token: token })
    // Any error result (transport or PostgREST) shows the try-again message; raw text is dropped.
    if (error) return { kind: 'network' }
    // src/db.types.ts is current (regenerated for the passport migrations), but the generated type
    // for get_vehicle_passport marks nullable columns as non-null, so the local PassportRow type
    // (src/lib/passportModel.ts) is kept on purpose.
    const rows = (data ?? []) as PassportRow[]
    const passport = passportFromRows(rows)
    return passport ? { kind: 'ok', data: passport } : { kind: 'invalid' }
  } catch {
    return { kind: 'network' }
  }
}

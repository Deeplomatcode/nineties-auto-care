// Step 1 of the nightly job: reset the Demo Workshop (Requirement 9).
// One RPC call to public.reset_demo_workshop(), which deletes and reseeds in a single database
// transaction. This step issues no per-table calls and never touches the Demo_User's password.
// It throws on failure; whether later steps still run is the handler's decision, not this step's.

const ALLOWED_ENVS = ['preview', 'production']

/**
 * @param {{ rpc: (name: string) => Promise<{ error: { message?: string; code?: string } | null }> }} admin
 *   a service_role client (the real one from createClient, or a stand-in in tests)
 * @param {string | undefined} env value of RESET_TARGET_ENV for this deployed stack
 * @returns {Promise<{ step: 'demo_reset'; status: 'ok'; env: string }>}
 */
export async function runDemoReset(admin, env) {
  if (!ALLOWED_ENVS.includes(env ?? '')) {
    throw new Error(`Demo reset not run: RESET_TARGET_ENV must be one of ${ALLOWED_ENVS.join(', ')}, got "${String(env)}".`)
  }
  const { error } = await admin.rpc('reset_demo_workshop')
  if (error) {
    throw new Error(`Demo reset failed in ${env}: ${error.message ?? 'unknown error'}${error.code ? ` (code ${error.code})` : ''}`)
  }
  console.log(JSON.stringify({ level: 'info', step: 'demo_reset', status: 'ok', env }))
  return { step: 'demo_reset', status: 'ok', env }
}

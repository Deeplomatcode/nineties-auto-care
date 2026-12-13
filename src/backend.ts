import { createClient } from '@aws-amplifygen3/backend-client-js'

// The deployed backend is always on another host than this static SPA, so the SDK picks token
// mode on its own and keeps the session in localStorage. We do not pin `authMode` or set
// `sessionStore`: there is no server of our own that needs to read the session, and leaving it
// automatic also lets the same code run against the local stack (cookie mode).
//
// __BACKEND_URL__ / __BACKEND_PUBLISHABLE_KEY__ are Vite `define` constants (vite.config.ts),
// present in every real build — local, preview and production alike. There is no *deployed*
// fallback here on purpose: Checkpoint I shipped a deployed build that silently pointed at
// http://localhost:3001 because nothing had ever wired a deployed environment's real URL into
// the build, and a fallback hid that mistake instead of failing the build. vite.config.ts is now
// the only place a default (the local stack's own URL/key) is chosen for a real build, and it
// does so the same way for every target, so there is no dead "else use localhost" branch in a
// built bundle for the no-localhost check to special-case.
//
// Plain Node (this project's own `tsx --test` suite) never runs Vite, so `__BACKEND_URL__` is
// simply undefined there, not replaced — `typeof` is the one safe way to read a possibly-absent
// bare global without a ReferenceError. This falls back to the same fixed local-stack values
// vite.config.ts's own "local" branch uses, only for that non-bundled case, never for a built app.
function resolveBackendTarget(): { url: string; key: string } {
  if (typeof __BACKEND_URL__ !== 'undefined' && typeof __BACKEND_PUBLISHABLE_KEY__ !== 'undefined') {
    return { url: __BACKEND_URL__, key: __BACKEND_PUBLISHABLE_KEY__ }
  }
  return { url: 'http://localhost:3001', key: 'hpk_v1.local' }
}

let client: ReturnType<typeof createClient> | undefined
export function getBackend() {
  if (!client) {
    const { url, key } = resolveBackendTarget()
    client = createClient(url, key)
  }
  return client
}

/// <reference types="vite/client" />

// Defined by vite.config.ts's `define` block, from .secrets/demo-password at build time.
// Public by design once built (inlined into the browser bundle) — never the same value as any
// other account's password, and never read from anywhere but this constant at runtime.
declare const __DEMO_PASSWORD__: string

// Defined by vite.config.ts's `define` block for every build (local, preview, production alike):
// the backend's base URL and publishable key, both safe to ship in a browser bundle
// (backend-endpoint.md: neither is a secret). Local defaults to the local stack's own values;
// a non-local build reads the real deployed environment's values via `aws amplifygen3 backend
// info -e <env>` (scripts/build-for-env.sh) and fails the build if either is missing — never a
// silent runtime fallback to a local-only URL (the bug Checkpoint I's browser check found).
declare const __BACKEND_URL__: string
declare const __BACKEND_PUBLISHABLE_KEY__: string

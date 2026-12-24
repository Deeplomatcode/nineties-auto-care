import { readFileSync } from 'node:fs'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { HEADLINE, META_DESCRIPTION, PROBLEM_LINE, STEPS } from './src/lib/landingCopy'

// The demo password is public by design (it is about to be inlined into the browser bundle, so
// anyone can read it from the built JS) — it must never be reused for any other account, and
// must be unique to this one purpose. Read at build time, never at runtime: the file itself
// (.secrets/demo-password) stays out of the repo and out of the deployed bundle's source form.
function demoPassword(): string {
  try {
    return readFileSync('.secrets/demo-password', 'utf8').trim()
  } catch {
    throw new Error(
      'Missing .secrets/demo-password. Create it before building: ' +
        'openssl rand -base64 24 > .secrets/demo-password, then create the Demo_User with that ' +
        'same password (aws amplifygen3 local backend user create --email demo@example.com --email-verified).',
    )
  }
}

// The backend URL and publishable key to inline for this build, for every target (local
// included): one path, no runtime fallback (src/backend.ts). AMPLIFY_TARGET_ENV names which
// environment this build is for; "local" (the default, when unset — covers `npm run dev` and a
// plain `npm run build`) uses the local stack's own fixed values. Any other target
// (scripts/build-for-env.sh sets AMPLIFY_TARGET_ENV=preview|production) must supply the real
// deployed values via AMPLIFY_BACKEND_URL/AMPLIFY_BACKEND_PUBLISHABLE_KEY in the environment —
// Checkpoint I's bug was exactly this value being silently absent and a fallback hiding it.
function backendTarget(): { url: string; key: string } {
  const targetEnv = process.env.AMPLIFY_TARGET_ENV ?? 'local'
  if (targetEnv === 'local') {
    return { url: 'http://localhost:3001', key: 'hpk_v1.local' }
  }
  const url = process.env.AMPLIFY_BACKEND_URL
  const key = process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY
  if (!url || !key) {
    throw new Error(
      `Building for AMPLIFY_TARGET_ENV=${targetEnv} but AMPLIFY_BACKEND_URL and/or ` +
        `AMPLIFY_BACKEND_PUBLISHABLE_KEY are not set in the environment. Run ` +
        `\`npm run build:${targetEnv}\`, which reads both from ` +
        `\`aws amplifygen3 backend info -e ${targetEnv}\` first — never build for a non-local ` +
        `target by calling \`vite build\` directly.`,
    )
  }
  return { url, key }
}

const escapeHtml = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
/** Landing text and a meta description in the built HTML, so it reads without JavaScript. React replaces it on load. */
export function landingHtml(html: string): string {
  const steps = STEPS.map((s) => `<li><strong>${escapeHtml(s.label)}</strong>: ${escapeHtml(s.text)}</li>`).join('')
  const content =
    `<main><h1>${escapeHtml(HEADLINE)}</h1><p>${escapeHtml(PROBLEM_LINE)}</p>` +
    `<h2>How it works</h2><ol>${steps}</ol></main>`
  return html
    .replace('</title>', `</title>\n    <meta name="description" content="${escapeHtml(META_DESCRIPTION)}" />`)
    .replace('<div id="root"></div>', `<div id="root">${content}</div>`)
}
const landingInHtml = () => ({ name: 'landing-in-html', transformIndexHtml: landingHtml })
export default defineConfig(() => {
  const { url, key } = backendTarget()
  return {
    plugins: [react(), landingInHtml()],
    build: { outDir: 'dist' },
    // Local only: send /api to the sorting server that `npm run dev:api` starts (server/config.ts, port 8787).
    server: { proxy: { '/api': 'http://127.0.0.1:8787' } },
    define: {
      __DEMO_PASSWORD__: JSON.stringify(demoPassword()),
      __BACKEND_URL__: JSON.stringify(url),
      __BACKEND_PUBLISHABLE_KEY__: JSON.stringify(key),
    },
  }
})

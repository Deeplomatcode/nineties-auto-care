// Bundles the /api server into one file for the Amplify Node.js adapter.
//
// Target: AMPLIFY_TARGET_ENV, exactly "local" for a local build. Any other value, or no value, is a
// deployed build, and then the local stack's address and key are removed from the bundle (see
// server/config.ts). Defaulting to "deployed" is deliberate: forgetting the variable must never
// ship a local default.
//
// Usage: node scripts/build-api.mjs [--outfile <path>]   (default server/dist/index.mjs)
import { build } from 'esbuild'

const args = process.argv.slice(2)
const flag = args.indexOf('--outfile')
const outfile = flag >= 0 && args[flag + 1] ? args[flag + 1] : 'server/dist/index.mjs'
const local = process.env.AMPLIFY_TARGET_ENV === 'local'

await build({
  entryPoints: ['server/index.ts'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  minify: true,
  outfile,
  banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
  define: local ? {} : { 'process.env.API_LOCAL_DEFAULTS': '"off"' },
  logLevel: 'warning',
})
console.log(`Built ${outfile} for a ${local ? 'local' : 'deployed'} target.`)

// The /api server bundle must not carry the local stack's address or key when it is built for a
// deployed target, and must still carry them (so `local` works) when it is built for the local one.
// Builds real bundles into a temporary folder with scripts/build-api.mjs, then reads and runs them.
import { spawn, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'

const ROOT = new URL('..', import.meta.url).pathname
const LOCAL_URL = 'localhost:3001'
const LOCAL_KEY = 'hpk_v1.local'

let dir: string
let deployed: string
let local: string

function build(outfile: string, target: string | undefined) {
  const env: NodeJS.ProcessEnv = { PATH: process.env.PATH }
  if (target !== undefined) env.AMPLIFY_TARGET_ENV = target
  const res = spawnSync(process.execPath, ['scripts/build-api.mjs', '--outfile', outfile], { cwd: ROOT, env, encoding: 'utf8' })
  assert.equal(res.status, 0, res.stderr)
}

const count = (file: string, text: string) => readFileSync(file, 'utf8').split(text).length - 1

/** Starts a bundle with a clean environment plus `extra`, and reports its first output line or exit. */
function run(file: string, extra: Record<string, string>): Promise<{ exited: boolean; output: string }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [file], { env: { PATH: process.env.PATH, ...extra } })
    let output = ''
    const finish = (exited: boolean) => {
      clearTimeout(timer)
      child.kill()
      resolve({ exited, output })
    }
    const timer = setTimeout(() => finish(false), 8000)
    child.stdout.on('data', (d) => {
      output += d
      if (output.includes('api_listening')) finish(false)
    })
    child.stderr.on('data', (d) => (output += d))
    child.on('exit', () => finish(true))
  })
}

describe('server bundle: local-stack defaults', () => {
  before(() => {
    dir = mkdtempSync(join(tmpdir(), 'api-bundle-'))
    deployed = join(dir, 'deployed.mjs')
    local = join(dir, 'local.mjs')
    build(deployed, undefined)
    build(local, 'local')
  })
  after(() => rmSync(dir, { recursive: true, force: true }))

  it('a build with no target holds neither the local address nor the local key', () => {
    assert.equal(count(deployed, LOCAL_URL), 0)
    assert.equal(count(deployed, LOCAL_KEY), 0)
  })

  it('a build for a named non-local target holds neither value', () => {
    const preview = join(dir, 'preview.mjs')
    build(preview, 'preview')
    assert.equal(count(preview, LOCAL_URL), 0)
    assert.equal(count(preview, LOCAL_KEY), 0)
  })

  it('a local build still holds both defaults', () => {
    assert.ok(count(local, LOCAL_URL) >= 1)
    assert.ok(count(local, LOCAL_KEY) >= 1)
  })

  it('the deployed bundle refuses to start without a backend address, even when told the target is local', async () => {
    const out = await run(deployed, { AMPLIFY_TARGET_ENV: 'local', PORT: '48731' })
    assert.equal(out.exited, true)
    assert.match(out.output, /AMPLIFY_BACKEND_URL and AMPLIFY_BACKEND_PUBLISHABLE_KEY must both be set/)
  })

  it('the deployed bundle starts when the address and key are given', async () => {
    const out = await run(deployed, {
      AMPLIFY_BACKEND_URL: 'https://backend.example.test', AMPLIFY_BACKEND_PUBLISHABLE_KEY: 'key-for-test',
      BEDROCK_REGION: 'eu-west-1', BEDROCK_MODEL_ID: 'eu.amazon.nova-lite-v1:0', PORT: '48732',
    })
    assert.ok(out.output.includes('api_listening'), out.output.slice(-300))
  })

  it('the local bundle starts with no address or key when the target is local', async () => {
    const out = await run(local, { AMPLIFY_TARGET_ENV: 'local', AI_FAKE_MODEL: '1', PORT: '48733' })
    assert.ok(out.output.includes('api_listening'), out.output.slice(-300))
  })
})

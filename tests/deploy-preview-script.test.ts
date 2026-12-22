// Offline checks on the preview deploy: the steps run in the right order, the upload is the adapter
// output (.amplify) and not the plain site folder, and nothing here can reach production.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, copyFileSync, rmSync, statSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as { scripts: Record<string, string> }
const script = readFileSync('scripts/deploy-preview.sh', 'utf8')
const commands = script
  .split('\n')
  .filter((line) => line.trim() !== '' && !line.trim().startsWith('#'))
  .join('\n')

test('deploy:preview runs the preview script with the project profile and Region', () => {
  const cmd = pkg.scripts['deploy:preview']
  assert.match(cmd, /AWS_PROFILE=nineties-comp/)
  assert.match(cmd, /AWS_REGION=eu-west-1/)
  assert.match(cmd, /scripts\/deploy-preview\.sh preview$/)
  assert.doesNotMatch(cmd, /production/)
})

test('the script runs the four steps in order', () => {
  const steps = [
    'scripts/build-for-env.sh preview',
    'npm run build:api',
    '@aws-amplifygen3/adapter-nodejs build --entrypoint server/dist/index.mjs --route /api --static-dir dist',
    'aws amplifygen3 deploy --prebuilt .amplify',
  ]
  let last = -1
  for (const step of steps) {
    const at = commands.indexOf(step)
    assert.ok(at > last, `"${step}" is missing or out of order`)
    last = at
  }
})

test('the server bundle is built without a local target', () => {
  assert.match(commands, /env -u AMPLIFY_TARGET_ENV -u API_LOCAL_DEFAULTS npm run build:api/)
})

test('the script stops on the first failure and checks the account before any build', () => {
  assert.match(commands, /set -euo pipefail/)
  assert.ok(commands.indexOf('aws sts get-caller-identity') < commands.indexOf('scripts/build-for-env.sh'))
})

test('the upload is .amplify, never the plain site folder', () => {
  assert.doesNotMatch(commands, /--prebuilt dist/)
  assert.doesNotMatch(pkg.scripts['deploy:preview'], /--prebuilt/)
})

test('the script only deploys preview', () => {
  assert.match(commands, /-e "\$ENV_NAME"/)
  assert.match(commands, /\[ "\$ENV_NAME" != "preview" \]/)
  assert.doesNotMatch(commands, /-e production|--env production/)
})

const ADAPTER = '@aws-amplifygen3/adapter-nodejs build'
const DEPLOY = 'aws amplifygen3 deploy'

test('the adapter gets the preview target and backend values inline, for itself only', () => {
  assert.match(
    commands,
    /AMPLIFY_TARGET_ENV=preview AMPLIFY_BACKEND_URL="\$BACKEND_URL" AMPLIFY_BACKEND_PUBLISHABLE_KEY="\$BACKEND_KEY" npx --no-install @aws-amplifygen3\/adapter-nodejs build/,
  )
  assert.doesNotMatch(script, /export AMPLIFY_/)
  assert.doesNotMatch(script, /\bsource\b|^\s*\. /m)
  assert.doesNotMatch(script, /set -x|set -o xtrace/)
  assert.match(commands, /unset BACKEND_URL BACKEND_KEY/)
  assert.ok(commands.indexOf('unset BACKEND_URL') > commands.indexOf(ADAPTER))
  assert.doesNotMatch(commands, /echo[^\n]*(BACKEND_KEY|PUBLISHABLE)/)
})

test('the temp files come from mktemp and the trap removes them', () => {
  assert.match(commands, /ENV_FILE="\$\(mktemp\)"/)
  assert.match(commands, /trap 'rm -f "\$HOST_FILE" "\$ENV_FILE"' EXIT/)
  assert.match(commands, /build-for-env\.sh preview "\$HOST_FILE" "\$ENV_FILE"/)
})

test('build-for-env writes the env file with mode 600 and never prints the key', () => {
  const src = readFileSync('scripts/build-for-env.sh', 'utf8')
  assert.match(src, /umask 077/)
  assert.match(src, /chmod 600 "\$ENV_FILE"/)
  assert.doesNotMatch(src, /echo[^\n]*\$AMPLIFY_BACKEND_PUBLISHABLE_KEY/)
  assert.doesNotMatch(src, /set -x/)
})

test('build-for-env, run with a stub aws, writes a private env file and does not print the key', () => {
  const root = mkdtempSync(join(tmpdir(), 'nac-bfe-'))
  try {
    mkdirSync(join(root, 'bin'))
    const info = '{"BackendUrl":"https://example-preview.invalid","PublishableKey":"hpk_v1.stubkey"}'
    writeFileSync(join(root, 'bin/aws'), `#!/usr/bin/env bash\necho '${info}'\n`, { mode: 0o755 })
    // npx stub: stops the script right after the env file is written.
    writeFileSync(join(root, 'bin/npx'), '#!/usr/bin/env bash\nexit 0\n', { mode: 0o755 })
    writeFileSync(join(root, 'bin/npm'), '#!/usr/bin/env bash\nexit 0\n', { mode: 0o755 })
    const envFile = join(root, 'env.txt')
    const hostFile = join(root, 'host.txt')
    const r = spawnSync('bash', [join(process.cwd(), 'scripts/build-for-env.sh'), 'preview', hostFile, envFile], {
      encoding: 'utf8',
      env: { ...process.env, PATH: `${join(root, 'bin')}:${process.env.PATH}`, AWS_PROFILE: 'x', AWS_REGION: 'y' },
    })
    assert.equal(r.status, 0, r.stderr)
    assert.equal(statSync(envFile).mode & 0o777, 0o600)
    assert.equal(
      readFileSync(envFile, 'utf8'),
      'AMPLIFY_BACKEND_URL=https://example-preview.invalid\nAMPLIFY_BACKEND_PUBLISHABLE_KEY=hpk_v1.stubkey\n',
    )
    assert.equal(readFileSync(hostFile, 'utf8'), 'example-preview.invalid')
    assert.doesNotMatch(r.stdout + r.stderr, /stubkey/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('the no-localhost check runs after the adapter build and before deploy', () => {
  const adapter = commands.indexOf(ADAPTER)
  const check = commands.indexOf('scripts/check-no-localhost.sh', adapter)
  assert.ok(check > adapter && check < commands.indexOf(DEPLOY))
})

test('the backend host check runs after the adapter build and before deploy', () => {
  const adapter = commands.indexOf(ADAPTER)
  const check = commands.indexOf('scripts/check-backend-host.sh .amplify/static', adapter)
  assert.ok(check > adapter && check < commands.indexOf(DEPLOY))
  assert.match(commands, /build-for-env\.sh preview "\$HOST_FILE"/)
})

function tempProject() {
  const root = mkdtempSync(join(tmpdir(), 'nac-'))
  mkdirSync(join(root, 'scripts'))
  for (const f of ['check-no-localhost.sh', 'check-backend-host.sh']) {
    copyFileSync(join('scripts', f), join(root, 'scripts', f))
  }
  mkdirSync(join(root, 'dist/assets'), { recursive: true })
  writeFileSync(join(root, 'dist/assets/app.js'), 'const a = "https://api.example.test"')
  return root
}
const run = (root: string, script: string, ...args: string[]) =>
  spawnSync('bash', [join(root, 'scripts', script), ...args], { encoding: 'utf8' })

test('check-no-localhost passes on a clean dist and a clean .amplify/static', () => {
  const root = tempProject()
  try {
    assert.equal(run(root, 'check-no-localhost.sh').status, 0)
    mkdirSync(join(root, '.amplify/static/assets'), { recursive: true })
    writeFileSync(join(root, '.amplify/static/assets/app.js'), 'clean')
    assert.equal(run(root, 'check-no-localhost.sh').status, 0)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

for (const [label, value] of [['url', 'localhost:3001'], ['key', 'hpk_v1.local']]) {
  test(`check-no-localhost fails on the local ${label} in dist or .amplify/static`, () => {
    const root = tempProject()
    try {
      mkdirSync(join(root, '.amplify/static/assets'), { recursive: true })
      writeFileSync(join(root, '.amplify/static/assets/app.js'), `x="${value}"`)
      const r = run(root, 'check-no-localhost.sh')
      assert.equal(r.status, 1)
      assert.match(r.stderr, /\.amplify\/static/)
      rmSync(join(root, '.amplify'), { recursive: true })
      writeFileSync(join(root, 'dist/assets/app.js'), `x="${value}"`)
      assert.equal(run(root, 'check-no-localhost.sh').status, 1)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
}

test('check-backend-host passes when the host is in a bundle and fails when missing or empty', () => {
  const root = tempProject()
  try {
    assert.equal(run(root, 'check-backend-host.sh', join(root, 'dist'), 'api.example.test').status, 0)
    assert.equal(run(root, 'check-backend-host.sh', join(root, 'dist'), 'other.example.test').status, 1)
    assert.equal(run(root, 'check-backend-host.sh', join(root, 'dist'), '').status, 1)
    assert.equal(run(root, 'check-backend-host.sh', 'nope', 'api.example.test').status, 1)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('the script clears only .amplify, after the account check and before the build', () => {
  const rmLines = commands.split('\n').filter((l) => /\brm\s+-rf\b/.test(l) && !l.includes('trap '))
  assert.deepEqual(rmLines.map((l) => l.trim()), ['rm -rf -- .amplify'])
  assert.match(commands, /if \[ -f package\.json \] && \[ -f amplify\.jsonc \]; then\n\s*rm -rf -- \.amplify\nfi/)
  const rm = commands.indexOf('rm -rf -- .amplify')
  assert.ok(rm > commands.indexOf('echo "AWS account matches."'))
  assert.ok(rm < commands.indexOf('scripts/build-for-env.sh'))
})

test('rm -rf appears nowhere else in the script', () => {
  assert.equal((script.match(/rm -rf/g) ?? []).length, 1)
})

// Offline checks on the deploy script (preview and production): the steps run in the right order,
// the upload is the adapter output (.amplify) and not the plain site folder, and production is
// refused unless CONFIRM_PRODUCTION is exactly "yes". Nothing here calls AWS: the script runs
// only against stand-in commands in a temporary folder.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, copyFileSync, rmSync, statSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as { scripts: Record<string, string> }
const script = readFileSync('scripts/deploy-env.sh', 'utf8')
const commands = script
  .split('\n')
  .filter((line) => line.trim() !== '' && !line.trim().startsWith('#'))
  .join('\n')

test('deploy:preview runs the deploy script for preview with the project profile and Region', () => {
  const cmd = pkg.scripts['deploy:preview']
  assert.match(cmd, /AWS_PROFILE=nineties-comp/)
  assert.match(cmd, /AWS_REGION=eu-west-1/)
  assert.match(cmd, /scripts\/deploy-env\.sh preview$/)
  assert.doesNotMatch(cmd, /production/)
  assert.doesNotMatch(cmd, /CONFIRM_PRODUCTION/)
})
test('deploy:production runs the same script with the project profile and Region, and no confirmation baked in', () => {
  const cmd = pkg.scripts['deploy:production']
  assert.match(cmd, /^AWS_PROFILE=nineties-comp AWS_REGION=eu-west-1 scripts\/deploy-env\.sh production$/)
  assert.doesNotMatch(cmd, /CONFIRM_PRODUCTION/)
  assert.doesNotMatch(cmd, /--prebuilt/)
})
test('deploy:job:production runs the job script with the project profile and Region, and no confirmation baked in', () => {
  const cmd = pkg.scripts['deploy:job:production']
  assert.match(cmd, /^AWS_PROFILE=nineties-comp AWS_REGION=eu-west-1 scripts\/deploy-job\.sh production$/)
  assert.doesNotMatch(cmd, /CONFIRM_PRODUCTION/)
})

test('the script runs the four steps in order', () => {
  const steps = [
    'scripts/build-for-env.sh "$ENV_NAME"',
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

test('the script deploys only the environment it was given, and only preview or production', () => {
  assert.match(commands, /-e "\$ENV_NAME"/)
  assert.match(commands, /\[ "\$ENV_NAME" != "preview" \] && \[ "\$ENV_NAME" != "production" \]/)
  assert.doesNotMatch(commands, /-e production|--env production|-e preview|--env preview/)
  assert.doesNotMatch(commands, /AMPLIFY_TARGET_ENV=(preview|production)\b/)
})
test('the production check runs before the account check and before any build', () => {
  const guard = commands.indexOf('"${CONFIRM_PRODUCTION:-}" != "yes"')
  assert.ok(guard > 0)
  assert.ok(guard < commands.indexOf('aws sts get-caller-identity'))
  assert.ok(guard < commands.indexOf('scripts/build-for-env.sh'))
})

const ADAPTER = '@aws-amplifygen3/adapter-nodejs build'
const DEPLOY = 'aws amplifygen3 deploy'

test("the adapter gets the environment's target and backend values inline, for itself only", () => {
  assert.match(
    commands,
    /AMPLIFY_TARGET_ENV="\$ENV_NAME" AMPLIFY_BACKEND_URL="\$BACKEND_URL" AMPLIFY_BACKEND_PUBLISHABLE_KEY="\$BACKEND_KEY" npx --no-install @aws-amplifygen3\/adapter-nodejs build/,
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
  assert.match(commands, /build-for-env\.sh "\$ENV_NAME" "\$HOST_FILE" "\$ENV_FILE"/)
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
  assert.match(commands, /build-for-env\.sh "\$ENV_NAME" "\$HOST_FILE"/)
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
// ---- Running the real scripts against stand-in commands (no AWS, no network) ----
// The stand-in `aws` writes one line per call to calls.log. The account numbers are made-up.
const FAKE_ACCOUNT = '000000000001'
function standInProject(opts: { accountMatches: boolean }) {
  const root = mkdtempSync(join(tmpdir(), 'nac-env-'))
  mkdirSync(join(root, 'scripts'))
  mkdirSync(join(root, 'bin'))
  mkdirSync(join(root, '.secrets'))
  for (const f of ['deploy-env.sh', 'deploy-job.sh']) {
    copyFileSync(join('scripts', f), join(root, 'scripts', f))
  }
  writeFileSync(join(root, 'package.json'), '{}')
  writeFileSync(join(root, 'amplify.jsonc'), '{}')
  writeFileSync(join(root, '.secrets/aws-account-id'), (opts.accountMatches ? FAKE_ACCOUNT : '000000000002') + '\n')
  mkdirSync(join(root, 'dist/assets'), { recursive: true })
  writeFileSync(join(root, 'dist/assets/app.js'), 'const a = 1')
  const log = join(root, 'calls.log')
  const stub = (name: string, body: string) =>
    writeFileSync(join(root, name), `#!/usr/bin/env bash\n${body}\n`, { mode: 0o755 })
  stub('bin/aws', `echo "aws $*" >> "${log}"\nif [ "$1" = "sts" ]; then echo ${FAKE_ACCOUNT}; fi`)
  stub('bin/npm', `echo "npm $*" >> "${log}"`)
  stub('bin/sam', `echo "sam $*" >> "${log}"`)
  // npx stands in for the adapter: it records the target it was given and writes .amplify from dist.
  stub(
    'bin/npx',
    `echo "npx target=$AMPLIFY_TARGET_ENV $*" >> "${log}"\nmkdir -p .amplify/static\ncp -R dist/assets .amplify/static/assets`,
  )
  // Stand-ins for the helper scripts: they only record that they ran (and which environment).
  const helper = (name: string, body: string) =>
    writeFileSync(join(root, 'scripts', name), `#!/usr/bin/env bash\n${body}\n`, { mode: 0o755 })
  helper(
    'build-for-env.sh',
    `echo "build-for-env $*" >> "${log}"\necho -n host.example.test > "$2"\nprintf 'AMPLIFY_BACKEND_URL=https://host.example.test\\nAMPLIFY_BACKEND_PUBLISHABLE_KEY=hpk_v1.stub\\n' > "$3"`,
  )
  helper('check-no-localhost.sh', `echo "check-no-localhost" >> "${log}"`)
  helper('check-backend-host.sh', `echo "check-backend-host $*" >> "${log}"`)
  return { root, log }
}
function runScript(root: string, script: string, args: string[], extraEnv: Record<string, string>) {
  const env: Record<string, string | undefined> = {
    ...process.env,
    PATH: `${join(root, 'bin')}:${process.env.PATH}`,
    AWS_PROFILE: 'x',
    AWS_REGION: 'y',
    ...extraEnv,
  }
  if (!('CONFIRM_PRODUCTION' in extraEnv)) delete env.CONFIRM_PRODUCTION
  return spawnSync('bash', [join(root, 'scripts', script), ...args], { encoding: 'utf8', env, cwd: root })
}
const callsOf = (log: string) => {
  try {
    return readFileSync(log, 'utf8').split('\n').filter(Boolean)
  } catch {
    return []
  }
}
for (const scriptName of ['deploy-env.sh', 'deploy-job.sh']) {
  test(`${scriptName} refuses production without CONFIRM_PRODUCTION=yes, before any AWS call`, () => {
    const { root, log } = standInProject({ accountMatches: true })
    try {
      for (const value of [undefined, '', 'YES', 'true', '1', 'yes ', 'no']) {
        const r = runScript(root, scriptName, ['production'], value === undefined ? {} : { CONFIRM_PRODUCTION: value })
        assert.equal(r.status, 1, `value ${JSON.stringify(value)} should be refused`)
        assert.match(r.stderr, /Production deploy refused/)
      }
      assert.deepEqual(callsOf(log), [], 'no command at all may run before the refusal')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
  test(`${scriptName} refuses an unknown environment, before any AWS call`, () => {
    const { root, log } = standInProject({ accountMatches: true })
    try {
      for (const name of ['prod', 'staging', 'Production', 'PREVIEW', 'preview production', '']) {
        const r = runScript(root, scriptName, [name], { CONFIRM_PRODUCTION: 'yes' })
        assert.notEqual(r.status, 0, `"${name}" should be refused`)
      }
      assert.deepEqual(callsOf(log), [])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
  test(`${scriptName} with the confirmation still stops at the account check when the account does not match`, () => {
    const { root, log } = standInProject({ accountMatches: false })
    try {
      const r = runScript(root, scriptName, ['production'], { CONFIRM_PRODUCTION: 'yes' })
      assert.equal(r.status, 1)
      assert.match(r.stderr, /doesn't match/)
      assert.deepEqual(callsOf(log), ['aws sts get-caller-identity --query Account --output text'])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
}
test('deploy-env.sh preview needs no confirmation and deploys .amplify to preview, in order', () => {
  const { root, log } = standInProject({ accountMatches: true })
  try {
    const r = runScript(root, 'deploy-env.sh', ['preview'], {})
    assert.equal(r.status, 0, r.stderr)
    const calls = callsOf(log)
    assert.deepEqual(
      calls.map((c) => c.split(' ').slice(0, 2).join(' ')),
      [
        'aws sts',
        'build-for-env preview',
        'npm run',
        'npx target=preview',
        'check-no-localhost',
        'check-backend-host .amplify/static',
        'aws amplifygen3',
      ],
    )
    assert.equal(calls.at(-1), 'aws amplifygen3 deploy --prebuilt .amplify -e preview')
    assert.doesNotMatch(calls.join('\n'), /production/)
    assert.doesNotMatch(r.stdout + r.stderr, /hpk_v1/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
test('deploy-env.sh preview ignores CONFIRM_PRODUCTION', () => {
  const { root, log } = standInProject({ accountMatches: true })
  try {
    const r = runScript(root, 'deploy-env.sh', ['preview'], { CONFIRM_PRODUCTION: 'no' })
    assert.equal(r.status, 0, r.stderr)
    assert.equal(callsOf(log).at(-1), 'aws amplifygen3 deploy --prebuilt .amplify -e preview')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
test('deploy-env.sh production with the confirmation runs the same steps and deploys .amplify to production', () => {
  const { root, log } = standInProject({ accountMatches: true })
  try {
    const r = runScript(root, 'deploy-env.sh', ['production'], { CONFIRM_PRODUCTION: 'yes' })
    assert.equal(r.status, 0, r.stderr)
    const calls = callsOf(log)
    assert.deepEqual(
      calls.map((c) => c.split(' ').slice(0, 2).join(' ')),
      [
        'aws sts',
        'build-for-env production',
        'npm run',
        'npx target=production',
        'check-no-localhost',
        'check-backend-host .amplify/static',
        'aws amplifygen3',
      ],
    )
    assert.equal(calls.at(-1), 'aws amplifygen3 deploy --prebuilt .amplify -e production')
    assert.doesNotMatch(calls.join('\n'), /preview/)
    assert.doesNotMatch(calls.join('\n'), /--prebuilt dist/)
    assert.equal(calls.find((c) => c.startsWith('check-backend-host')), 'check-backend-host .amplify/static host.example.test')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
test('deploy-env.sh stops before the upload when the packaged site differs from dist', () => {
  const { root, log } = standInProject({ accountMatches: true })
  try {
    // The adapter stand-in copies dist, so make it write a different file instead.
    writeFileSync(
      join(root, 'bin/npx'),
      `#!/usr/bin/env bash\necho "npx" >> "${log}"\nmkdir -p .amplify/static/assets\necho different > .amplify/static/assets/app.js\n`,
      { mode: 0o755 },
    )
    const r = runScript(root, 'deploy-env.sh', ['production'], { CONFIRM_PRODUCTION: 'yes' })
    assert.equal(r.status, 1)
    assert.match(r.stderr, /packaged site differs from dist/)
    assert.doesNotMatch(callsOf(log).join('\n'), /amplifygen3 deploy/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
test('deploy-job.sh preview needs no confirmation and production with it deploys its own stack', () => {
  for (const [env, confirm] of [['preview', {}], ['production', { CONFIRM_PRODUCTION: 'yes' }]] as const) {
    const { root, log } = standInProject({ accountMatches: true })
    try {
      // Stand-ins: backend info returns the two fields the script reads; build:job output is not needed.
      writeFileSync(
        join(root, 'bin/aws'),
        `#!/usr/bin/env bash\necho "aws $*" >> "${log}"\nif [ "$1" = "sts" ]; then echo ${FAKE_ACCOUNT}; fi\nif [ "$2" = "backend" ]; then echo '{"BackendUrl":"https://host.example.test","BranchArn":"arn:aws:example:::branch"}'; fi\n`,
        { mode: 0o755 },
      )
      mkdirSync(join(root, 'functions'))
      writeFileSync(join(root, 'functions/template.yaml'), '')
      writeFileSync(join(root, 'scripts/check-no-secrets.sh'), '#!/usr/bin/env bash\necho "check-no-secrets" >> "' + log + '"\n', { mode: 0o755 })
      const r = runScript(root, 'deploy-job.sh', [env], confirm)
      assert.equal(r.status, 0, r.stderr)
      const calls = callsOf(log)
      const samDeploy = calls.find((c) => c.startsWith('sam deploy')) ?? ''
      assert.match(samDeploy, new RegExp(`--stack-name nineties-auto-care-functions-${env} `))
      assert.match(samDeploy, new RegExp(`ResetTargetEnv=${env}`))
      assert.ok(calls.indexOf('npm run build:job') < calls.indexOf('check-no-secrets'))
      assert.ok(calls.findIndex((c) => c.startsWith('sam validate')) < calls.findIndex((c) => c.startsWith('sam deploy')))
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  }
})
test('deploy-job.sh runs the production check before the account check', () => {
  const src = readFileSync('scripts/deploy-job.sh', 'utf8')
    .split('\n')
    .filter((l) => l.trim() !== '' && !l.trim().startsWith('#'))
    .join('\n')
  assert.ok(src.indexOf('"${CONFIRM_PRODUCTION:-}" != "yes"') > 0)
  assert.ok(src.indexOf('"${CONFIRM_PRODUCTION:-}" != "yes"') < src.indexOf('aws sts get-caller-identity'))
  assert.match(src, /\[ "\$ENV_NAME" != "preview" \] && \[ "\$ENV_NAME" != "production" \]/)
})

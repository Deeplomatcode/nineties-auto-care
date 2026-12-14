// Runs the nightly job once by hand against the LOCAL stack. Not sam local invoke: no Lambda build
// exists yet. Refuses any backend other than localhost, uses placeholder credentials (the local
// stack only checks that a request is signed), and makes no AWS call.
//
// You must say which workshops steps 2 to 4 may touch:
//   npx tsx scripts/run-job-local.mjs --workshop <workshop-id> [--workshop <id> ...]
//   npx tsx scripts/run-job-local.mjs --all-workshops
// The demo reset (step 1) always runs, as it does nightly; it only ever touches the Demo Workshop
// and other workshops the Demo_User owns.
import { createClient } from '@aws-amplifygen3/backend-client-js'
import { runNightlyJob } from '../functions/daily-reminder-job/index.mjs'

const USAGE = 'Usage: npx tsx scripts/run-job-local.mjs --workshop <workshop-id> [--workshop <id> ...] | --all-workshops'
const args = process.argv.slice(2)
const workshopIds = []
let allWorkshops = false
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--workshop' && args[i + 1] && !args[i + 1].startsWith('--')) workshopIds.push(args[++i])
  else if (args[i] === '--all-workshops') allWorkshops = true
  else {
    console.error(`Unknown or incomplete option "${args[i]}".\n${USAGE}`)
    process.exit(1)
  }
}
if (workshopIds.length === 0 && !allWorkshops) {
  console.error(`Say which workshops the job may touch.\n${USAGE}`)
  process.exit(1)
}
if (workshopIds.length > 0 && allWorkshops) {
  console.error(`Use either --workshop or --all-workshops, not both.\n${USAGE}`)
  process.exit(1)
}

const url = process.env.AMPLIFY_BACKEND_URL ?? 'http://localhost:3001'
const host = new URL(url).hostname
if (host !== 'localhost' && host !== '127.0.0.1') {
  console.error(`Refusing to run: ${url} is not the local stack.`)
  process.exit(1)
}
const admin = createClient(url, { awsCredentialsProvider: async () => ({ accessKeyId: 'local', secretAccessKey: 'local' }) })

if (allWorkshops) {
  const { data, error } = await admin.from('workshops').select('id,name').order('name')
  if (error) {
    console.error(`Could not list workshops: ${error.message}`)
    process.exit(1)
  }
  console.log(`About to run steps 2 to 4 for EVERY local workshop (${data.length}): ${data.map((w) => w.name).join(', ')}`)
} else {
  const { data, error } = await admin.from('workshops').select('id,name').in('id', workshopIds)
  if (error) {
    console.error(`Could not read the workshops: ${error.message}`)
    process.exit(1)
  }
  const found = new Set(data.map((w) => w.id))
  const missing = workshopIds.filter((id) => !found.has(id))
  if (missing.length > 0) {
    console.error(`No local workshop with id: ${missing.join(', ')}`)
    process.exit(1)
  }
  console.log(`About to run steps 2 to 4 for: ${data.map((w) => `${w.name} (${w.id})`).join(', ')}`)
}

await runNightlyJob(admin, process.env.RESET_TARGET_ENV ?? 'preview', allWorkshops ? { allWorkshops: true } : { workshopIds })
console.log(JSON.stringify({ level: 'info', step: 'run-job-local', status: 'finished' }))

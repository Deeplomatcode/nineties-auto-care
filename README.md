# Nineties Auto Care

[![Uptime](https://github.com/Deeplomatcode/nineties-auto-care/actions/workflows/uptime.yml/badge.svg)](https://github.com/Deeplomatcode/nineties-auto-care/actions/workflows/uptime.yml)

Built for the AWS **"Amplify Your Ideas"** competition · Category: Commercial Potential.
*All people, phone numbers and vehicle records shown anywhere in this project are fictional.*
## In 60 seconds

**Who it's for.** The owner of a small car workshop, and the people who bring their cars to it.

**The problem.** Customers don't leave a workshop on purpose. They forget the next service, or
they drive more than expected and pass the due mileage before anyone reminds them.

**What the app does.** The workshop keeps its customers, cars and services in one place. Each day
the app works out which cars are due, by date or by mileage, whichever comes first. Staff send the
reminder, handle the reply and book the car in. Customers get a service history that belongs to the car.

**Try it.** Open the live app: https://preview-5n7d--nineties-auto-care.amplify.app
1. On the landing page, tap **Try the live demo**. You are signed in at once, with no sign-up and
   nothing to type, into a Demo Workshop full of fictional data.
2. On the Pit Wall (the home screen), tap **Send on WhatsApp** on any row to see the reminder.
3. Go back to the landing page and tap **Scan a sample passport** to see what a car owner sees.

**What is new**
- **QR service passport.** Each car has a public page behind a QR code. Service records are locked
  once saved. A mistake is fixed by an owner or manager adding a correction as a new entry, so the
  history is never rewritten. The page shows no owner name, phone number or prices.
- **One-tap WhatsApp booking.** The reminder opens in WhatsApp already written, and the adviser
  sends it. No paid messaging API is involved.
- **AI reply sorting, with staff always confirming.** A customer's pasted reply is sorted into
  book, reschedule, unhappy, stop or other. Nothing changes until a staff member confirms. It sorted
  36 of 40 fictional test replies correctly. Only the reply text goes to the model, never a name or
  phone number.
- **Mileage-based due dates.** The app estimates how far each car drives each day and gives a due
  date from mileage as well as time. It sends the reminder for whichever comes first.

**AWS services used**
- **AWS Amplify (Gen 3):** hosts the web app and its small server, and provides the backend.
- **Managed PostgreSQL through Amplify:** stores all records, with row-level security so one
  workshop can never see another's data.
- **Amazon Bedrock (through the Amplify integration):** sorts customer replies, using an EU Nova Lite profile.
- **AWS Lambda:** runs the nightly job that makes the reminders and resets the demo.
- **Amazon EventBridge Scheduler:** starts that job at 02:00 Lagos time each night.

```mermaid
flowchart LR
  Staff["Workshop staff (phone browser)"] --> App["Amplify: web app and API server"]
  Owner["Car owner scans QR"] --> App
  App --> DB[("Amplify PostgreSQL with row-level security")]
  App -->|"reply text only"| AI["Amazon Bedrock (EU Nova Lite)"]
  Sched["EventBridge Scheduler, 02:00 Lagos"] --> Job["AWS Lambda nightly job"]
  Job --> DB
  App -->|"opens WhatsApp with message ready"| WA["WhatsApp (customer's own app)"]
```

**Customers don't leave. They forget.** A Lagos workshop's service adviser used to track visits
in a paper book, so a reminder depended on memory — and a customer with a long commute could
reach their service mileage early, with no reminder until it was already overdue. Nineties Auto
Care gives the workshop one shared record of its customers, vehicles and services, so a
reminder reaches the customer on whichever comes first, date or mileage, with a person
confirming before anything changes — built on AWS Amplify, PostgreSQL and row-level security.

**Live app:** https://preview-5n7d--nineties-auto-care.amplify.app
*(Preview environment. Replaced with the production URL at final submission.)*

## How it was built

The app was built with the AWS Agent Toolkit's AWS Amplify skill (aws-amplify, version 3), used in Kiro (https://kiro.dev), for
every Amplify Gen 3 command. Spec-driven: each part of the build has its own written
requirements, design and task list under `.kiro/specs/`, worked through in checkpoints, each
one built, tested and reviewed before the next began:

1. [`data-foundation`](.kiro/specs/data-foundation): the database schema, roles and row-level
   security.
2. [`records-and-import`](.kiro/specs/records-and-import): customer and vehicle records, service
   history, CSV import and the one-click demo.
3. [`reminder-engine`](.kiro/specs/reminder-engine): the nightly job that creates date and
   mileage reminders, corrects each vehicle's mileage estimate and resets the demo.
4. [`pit-wall-queue`](.kiro/specs/pit-wall-queue): the Pit Wall queue screen, one-tap WhatsApp,
   booking and Mark lost.
5. [`reply-capture-ai`](.kiro/specs/reply-capture-ai): reply sorting. A customer's reply is
   pasted in, AI sorts it into book, reschedule, unhappy, stop or other, and a person confirms
   before anything changes.
6. [`service-passport`](.kiro/specs/service-passport): the public QR service passport page for
   each vehicle, locked service records, corrections by an owner or manager, and re-issuing a
   passport link.

The day-to-day account of what was built and why is in
[`docs/build-diary.md`](docs/build-diary.md).

## Try it in 2 minutes

Click **"Try the live demo"** on the landing page. It signs you in instantly, with no sign-up and
no credentials to type, into a dedicated **Demo Workshop** stocked with realistic fictional data.
The demo account can only ever see and change the Demo Workshop's own data — every other
workshop's rows are invisible to it, enforced by the same row-level security every real workshop
relies on. The Demo Workshop resets to a clean slate every night at 02:00 Lagos time.

Once you're in, in about two minutes you can:

1. **Open the Pit Wall** (the home screen). Every status is present: Overdue, Due soon,
   Contacted, Booked and Lost. Tap **Send on WhatsApp** on a row to see the message preview;
   sending is disabled, with the reason shown, when the customer has no WhatsApp number or hasn't
   given consent. You can also book, change a booking, mark a row lost with a second tap, and
   reopen it. The Workshop Health strip shows the all-time Return rate and Mileage estimate
   accuracy, labelled as fictional demo data.
2. **Open Customers** and search by name, phone or plate.
3. **Open a vehicle's service history** and see its due-status badge — *Overdue*, *Due soon* or
   *OK*, computed from whichever of date or mileage comes first, never colour alone.
4. **Import the sample CSV** (`docs/samples/sample-import.csv`) from the Import screen: watch it
   flag a deliberate duplicate and a deliberate validation error, choose "Skip" or link an
   existing record, and see the import summary.
5. The **mechanic view** hides every customer name, phone number and cost, enforced by database
   policy and proven by an exhaustive test, not a sample — see
   [`tests/mechanic-view.test.ts`](tests/mechanic-view.test.ts).
6. Click **"Scan a sample passport"** on the landing page to open a real service passport for a
   fictional demo car, with its "Service history" and a "Recorded by" stamp on each entry. It
   shows no owner name, phone number or cost.

## Architecture

- **AWS Amplify (Gen 3), Basic plan.** The React + Vite single-page app is built locally and
  deployed with `amplifygen3 deploy --prebuilt`, so Amplify's own build service never runs and no
  build minutes are spent on a deploy.
- **PostgreSQL with row-level security (RLS) on every business table.** Every table carries a
  `workshop_id`, and a policy denies by default — a table with no policy returns nothing, not
  everything. One workshop's staff can never read or write another workshop's rows, regardless of
  role.
- **An atomic save for completed services.** Recording a service, its cost, and the mileage
  reading taken at the visit used to be three separate writes; a `record_service(...)` Postgres
  function now wraps all of them (plus moving the vehicle's own current-mileage figure forward,
  never backward) in one transaction, so a partial failure can never leave an orphaned record.
  The function runs with the caller's own permissions (`SECURITY INVOKER`), so it grants nothing
  RLS does not already grant.
- **Multi-workshop from day one.** The schema, the seed data, and the test suite all assume more
  than one workshop exists side by side; isolation between them is proven by the test suite, not
  just assumed.
- **A nightly reminder job.** An AWS Lambda function, run by Amazon EventBridge Scheduler at
  02:00 Africa/Lagos and defined with AWS SAM (`functions/template.yaml`), calls the Data API as
  `service_role`. In a fixed order it resets the Demo Workshop (one database transaction), writes
  each new reading's mileage-estimate error, recalculates each vehicle's km/day, then queues at
  most one reminder per vehicle's latest service at 30, 14, 7 or 0 days before it is due, by date
  or by estimated mileage, whichever comes first. A failed step is logged and the later steps
  still run, so a demo problem never stops real customers' reminders. Its role can only connect
  to the preview backend and write its own log group.
- **A small set of pure, dependency-free functions** (phone normalisation, plate normalisation,
  CSV row validation, due-status calculation, due-cycle selection, lead times, km/day tiers,
  estimate error) carry every business rule that benefits from being tested exhaustively, and
  run identically in the browser, in the nightly job and under the test suite.

## Security model, in plain words

- **Four roles per workshop:** `owner`, `manager`, `service_adviser`, `mechanic`. Role gates are
  enforced by database policy, not only by what the screen shows — a mechanic's own client
  cannot reach customer, consent or cost data even by calling the API directly.
- **A mechanic sees vehicles and service history only.** No customer name, phone number, consent
  status or cost figure is ever selected by any query the mechanic's screen issues, let alone
  rendered — checked by an exhaustive, not sampled, test against every query that screen makes.
- **Consent is append-only.** A consent decision is inserted, never updated or deleted; the
  customer's current status is always read from the latest decision on record, so there is no
  "silently edited" consent history. Consent is kept per channel (WhatsApp, SMS, email): a
  decision recorded on the customer page or by CSV import is written to all three channels in one
  insert, and the database refuses to mark a reminder sent on a channel the customer hasn't
  agreed to.
- **The demo account is contained, not just hidden.** While signed in as the demo user, the app
  hides every account-settings control and the "set up a new workshop" entry point, regardless of
  that account's real membership count — but this is a UI-level mitigation, not a backend
  permission removed. See **Known gaps** below for what that does and doesn't cover.
- **No real customer data anywhere** — not in code, not in tests, not in the demo. Every seeded
  phone number is `+234 800 000 0xxx`, every email `@example.com`, every demo plate starts `DEM`.

### Known gaps (honest, by design)

- **The demo is a shared public account.** It resets every night at 02:00 Lagos time, so until
  then you may see changes other visitors made.
- Customers whose consent was saved before 15 Dec may carry old `'app'` consent rows. Sending to
  them is still blocked correctly, but the nightly job can queue a reminder for them. No real
  customers exist yet.
- A full analysis of this trade-off and its mitigations lives in the project's own design
  documentation and build diary (`docs/build-diary.md`), not here.

## What to install first

- **Node.js and npm.** It was built and tested with Node.js 26 and npm 11.
- **The AWS CLI, version 2,** with the Amplify commands (`aws amplifygen3 ...`). Every local
  command below uses it. The local commands need no AWS account sign-in.
- **Docker Desktop (or another Docker runtime), running.** The local backend (the PostgreSQL
  database, sign-in and the Data API) runs in Docker containers, so the database is not installed
  on your machine directly.

## Running it locally

```bash
npm install
mkdir -p .secrets
printf %s "$(openssl rand -base64 24)" > .secrets/demo-password   # once; the file is git-ignored
aws amplifygen3 local run  # boots the local Postgres + auth backend AND the Vite dev server together
npm test                   # full test suite (see "Testing", below), in a separate terminal
npm run build               # production build -> dist/
```


`local run` is the one command: it starts the local backend, applies any pending migration, then
runs the frontend's own dev server in the foreground, because the backend only trusts the dev
server that `local run` itself started. Running the backend and `npm run dev` apart is not
supported.

### Load the demo data and create the local demo login

Run these in a second terminal while `local run` is going. The demo password is read from
`.secrets/demo-password`, a local file that is never committed. The app reads it when the dev
server starts and when it is built, so the file must exist before `local run`. Do not print it or
paste it anywhere.

```bash
cat .secrets/demo-password | aws amplifygen3 local backend user create --email demo@example.com --email-verified
aws amplifygen3 local backend seed --file seed-demo-workshop.sql
```

Create the demo user first. The seed file runs the same function as the nightly demo reset, which
fills the fictional Demo Workshop and gives the demo user access to it. After that, **"Try the
live demo"** on the local landing page signs in as that user.

## Testing

- **1328 tests** pass as of 29 Dec 2026, run with `npm test`
  (`tsx --test --test-concurrency=1`, deliberately not run in parallel — several tests touch the
  same seeded rows). This count will grow with each later spec; look at the test runner's own
  summary line for the current total rather than treating this number as fixed.
- **Three layers:** pure-function property tests (phone/plate normalisation, CSV row validation,
  due-status, the service-interval cap, due-cycle selection, lead times, km/day tiers, estimate
  error) run hundreds of generated cases per rule with
  [fast-check](https://fast-check.dev/); example tests cover fixed, named scenarios (a specific
  seeded vehicle's due status, a specific role's screen); integration tests run against a real
  local Amplify Gen 3 backend as a real signed-up test user, and clean up every row and user they
  create, pass or fail.
- Role-boundary and row-level-security claims are backed by tests that attempt the forbidden
  action and assert it is rejected — not only by a comment saying it would be.
- **AI reply sorting accuracy:** 90% (36/40) on 40 fictional replies, Nova Lite, 22 Dec 2026; Pidgin 12/12; mileage 5/5; all misses were 'other'. Prompt_Version v1. Reproduce with `npm run eval:replies` (a separate command, not part of `npm test`). Staff confirm every reply before anything changes.

## How the AWS Amplify skill was used
This app was built with the AWS Agent Toolkit's AWS Amplify skill (aws-amplify, version 3), used in Kiro. Where its guidance shaped this repo:
- **Node.js adapter deploy:** `@aws-amplifygen3/adapter-nodejs` packages the site plus the `/api` server
  (`amplify.jsonc`, `scripts/deploy-env.sh`), and the `.amplify` folder is uploaded prebuilt with
  `deploy --prebuilt` (`references/getting-started.md`, `references/deployment-ci-cd.md`).
- **Migrations and backup:** `local migration create` and `local migration apply` locally, the deploy applies
  `migrations/` to preview, `migration list --env preview` confirms none are pending, and `db dump --env preview`
  was run before a deploy (`references/backend-migrations-create.md`, `references/backend-migrations-applied.md`,
  `references/backend-database-cloud.md`).
- **Bedrock integration:** `aws amplifygen3 integration connect bedrock --arn`, pinned to the Nova Lite EU
  inference profile, which supplies `BEDROCK_REGION` and `BEDROCK_MODEL_ID` to the server
  (`references/integration-aws.md`, `references/integration-overview.md`).
- **Runtime logs:** `aws amplifygen3 logs get -e preview --log-type runtime` read the /api server's one-line request logs, which showed a failed sort and, after the parser fix, a sorted one (`references/logs.md`).
- **Database checks:** `aws amplifygen3 db query --env preview`, used for read-only SELECT checks
  (`references/backend-database-cloud.md`).
## Honest limits

This is a build done in order. The Pit Wall queue, one-tap WhatsApp, booking and Mark lost are
built, and so is AI reply sorting with paste reply capture (Spec 4b), now running on the preview
environment. The public QR service passport is built too, and is live on the preview environment. Not yet built:
- **Android Share** as a way to bring a customer's reply in. Replies are pasted in today.
- Working offline (a stated stretch goal, not committed). The Pit Wall shows an offline banner and
  disables its actions, but there is no offline queue.
- A nightly job that skips cycles that already have a booking.
- Invite-only: staff accounts are created by an operator; an in-app 'Add a team member' screen comes after the competition.
All data in this build — the demo workshop included — is fictional. No real workshop, customer,
or phone number has ever been entered into this project.

## Made for Lagos workshops. Designed for any workshop.

The product is built first for a Lagos workshop's own day-to-day Nigerian English, phone numbers
and WhatsApp habits — but nothing about a specific country is hard-coded into the rules
themselves. A workshop's country is its own setting (`workshops.country_code`, defaulting to
Nigeria), and phone normalisation reads that setting from a small per-country table
(`COUNTRY_RULES` in `src/lib/normalisePhone.ts`) rather than assuming a `+234` prefix anywhere in
the logic. Adding a new country today is one more table entry, not a new code path. The same
principle will extend to messaging and data-residency rules as later specs build them.

## License

Licensed under the [Apache License 2.0](LICENSE).

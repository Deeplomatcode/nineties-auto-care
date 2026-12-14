# Requirements Document

## Introduction

Spec 3 (Reminder Engine) builds the daily scheduled job that finds vehicles due for a service,
by date or by estimated mileage, and turns each one into a queued reminder — the first half of
the product's closed loop (`docs/product-spec.md` §2: Remind → Reply → AI understands → Action →
Customer returns (or not) → System learns). It also recomputes each vehicle's own mileage
estimate from real readings as they arrive (D23's three-tier fallback, already partly built in
Spec 2), and uses the same daily run to reset the public demo to a clean slate every night and to
keep the Amplify Basic-plan backend active.

This spec runs as one AWS Lambda function on an Amazon EventBridge Scheduler schedule (D9,
recorded in the user's own project decision log alongside D23, and added to
`docs/product-spec.md` §10 by this spec: "one AI feature via Amplify's Bedrock integration plus
one scheduled daily job (Lambda + EventBridge Scheduler); no other new AWS services"), calling
the Amplify Gen 3 Data API as `service_role`, exactly the pattern Spec 1's test suite and build
diary already verified works against a real deployed backend (`service_role` client,
SigV4-signed, `awsCredentialsProvider`, no publishable key). This is the first Lambda and the
first EventBridge Scheduler schedule this project adds; no other AWS service is added without
asking first.

Out of scope for this spec (later specs, per `docs/product-spec.md` §9): the Pit Wall dashboard
UI, the "Send on WhatsApp" action itself (reminders are created with `status = 'queued'`; sending
stays a manual, staff-initiated click-to-chat action, built in Spec 4), Share/paste reply capture,
AI reply sorting, and the QR passport page. This spec creates reminder rows and recomputes
mileage estimates; it does not render them beyond what Spec 2's due-status badge already shows
from `service_records.next_due_date`/`next_due_mileage` (unchanged by this spec).

No new migration this spec proposes is applied until the user approves it separately, per the
project's standing rule. Every migration this spec needs is shown in full before any approval is
requested.

Decisions already given by the user and reflected here:

- The daily job is a Lambda function on an EventBridge Scheduler schedule (SAM or an equivalent
  infrastructure-as-code definition), running once a day at approximately 02:00 Africa/Lagos
  (chosen to land well clear of the dashboard's own 07:00 Lagos reminder-sending window the
  product spec names, so the day's reminders exist before a service adviser's morning starts).
- **Only the latest service record defines a vehicle's Due_Cycle.** For each vehicle, the one
  `service_records` row with `status` other than `cancelled` that is latest by
  `last_service_date`, then by `created_at` as a tie-breaker, is that vehicle's current
  Due_Cycle. Every older, non-cancelled `service_records` row for that vehicle is never
  considered: no Reminder is ever created from it, in this run or any future one.
- **Due calculation reduces both triggers to a single "effective days to due" figure, and only
  the most urgent unreached lead time is used:**
  - Effective days to due by date = days from now to `next_due_date` (negative when overdue).
  - Effective days to due by mileage = (`next_due_mileage` − Estimated_Current_Mileage) ÷
    `vehicles.km_per_day` (negative when the estimate already exceeds `next_due_mileage`).
  - The Due_Cycle's overall effective days to due is the smaller of the two figures that apply
    (a cycle with no `next_due_mileage`, or no confirmed reading to estimate from, uses the
    date figure alone; a cycle with no `next_due_date` uses the mileage figure alone).
  - The Reminder_Job creates at most one Reminder per Due_Cycle per run: for the smallest
    Lead_Time `L` in `{30, 14, 7, 0}` such that the effective days to due is ≤ `L`, and only if
    no Reminder with `lead_days` ≤ `L` already exists for that Due_Cycle. The job never
    back-fills a larger, already-missed lead time once a smaller one has fired — reaching lead 0
    (overdue or at/after the due point) is recorded once, not once per day it remains true.
  - `trigger` records whichever of the date or mileage figure was the smaller (the one that
    actually produced the effective days to due); a tie is recorded as `trigger = 'date'`.
- **Self-correcting `km_per_day` (D23):** (1) the vehicle's own `odometer_readings` history, once
  it has enough confirmed readings to compute a trend — defined precisely as **at least 2
  confirmed readings at least 14 days apart** (see Requirement 5's own acceptance criteria for
  the exact rule and its reasoning, including how an implausible pair of readings is clamped
  rather than trusted outright); (2) the workshop's own average `km_per_day` for vehicles sharing
  the same `vehicle_use`, once at least 5 such vehicles in the workshop have their own tier-1
  history; (3) the fixed constant for that `vehicle_use` in `src/lib/kmPerDay.ts`. The job stores
  which tier produced the value it used (`vehicles.km_per_day_source`).
- **Mileage estimate error, written once per new reading, using the `km_per_day` value from
  *before* this run's own recomputation:** when a vehicle has a previously confirmed
  `odometer_readings` row R1 and a newer confirmed row R2 arrives, the job computes
  `estimate = R1.reading_km + km_per_day_before_this_run × (days between R1.read_at and
  R2.read_at)`, using the `vehicles.km_per_day` value as it stood at the start of this run —
  **before** this same run recomputes it — and writes
  `R2.error_pct = (R2.reading_km − estimate) ÷ R2.reading_km × 100`. Using the pre-run value,
  not a value this run derives partly from R2 itself, means R2 never influences the estimate its
  own error is measured against. This is written once, only when `R2.error_pct` is currently
  null, by the next Reminder_Job run after R2 is inserted — never recomputed once set, and never
  computed for the very first confirmed reading a vehicle has (there is no R1 to estimate from).
  This feeds a future "mileage estimate accuracy" figure (`docs/design-system.md` §5, Workshop
  Health strip) — this spec computes and stores the figure; a later spec displays it.
- Reminder lead times are 30/14/7/0 days, configurable (not hard-coded in a way that requires a
  new deployment to change), restricted to the four values `reminders.lead_days` already
  constrains to in Spec 1's schema. A Reminder is only ever created for a customer whose current
  `service_reminders` consent (via Spec 1's `current_consents` view) is `given`. A created
  Reminder's `status` is `queued`; nothing in this spec ever sets it to `sent` or later.
- **Nightly order, in one run:** (1) reset the demo to a clean slate; (2) write
  `odometer_readings.error_pct` for every reading that qualifies, using each vehicle's
  `km_per_day` as it stood before this run; (3) recompute every vehicle's `km_per_day`; (4)
  create reminders — in that order, so error is always measured against the estimate a reading
  actually had to beat, never against a figure the same run already revised using that reading,
  and so a freshly reseeded Demo Workshop already has its own due/overdue spread and its own
  fresh reminders by the time the same run finishes, rather than reminders computed against data
  about to be wiped.
- **Demo reset, per environment, configured, not hard-coded to one environment:** runs against
  the Preview_Environment now; the same job, pointed at `production` by configuration, runs it
  there too once the project reaches submission and a production deployment exists. The reset
  never touches any workshop other than the Demo_Workshop and workshops the Demo_User owns, in
  whichever single environment that run's configuration names — it never reaches across
  environments and never touches a non-demo workshop in the environment it does run against.
  It deletes every row in the Demo_Workshop and in any other workshop the Demo_User has created,
  then reseeds `seed-demo-workshop.sql` (whose dates are already relative to `now()`/
  `current_date`). It restores the Demo_User's password to the exact value the currently
  deployed app bundle was built with — never rotates it to a new value, since the bundle has that
  value baked in at build time and cannot be told a new one without a rebuild and redeploy. Where
  that value is read from on the server side is an open proposal in this spec's design, for the
  user's approval (see Requirement 8).
- The existing GitHub Actions uptime workflow (`.github/workflows/uptime.yml`) is extended to
  also sign in as the Demo_User against the preview backend on every scheduled run, and fail the
  workflow (triggering the user's existing phone/email alerting) if that sign-in does not
  succeed, without ever printing the password.
- **Least privilege, named explicitly for every principal this spec adds:** the Reminder_Job's
  own execution role; the EventBridge Scheduler's own role, which may only invoke this one
  Lambda function and nothing else; and whatever role or credential the documented manual
  password-restore path uses, scoped to only what that path needs. Each is named and justified
  in this spec's design, not left implicit.
- **Backend-pause prevention is whatever the skill's own documentation supports**, stated
  honestly rather than assumed: see Requirement 10.
- Build and test locally first (against the Local_Stack); deploy to `preview` only in the final
  checkpoint, after the user's explicit go-ahead, using `npm run deploy:preview` exactly as
  Spec 2 established — this spec does not introduce a new deploy path for the frontend.

## Glossary

- **Reminder_Job**: The AWS Lambda function this spec builds, run on a schedule by
  Scheduled_Trigger.
- **Scheduled_Trigger**: The Amazon EventBridge Scheduler schedule that invokes the Reminder_Job
  once a day at approximately 02:00 Africa/Lagos.
- **Service_Role_Caller**: A caller that signs Data API requests with AWS credentials and no
  publishable key, running as the database role `service_role`, which bypasses RLS — the identity
  the Reminder_Job uses for every Data API call it makes (matching Spec 1's existing term and
  pattern).
- **Due_Cycle**: For one vehicle, the single `service_records` row with `status` other than
  `cancelled` that is latest by `last_service_date`, then `created_at`. A vehicle has at most one
  Due_Cycle at a time; every older, non-cancelled `service_records` row for that vehicle is not a
  Due_Cycle and is never considered by the Reminder_Job.
- **Due_Date**: A Due_Cycle's `service_records.next_due_date`.
- **Due_Mileage**: A Due_Cycle's `service_records.next_due_mileage`.
- **Estimated_Current_Mileage**: `last confirmed odometer_readings.reading_km` + `vehicles.km_per_day`
  × (days elapsed since that reading's `read_at`), computed by the Reminder_Job once per vehicle
  per run. Never written to `vehicles.current_mileage` (that column is only ever moved by a real
  reading, per Spec 2's `record_service` design); used only in-memory by the Reminder_Job to
  decide whether a lead point has been reached.
- **Effective_Days_To_Due**: For a Due_Cycle, the smaller of (a) days from now to Due_Date and
  (b) (Due_Mileage − Estimated_Current_Mileage) ÷ `vehicles.km_per_day`, considering only
  whichever of (a)/(b) actually applies (has the data it needs); negative once overdue by either
  measure.
- **Km_Per_Day_Tier**: One of the three values `vehicles.km_per_day_source` already constrains to
  (`own_history`, `workshop_average`, `default`), per D23. Tier 1 (`own_history`) applies only
  when a vehicle has "enough" history per Requirement 5.1 (at least 2 confirmed
  `odometer_readings` at least 14 days apart) and the resulting rate passes the clamp in
  Requirement 5.2.
- **Lead_Time**: One of the four values `reminders.lead_days` already constrains to (30, 14, 7,
  0).
- **Consent_Given**: A customer whose `current_consents` row for `(customer, channel, purpose =
  'service_reminders')` has `status = 'given'` (Spec 1's existing view, unchanged).
- **Demo_Workshop**, **Demo_User**: As defined in the `records-and-import` spec — the dedicated
  workshop and sign-in user behind "Try the live demo", unchanged in shape by this spec.
- **Demo_Reset**: The part of the Reminder_Job's daily run that deletes every row belonging to
  the Demo_Workshop and to any other workshop the Demo_User owns, in one configured environment,
  then reseeds `seed-demo-workshop.sql`.
- **Demo_Password_Store**: Wherever the Demo_User's current password is kept on the server side
  so the Reminder_Job can read and re-set it without rotating its value — an open proposal in
  this spec's design, for the user's approval.
- **Demo_Login_Health_Check**: The extension to the existing uptime GitHub Actions workflow that
  signs in as the Demo_User against the Preview_Environment on every scheduled run.
- **Mileage_Estimate_Error**: `odometer_readings.error_pct`, written once per new confirmed
  reading R2 that has an earlier confirmed reading R1 for the same vehicle, per the formula in
  Requirement 6, using the `km_per_day` value from before that same run's own recomputation.
- **Local_Stack**, **Preview_Environment**, **Business_Table**, **Workshop**, **Member**, **Role**,
  **Signed_In_User**, **Delivery_Process**: As defined in the `data-foundation` spec, unchanged.

## Requirements

### Requirement 1: Scheduled Lambda invocation

**User Story:** As a workshop owner, I want due reminders to appear automatically every day with
no manual step, so that staff never have to remember to check.

#### Acceptance Criteria

1. THE Reminder_Job SHALL run as an AWS Lambda function.
2. THE Scheduled_Trigger SHALL invoke the Reminder_Job once per day at approximately 02:00
   Africa/Lagos.
3. THE Reminder_Job SHALL call the Data API only as a Service_Role_Caller, using AWS credentials
   and no publishable key, matching Spec 1's existing `service_role` pattern.
4. THE Delivery_Process SHALL define the Reminder_Job's infrastructure (the Lambda function, its
   execution role, and the Scheduled_Trigger) as code, reviewed by the user before it is deployed.
5. THE Delivery_Process SHALL NOT add any AWS service beyond Amplify, the Amplify Bedrock
   integration, this one Lambda function and this one EventBridge Scheduler schedule, without
   asking the user first.
6. THE Reminder_Job's execution role SHALL be granted only the IAM permissions it needs
   (`amplifygen3:Connect` on the Preview_Environment's branch, permission to write its own
   CloudWatch Logs, and nothing else), per the project's least-privilege rule.
7. THE Scheduled_Trigger's own IAM role SHALL be permitted to invoke only the Reminder_Job
   function, and no other resource.

### Requirement 2: Due Cycle selection

**User Story:** As a service adviser, I want a vehicle's reminders to come only from its most
recent service, so that a stale, superseded record never generates a confusing extra reminder.

#### Acceptance Criteria

1. FOR each vehicle with at least one non-cancelled `service_records` row, THE Reminder_Job SHALL
   select exactly one Due_Cycle: the non-cancelled row latest by `last_service_date`, then by
   `created_at` where `last_service_date` ties.
2. THE Reminder_Job SHALL NOT create a Reminder from any `service_records` row that is not the
   vehicle's current Due_Cycle, even if that older row's own `next_due_date` or
   `next_due_mileage` would otherwise qualify.
3. THE Reminder_Job SHALL NOT consider a `service_records` row with `status = 'cancelled'` when
   selecting a Due_Cycle.

### Requirement 3: Due calculation by date or mileage, whichever comes first

**User Story:** As a workshop owner, I want a reminder to fire by whichever comes first, date or
mileage, so that a high-mileage customer is not reminded too late.

#### Acceptance Criteria

1. THE Reminder_Job SHALL compute Estimated_Current_Mileage as the vehicle's last confirmed
   `odometer_readings.reading_km` plus `vehicles.km_per_day` multiplied by the number of days
   elapsed since that reading's `read_at`.
2. THE Reminder_Job SHALL compute a Due_Cycle's Effective_Days_To_Due as the smaller of the
   date-based and mileage-based figures, considering only whichever figure's required data
   (Due_Date for the date figure; Due_Mileage and a confirmed `odometer_readings` row for the
   mileage figure) is actually present.
3. WHEN both the date-based and mileage-based figures are available and equal, THE Reminder_Job
   SHALL record `trigger = 'date'`.
4. WHEN only one of the two figures is available, THE Reminder_Job SHALL use that figure alone as
   the Effective_Days_To_Due and record its corresponding `trigger`.
5. THE Reminder_Job SHALL NOT compute a mileage-based figure for a vehicle with no confirmed
   `odometer_readings` row.

### Requirement 4: Reminder creation, one per cycle per run, no back-filling

**User Story:** As a service adviser, I want exactly one, most-urgent reminder per vehicle per
run, so that I never see a flood of outdated lead times for the same car.

#### Acceptance Criteria

1. FOR each Due_Cycle whose customer is Consent_Given, THE Reminder_Job SHALL find the smallest
   Lead_Time `L` in `{30, 14, 7, 0}` such that the Due_Cycle's Effective_Days_To_Due is less than
   or equal to `L`.
2. WHEN such an `L` exists and no `reminders` row for that Due_Cycle already has `lead_days` ≤
   `L`, THE Reminder_Job SHALL create exactly one `reminders` row with `status = 'queued'`,
   `lead_days = L`, the `trigger` identified by Requirement 3, and `due_on` set to Due_Date (or
   left null when the Due_Cycle has no Due_Date).
3. WHEN a `reminders` row for that Due_Cycle already exists with `lead_days` ≤ `L`, THE
   Reminder_Job SHALL NOT create a new Reminder for that Due_Cycle in that run, regardless of
   whether `L` itself already has a row.
4. THE Reminder_Job SHALL NOT create a Reminder for any Lead_Time larger than the smallest
   unreached one found by Requirement 4.1 — it never back-fills a lead time the Due_Cycle has
   already passed without a Reminder having been created for it.
5. THE Reminder_Job SHALL create at most one `reminders` row per Due_Cycle per run.
6. THE Reminder_Job SHALL NOT create a Reminder for a Due_Cycle whose customer's Consent_Given is
   false (status `withdrawn` or no consent row at all).
7. THE Reminder_Job SHALL NOT change a Reminder's `status`, `outcome`, `sent_at`, `channel` or
   `booked_for` for a Reminder it did not just create; those remain staff-driven, unchanged from
   Spec 1's existing grants, and are Spec 4's territory to act on.

### Requirement 5: Self-correcting km/day (D23), computed before reminders each run

**User Story:** As a workshop owner, I want mileage estimates to improve automatically from real
readings, so that reminders stay accurate without anyone tuning a setting.

#### Acceptance Criteria

1. THE Reminder_Job SHALL treat a vehicle as having "enough" tier-1 history when it has at least
   2 confirmed `odometer_readings` rows whose `read_at` values are at least 14 days apart (the
   earliest and latest confirmed readings, if more than 2 exist). Two readings closer together
   than 14 days produce a trend too noisy to trust over a daily job's own time horizon (a single
   bad or mistimed reading can swing a short-baseline rate wildly); 14 days is also the smallest
   of the four Lead_Time values other than 0, so a vehicle reaches "enough" history on roughly
   the same cadence the job itself cares about distances over.
2. THE Reminder_Job SHALL clamp an implausible tier-1 rate before storing or using it: a computed
   `km_per_day` below 0 or above 1000 (a generous upper bound for any plausible vehicle use, well
   above the fleet-tier default of 90) SHALL be rejected for tier 1, and THE Reminder_Job SHALL
   fall through to tier 2 or tier 3 for that vehicle instead, exactly as it would if tier 1's
   history were insufficient.
3. BEFORE creating any Reminder in a run, and AFTER writing `odometer_readings.error_pct` for
   this run (Requirement 6), THE Reminder_Job SHALL compute each vehicle's `km_per_day` using
   D23's three-tier fallback, in order: (1) the vehicle's own `odometer_readings` history, per
   Requirement 5.1 and 5.2; (2) the workshop's own average `km_per_day` for vehicles sharing the
   same `vehicle_use`, once at least 5 such vehicles in the workshop have their own tier-1
   history; (3) the fixed constant for that `vehicle_use` in `src/lib/kmPerDay.ts`.
4. WHEN the Reminder_Job computes a vehicle's `km_per_day` from a tier other than the one
   currently stored in `vehicles.km_per_day_source`, THE Reminder_Job SHALL update both
   `vehicles.km_per_day` and `vehicles.km_per_day_source` to match the tier actually used.
5. THE Reminder_Job SHALL NOT write to `vehicles.current_mileage` from an estimate; that column
   SHALL only ever change from a real confirmed reading, unchanged from Spec 2's `record_service`
   behaviour.

### Requirement 6: Mileage estimate error, written once, before km/day is recomputed

**User Story:** As a developer, I want each mileage estimate's real error captured once a real
reading arrives, so that a future "mileage estimate accuracy" figure has real data to show, and
so that a reading's own error is never measured against an estimate the same run already revised
using that reading.

#### Acceptance Criteria

1. AT the start of each run, BEFORE Requirement 5's `km_per_day` recomputation step runs, WHEN a
   vehicle has an earlier confirmed `odometer_readings` row R1 and a later confirmed row R2 with
   `error_pct` currently null, THE Reminder_Job SHALL compute
   `estimate = R1.reading_km + km_per_day_before_this_run × (days between R1.read_at and
   R2.read_at)`, using `vehicles.km_per_day` as it stood before this run's own recomputation, and
   set `R2.error_pct = (R2.reading_km − estimate) ÷ R2.reading_km × 100`.
2. THE Reminder_Job SHALL NOT use a `km_per_day` value this same run has already recomputed when
   computing `error_pct` for that run — the value used SHALL be the one read at the start of the
   run, before Requirement 5 changes it.
3. THE Reminder_Job SHALL NOT recompute or overwrite an `odometer_readings.error_pct` value that
   is already non-null.
4. THE Reminder_Job SHALL NOT compute an `error_pct` for a vehicle's first confirmed
   `odometer_readings` row, since no earlier confirmed reading exists to estimate from.

### Requirement 7: Configurable lead times

**User Story:** As a developer, I want the lead times configurable without a redeploy, so that
the product owner can tune them from experience without needing a new Lambda build.

#### Acceptance Criteria

1. THE Reminder_Job SHALL read its set of Lead_Time values from configuration, not a hard-coded
   literal in its handler code.
2. WHEN a configured Lead_Time value is outside the set `{30, 14, 7, 0}` that Spec 1's
   `reminders.lead_days` check constraint allows, or the setting is not a list of whole numbers,
   THE Reminder_Job SHALL log a clear error naming the bad value before any reminder is created,
   SHALL use the default set `{30, 14, 7, 0}` for that run, and SHALL end the run as failed so the
   misconfiguration is visible. It SHALL NOT fail partway through a run on an insert the database
   rejects.

### Requirement 8: Job idempotency

**User Story:** As a developer, I want the job safe to re-run, so that a retried or manually
re-triggered run never corrupts data or double-creates reminders.

#### Acceptance Criteria

1. WHEN the Reminder_Job is run twice in immediate succession with no new data inserted in
   between, THE second run SHALL create zero new `reminders` rows and SHALL leave every existing
   `reminders`, `vehicles.km_per_day`/`km_per_day_source`, and `odometer_readings.error_pct`
   value unchanged.
2. WHEN a vehicle's Due_Cycle is replaced by a new one (a new `service_records` row created after
   a completed visit), THE Reminder_Job SHALL treat the new Due_Cycle's Lead_Times as not yet
   reached, independently of the previous Due_Cycle's own Reminders.

### Requirement 9: Nightly demo reset, per environment

**User Story:** As a judge or visitor, I want the demo to look freshly reset every time I try it,
so that other people's exploration never leaves it in a confusing state for me.

#### Acceptance Criteria

1. THE Demo_Reset SHALL run against exactly one environment per run, named by configuration, not
   hard-coded to a single environment in the Reminder_Job's own code.
2. THE Demo_Reset SHALL run against the Preview_Environment until a production deployment exists,
   and against the production environment once the project reaches submission, per the same
   configuration.
3. WHERE the Reminder_Job runs its Demo_Reset step, THE Reminder_Job SHALL delete every row
   belonging to the Demo_Workshop and to any other Workshop the Demo_User owns, in that run's
   configured environment only.
4. THE Reminder_Job SHALL NOT delete or modify any row belonging to any Workshop other than the
   Demo_Workshop and workshops the Demo_User owns, in any environment.
5. AFTER deleting the Demo_Workshop's rows, THE Reminder_Job SHALL reseed `seed-demo-workshop.sql`
   unchanged, so the Demo_Workshop returns to exactly its documented fictional starting state.
6. THE Reminder_Job SHALL NOT read, restore, change or generate the Demo_User's password. The
   automatic restore was dropped (D29 withdrawn: no narrow IAM action exists for it). The password
   SHALL be restored by hand, when the Demo_Login_Health_Check reports a failed sign-in, using
   the restore procedure that Checkpoint G adds to `docs/build-diary.md`, which sets the value
   held in `.secrets/demo-password` and never generates a new one.
7. WITHIN one run, THE Reminder_Job SHALL perform its steps in this order: (1) Demo_Reset; (2)
   writing `odometer_readings.error_pct` (Requirement 6); (3) recomputing `km_per_day`
   (Requirement 5); (4) creating Reminders — so a freshly reseeded Demo_Workshop receives its own
   due/overdue spread and its own fresh reminders within the same run, and so error is always
   measured against the estimate a reading actually had to beat.
8. THE Demo_Reset SHALL NOT run against the Local_Stack as part of a scheduled trigger (a
   developer may still run the equivalent steps by hand locally, unchanged from Spec 2).

### Requirement 10: Where the demo password is stored for the job to read

**User Story:** As a developer, I want the Reminder_Job able to read the demo password without a
new secret-management problem, so that the nightly reset actually restores a usable password.

#### Acceptance Criteria

1. THE Delivery_Process SHALL propose, in this spec's design, where the Demo_User's current
   password is stored so the Reminder_Job can read it at run time, and SHALL NOT build that
   storage mechanism until the user approves the specific proposal.
2. THE Demo_Password_Store SHALL hold the same value the currently deployed frontend bundle was
   built with, so that a reset using this value never breaks "Try the live demo" for the build
   already live.
3. THE Demo_Password_Store SHALL NOT be committed to the repository in plaintext, consistent with
   the project's existing `.secrets/` handling.
4. THE Delivery_Process SHALL identify, in this spec's design, the minimal IAM permission the
   documented manual password-restore path needs, scoped to only that path's own purpose.

### Requirement 11: Demo-login health check

**User Story:** As a developer, I want to be alerted automatically if the demo stops working, so
that a judge or visitor is never the first to discover it is broken.

#### Acceptance Criteria

1. THE Demo_Login_Health_Check SHALL run as part of the existing GitHub Actions uptime workflow,
   on its existing schedule, against the Preview_Environment.
2. THE Demo_Login_Health_Check SHALL attempt to sign in as the Demo_User using the same password
   value the Demo_Password_Store holds.
3. WHEN the Demo_Login_Health_Check's sign-in attempt does not succeed, THE workflow run SHALL
   fail, so that the user's existing alerting on that workflow fires.
4. THE Demo_Login_Health_Check SHALL NOT display, log, or print the Demo_User's password value
   anywhere in the workflow's own output.

### Requirement 12: Backend activity, stated honestly against what is documented

**User Story:** As a developer, I want to know, truthfully, whether the daily job actually
prevents the free-plan pause, so that the project doesn't rely on an assumption that turns out
to be wrong.

#### Acceptance Criteria

1. THE Delivery_Process SHALL state, in this spec's design, what the AWS Amplify skill's own
   documentation says counts as "use" for the Basic plan's 7-day inactivity pause, citing the
   specific reference.
2. IF the skill's documentation does not confirm that a `service_role` Data API call counts as
   "use" for pause purposes, THEN THE Delivery_Process SHALL say so plainly rather than assume
   it, and SHALL propose the minimal additional step (if any) needed to keep the backend active
   with confidence, for the user's approval.
3. THE Delivery_Process SHALL NOT build a separate keep-alive mechanism beyond what Requirement
   12.2's proposal, once approved, calls for.

### Requirement 13: Delivery rules

**User Story:** As the project owner, I want this spec planned, built and tested with the same
discipline as Specs 1 and 2, so that nothing risky or costly happens.

#### Acceptance Criteria

1. THE Delivery_Process SHALL produce requirements, then design, then tasks, and SHALL wait for
   the user's approval of each before proceeding to the next.
2. THE Delivery_Process SHALL build and test the Reminder_Job on the Local_Stack before any
   deployment.
3. THE Delivery_Process SHALL show the user every migration's full SQL and wait for the user's
   go-ahead before applying any of them.
4. THE Delivery_Process SHALL deploy to the Preview_Environment only, and only in the final
   checkpoint, and only after the user says to proceed, using `npm run deploy:preview` for the
   frontend deploy step and the project's existing AWS CLI profile/region for every AWS command.
5. THE Delivery_Process SHALL NOT deploy to production.
6. THE Delivery_Process SHALL NOT use any real customer data anywhere in code, tests, fixtures or
   samples.
7. THE Delivery_Process SHALL include a manual browser check at every checkpoint before that
   checkpoint is considered closed.

### Requirement 14: Tests

**User Story:** As a developer, I want the due-date math, the mileage fallback, the Due_Cycle
rule and the no-duplicate/no-back-fill rule all proven by tests, so that a reminder is never
wrong, missing, doubled, or generated from a stale record.

#### Acceptance Criteria

1. THE test suite SHALL include a property test proving Effective_Days_To_Due matches a reference
   model for generated combinations of `next_due_date`, `next_due_mileage`, `current_mileage`,
   `km_per_day` and elapsed days, including the case where only one of the two figures applies.
2. THE test suite SHALL include a property test proving the km/day three-tier fallback selects
   the tier D23 specifies for generated vehicle/workshop histories, including: the exact boundary
   of 5 vehicles with tier-1 history for the workshop-average tier to apply, and 4 vehicles not
   yet reaching it; the exact boundary of two confirmed readings exactly 14 days apart (tier 1
   applies) versus 13 days apart (tier 1 does not apply); and a computed tier-1 rate just inside
   and just outside the 0–1000 km/day clamp.
3. THE test suite SHALL include a test proving that an older, non-cancelled `service_records` row
   for a vehicle that already has a newer one never generates a Reminder, even when the older
   row's own `next_due_date`/`next_due_mileage` would otherwise qualify.
4. THE test suite SHALL include a test proving that once a Reminder exists for a Due_Cycle at a
   given `lead_days`, a later run whose Effective_Days_To_Due would newly qualify a smaller,
   still-unreached `lead_days` creates the smaller one, while a run whose Due_Cycle has already
   passed a larger lead time with no Reminder created for it never back-fills that larger one.
5. THE test suite SHALL include a test proving that running the Reminder_Job twice against the
   same data creates no duplicate `reminders` rows and leaves every existing row, and every
   `vehicles.km_per_day`/`km_per_day_source` and `odometer_readings.error_pct` value, unchanged.
6. THE test suite SHALL include a test proving that a customer whose `service_reminders` consent
   is `withdrawn`, or who has no consent row at all, never receives a created Reminder, across
   every Lead_Time.
7. THE test suite SHALL include a test proving the Demo_Reset leaves the Demo_Workshop in exactly
   its documented seed state, does not modify any row in any other Workshop, and runs only
   against its single configured environment.
8. THE test suite SHALL include a test proving `error_pct` is computed correctly for a second
   confirmed reading following a first, is left unset for a vehicle's first confirmed reading,
   and is never recomputed once already set.
9. THE test suite SHALL include a test proving that `error_pct` for a reading that itself causes
   a `km_per_day` tier change in the same run is computed using the `km_per_day` value from
   before that run's recomputation, not the newly recomputed value — demonstrating the ordering
   in Requirement 9.7 actually prevents a reading from influencing the estimate its own error is
   measured against.

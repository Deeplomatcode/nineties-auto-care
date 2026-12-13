# Design Document

## Overview

Spec 2 builds the first user-facing surface of Nineties Auto Care: a React + Vite single-page app that is built locally and deployed with `aws amplifygen3 deploy --prebuilt dist`, never through Amplify's own build service. It delivers the public landing page, sign-in and first-run workshop setup, customer and vehicle records, completed-service entry with sensible defaults, a read-only mechanic view, and CSV import with duplicate detection — all against Spec 1's existing schema, through the Data API, as the signed-in user, so Spec 1's row-level security applies to every write this spec makes with no new trust boundary.

Two things this spec needs do not exist in Spec 1's schema: a per-workshop country code for phone normalisation, and nowhere to run a nightly reset job. Both are called out explicitly below, as open proposals, rather than built silently.

## Key decisions

| Decision | Why |
|---|---|
| Deploy with `--prebuilt dist`, never let Amplify build the app | The project's steering rule says to keep Amplify build minutes low; Vite's own build is fast and fully under local control, so there is no reason to spend the platform's build service on it |
| Normalisers (`normalisePhone`, `normalisePlate`) and the `validateRow` function are pure, framework-free TypeScript | They are the property-test targets (Requirement 12.2–12.5); a pure function with no network or DOM dependency is trivial to run in `fast-check` at high iteration counts and reuse unchanged inside the browser bundle |
| CSV parsing happens entirely in the browser, before any network call | Requirement 9.2; also means a badly-formed file never reaches the Data API, and a visitor can try the import flow without creating any server-side state until they confirm |
| Duplicate detection runs client-side against a snapshot of the workshop's existing customers/vehicles, fetched once when the file is uploaded | The Data API has no "check for duplicates" endpoint; running the three-field check (phone → plate → VIN) against an in-memory snapshot keeps the whole Import_Preview reactive with no further round trips per row |
| Import writes go one row at a time through the normal `authenticated` Data API calls, in the order customer → vehicle (if new) → nothing else (service history is out of scope for import) | Keeps every import row subject to exactly the same RLS and grants as a manually typed row (Requirement 10.6); no privileged or batched path exists that could bypass a constraint |
| The Service_Record_Form's interval cap (4,000 km / 180 days) is enforced in the form only, not as a new database check constraint | The user's own framing — "these are form defaults in the app, not a database change" — and Spec 1's `service_records.mileage_interval`/`service_interval_days` already only requires `> 0`; adding a cap at the database layer would be a Spec 1 schema change with its own blast radius (it would also cap any future bulk-import or Lambda-written row), which this spec does not have the authority to decide alone |
| Demo Workshop is a new, dedicated workshop (see "Demo sign-in proposal" below), never either of Spec 1's seed workshops | User's explicit decision: keeps the isolation-test fixtures in `tests/` (Spec 1) completely untouched by whatever this spec's demo reset does, now or later |

## Open proposal 1: `workshops.country_code` migration

Spec 1 has no column for a workshop's country. This spec needs one so the Phone_Normaliser can convert a locally-formatted number (`080...`) into E.164 using the right dialling code, without hard-coding `+234`.

**Proposed migration** (new file, does not touch any Spec 1 migration):

```sql
-- migrations/<timestamp>_workshops_country_code.sql
alter table public.workshops
  add column country_code text not null default 'NG'
    check (country_code ~ '^[A-Z]{2}$');

comment on column public.workshops.country_code is
  'ISO 3166-1 alpha-2 country code used by the app''s phone normaliser. Default NG (Nigeria).';
```

- `not null default 'NG'` means every existing row (both Spec 1 seed workshops) gets `'NG'` automatically when the migration runs; no backfill step is needed.
- The check constraint only enforces the *shape* (two upper-case letters) — it does not validate against a real country list, since Spec 1's own style keeps business-rule validation in the application for anything beyond a basic shape (compare `vehicles.vehicle_use`'s fixed set, which uses a real enum because the app's own code does not yet own that list either; a country list is squarely something the app should own and could extend without another migration).
- No grant or policy change is needed: `country_code` is just another column on `workshops`, already covered by the existing `workshops_select_members` policy and the existing owner/manager-only UPDATE policy and column grant (Spec 1 migration 0001). Adding it to the UPDATE column grant is the only edit this migration needs to make, and it is additive (widening a grant, not narrowing one), so it cannot break anything Spec 1 already tests.

**This migration is not applied until the user approves it.**

## Open proposal 2: one-click demo sign-in (approved, with changes below)

The requirement: a visitor clicks "Try the live demo" and lands inside the app signed in as a dedicated `service_adviser` in the Demo Workshop, with no credential entry, and the credentials used must be treated as public (never reused).

### Where the demo password actually lives

**Verified: `aws amplifygen3 var set` has no effect on this app.** Per the skill's own reference (`core-var.md`): "Browser code gets a variable only if the framework inlines it at build time," and that inlining happens when *Amplify's own build service* runs the app's build with the variable in its environment. This app is deployed with `deploy --prebuilt dist` precisely so Amplify's build service never runs at all (Requirement 1.4) — there is no build step on Amplify's side for `var set`'s value to be inlined into. A value set with `var set` would sit in the environment's configuration, unseen by the Vite build that already happened on the developer's own machine before `deploy` ever ran. The original design's Option B, as written, would silently fail to work.

**Revised approach:** the demo password lives in a git-ignored local file the local build reads at build time, never a `var set` value:

- `.secrets/demo-password` (one line, no trailing newline), added to `.gitignore` alongside the existing `.secrets/` entry (already ignored; no new `.gitignore` line needed).
- A small Vite config addition reads it at build time and inlines it the same way any other build-time constant is inlined: `define: { __DEMO_PASSWORD__: JSON.stringify(readFileSync('.secrets/demo-password', 'utf8').trim()) }` (or equivalent), so the value ends up in the built bundle exactly where Option B always intended it to end up — just placed there by the local Vite build instead of a build step Amplify never runs.
- If `.secrets/demo-password` is missing, the build fails loudly with a message naming the file to create, rather than shipping a broken "Try the live demo" button.
- The file is never committed (confirmed by the existing `.gitignore` rule), and is treated exactly like Spec 1's local test passwords: generated once, not emailed, not reused anywhere else.

This keeps Option B's actual intent (a build-time value, not a source-committed literal) while fixing the mechanism to one that works for a prebuilt static deploy.

### Abuse safety for a public demo login

**(a) What auth actions are enabled by default, verified against the skill's reference:**

| Action | Enabled by default? | Evidence |
|---|---|---|
| Change password | **Yes.** `backend.auth.changePassword({ currentPassword, newPassword })` is a standard client method with no plugin or config flag gating it. | `backend-sdk-auth.md` |
| Change email | **Yes.** `auth.changeEmail` exists by default (its behaviour when unverified is documented: "An unverified user's `auth.changeEmail` is refused with 403 `EMAIL_NOT_VERIFIED`" — implying it otherwise succeeds), confirmed by requirement for every deployed backend's `changeEmail` email flow to exist. | `backend-auth-signup-email.md`, `backend-auth-email-templates.md` |
| Delete account | **Yes, by the same evidence pattern.** A `deleteUser` email flow and confirmation link ("Confirm account deletion") is one of the backend's built-in email flows that exists with no opt-in setting, implying a corresponding client-callable self-deletion action exists by default. The skill's reference set does not name this method's exact signature; this is reported as an honest gap rather than a guess. | `backend-auth-email-templates.md` |

**None of the three has a documented `backend.auth` setting to disable it.** `backend.auth`'s own documented members are `appName`, `emailAndPassword` (enabled flag, password length), `trustedOrigins`, `socialProviders` and the `plugins` block (magic link, email OTP, two-factor, passkey) — none of them toggles `changePassword`, `changeEmail` or account deletion off. This means the only reliable way to stop the Demo_User from changing their own password/email or deleting their own account is **not** a backend setting; it is hiding the UI entry points and accepting that a sufficiently determined visitor who calls `backend.auth.changePassword` directly from the browser console still could, exactly as a visitor who discovers the demo password in the bundle already could sign in directly, bypassing the button. Both risks are already accepted by the requirement's own framing ("the demo user's credentials are treated as public").

**(b) UI-level containment, built in this spec:** while a Demo_Session is active, the App hides:
- every account-settings control (change password, change email, any future profile edit);
- the Setup_Workshop_Flow ("Set up your workshop") and the `create_workshop` call entirely, so a demo visitor cannot create a new workshop under the Demo_User's account. The Demo_User already belongs to exactly one Workshop (the Demo_Workshop), so the normal "zero workshops → show setup" path (Requirement 4.2) is explicitly skipped for a Demo_Session regardless of membership count.

This is enforced with one `isDemoSession` check in the app's route/screen composition, not scattered per-screen; a single source of truth for "this is the demo" keeps every hidden control hidden consistently.

**(c) What Spec 3's daily job must do (recorded here as a dependency, not built in this spec):** when Spec 3's scheduled job exists, it must, as part of its daily run:
1. Reset the Demo_User's password to a newly generated value (closing the window in which a previous demo password that leaked into a public screen recording, for example, keeps working).
2. Delete every `workshops` row the Demo_User owns that is **not** the Demo_Workshop itself (covering the residual risk in (a): if a direct `backend.auth` call or a future UI gap ever let the Demo_User call `create_workshop`, this job removes what it created).
3. Reload the Demo Workshop's seed data (`seed-demo-workshop.sql`) from a clean slate, so a visitor who added, edited or deleted rows during the day does not leave the demo in a confusing state for the next visitor.

This spec does not implement any of the three steps above — Spec 1's skill reference confirms the Amplify Gen 3 Postgres backend has no `pg_cron` or built-in scheduled job ("Not available," with the suggested alternative being exactly the Lambda + EventBridge Scheduler shape that is Spec 3's territory and a new AWS service this spec is not approved to add). The three steps are written here so Spec 3's design does not have to rediscover them.

**(d) Manual restore command, until Spec 3 exists.** If the demo password needs resetting by hand in the meantime, this one-line command does it (documented in `docs/build-diary.md` and in this design, so it is never only in one person's shell history):

```bash
# Restores the demo user's password on the preview backend. Generates a fresh
# password, sets it on the account, and writes it to the local file the build
# reads — rebuild and redeploy the app afterwards for the new password to take effect.
NEW_PW="$(openssl rand -base64 18)"; printf %s "$NEW_PW" | AWS_PROFILE=nineties-comp aws amplifygen3 backend user edit --env preview --email demo@example.com --password && printf %s "$NEW_PW" > .secrets/demo-password
```

This is a manual, occasional operator action until Spec 3's daily job replaces it; it is not run automatically by anything in this spec.

**(e) Known gap: the demo password is public by design, so a direct backend call is always possible, regardless of anything this UI hides.** The password lives in the built JS bundle as a plain string (`__DEMO_PASSWORD__`, inlined from `.secrets/demo-password` at build time by `vite.config.ts`) specifically so the "Try the live demo" button needs no credential entry; this is an accepted trade-off, not an oversight. The practical consequence: anyone who reads the bundle (trivial — it is a public static site) has the Demo_User's real password and can call the backend's `/auth` endpoints directly with any HTTP client, bypassing every screen this app renders. Two concrete things that enables, both already named above but called out together here because they are the same root cause:
- **Changing the demo password itself**, via `backend.auth.changePassword` called directly (not through the UI, which hides this control per (b)). If this happens, the bundle's inlined password stops working and "Try the live demo" fails until an operator resets it (the manual command in (d), or Spec 3's nightly reset once it exists).
- **Calling `create_workshop` directly**, covered in (a)/(c): the Demo_User ends up owning a second workshop no UI offered a path to create.
Neither is preventable from this app's code: there is no backend setting that can refuse a call because it came from outside this app's own screens (Requirement 8.2's `auth.uid() is not null` check is the only gate `create_workshop` has, and it is satisfied by any signed-in caller, including one using the leaked password directly). **Mitigation, in order of when it exists:**
1. **Spec 3's nightly reset** (already specified in (c) above): rotates the password, deletes any workshop the Demo_User owns besides Demo Workshop, reseeds from a clean slate. This bounds the damage to at most one day.
2. **A demo-login health check (new, Spec 3's territory, not built here):** a scheduled or on-demand check that signs in as the Demo_User with the password this app's own build currently reads from `.secrets/demo-password` (or the deployed equivalent) and confirms it still succeeds. A failure means the password was changed out from under the running deployment — by the nightly reset's own rotation (expected, harmless, the next deploy picks up the new one) or by direct abuse (not expected; this is the signal an operator needs to run the manual restore command in (d) before the next scheduled reset). Recorded here as a dependency for Spec 3's design, the same way (c) is.
A test proving the isolation half of this holds even after the residual risk in (a) actually happens — the Demo_User calls `create_workshop` directly and still sees only Demo Workshop's data elsewhere in the app — is part of this spec's test suite (Property 9's own test file), even though fixing the underlying exposure is not.

**Build-diary note (kept):** `docs/build-diary.md` records that the nightly reset of the Demo Workshop depends on Spec 3's scheduled job and is not implemented here; the demo banner's existing wording ("Demo: fictional data, resets every night") describes an intended behaviour this spec does not yet implement, and that gap is documented rather than silently shipped as if it worked.

**Spec 3 backlog note (not built in this spec):** the landing page's step 6 ("System learns") claims that "future reminders and mileage estimates get more accurate." For that claim to be true, Spec 3's reminder engine must recompute each vehicle's km/day estimate from its `odometer_readings` history (e.g. on each new reading, or as part of its daily scheduled job) and use the updated estimate for mileage-based due dates. This spec only inserts `odometer_readings` rows (via Service_Record_Form and Mechanic_View); it does not compute or update any km/day estimate. Recorded here so Spec 3's design does not ship the landing page's promise unmet.

## Architecture

```mermaid
flowchart TB
    subgraph Browser["Browser (static SPA, dist/)"]
        Landing["Landing page (/)"]
        Auth["Sign-in / sign-up / sign-out"]
        Setup["Setup_Workshop_Flow / Workshop_Picker"]
        CustApp["Customers, Vehicles, Service_Record_Form"]
        MechApp["Mechanic_View"]
        Import["CSV import: template, parse, validate, preview, confirm"]
        Normalisers["normalisePhone(), normalisePlate(), validateRow() — pure functions"]
    end

    subgraph DataAPI["Spec 1 Data API (unchanged)"]
        RLS["RLS policies"]
    end

    Landing -->|"Try the live demo"| Auth
    Auth -->|signIn.email| DataAPI
    Setup -->|create_workshop RPC| DataAPI
    CustApp --> Normalisers
    Import --> Normalisers
    CustApp -->|authenticated calls| RLS
    MechApp -->|authenticated calls, mechanic-safe columns only| RLS
    Import -->|row-by-row authenticated inserts| RLS

    subgraph NewMigration["New migration (needs approval)"]
        CountryCode["workshops.country_code"]
    end
    Normalisers -.->|reads| CountryCode
```

## Components and interfaces

### Pure functions (`src/lib/`)

- **`normalisePhone(raw: string, countryCode: string): Result<string, PhoneError>`** — strips whitespace/punctuation, applies the country's trunk-prefix rule (for `NG`: a leading `0` is replaced with the country's calling code, `234`), and returns either an E.164 string matching Spec 1's `^\+[1-9]\d{7,14}$` pattern or a typed error. Country rules live in a small table (`{ NG: { callingCode: '234', trunkPrefix: '0' }, ... }`) so a non-Nigerian `countryCode` is handled by the same function and the same table, not a separate code path (Requirement 12.3).
  - **A leading `+` or `00` means international**, same as dialling it: `00` is the standard ITU prefix (used when dialling abroad from Nigeria, the UK and most of the world outside North America), so `0044 7700 900123` and `+44 7700 900123` are both read as GB numbers, not Nigerian ones.
  - **The national number — whatever is left after removing the trunk prefix (domestic reading), or after `+`/`00` and the calling code (international reading) — must start with a non-zero digit (`1`-`9`) and match the country's length.** No supported country's national numbers start with `0`, so a candidate that starts with `0` under every reading is rejected outright, rather than guessed at: `000000000` is invalid for every country in the table, not read as (for example) a 9-digit domestic GB number whose national part happens to start with `0`. This rule is applied identically in every branch (trunk-prefix, calling-code-already-present, bare national number, and the international form), so it cannot be bypassed by choosing a different input shape for the same underlying number.
- **`normalisePlate(raw: string): string`** — upper-cases, strips spaces and dashes, returns a string guaranteed to match `^[A-Z0-9]*$` (Spec 1's `plate_normalised` check) for any input, by also stripping any other character the table would reject outright rather than letting the database do that work.
- **`validateRow(row: RawCsvRow, existing: ExistingRecordsIndex, country: string): RowValidationResult`** — the Row_Validator. Runs required-field checks, calls `normalisePhone`/`normalisePlate`, parses the date field strictly as `DD/MM/YYYY`, and returns a discriminated result: `{ ok: true, row: NormalisedRow, duplicateOf: Match | null }` or `{ ok: false, errors: FieldError[] }`.
- **`findDuplicate(row, existing, inFileRows): Match | null`** — checks phone, then plate, then VIN, in that order, against both `inFileRows` (other rows already seen in this upload) and `existing` (a snapshot of the workshop's current customers/vehicles fetched once at upload time); returns the first field that matches and which side it matched (existing record or another file row).

### Screens

| Screen | Route | Reads | Writes |
|---|---|---|---|
| Landing_Page | `/` | — (static) | — |
| Privacy_Notice_Page | `/privacy` | — (static) | — |
| Sign in / sign up | `/sign-in` | — | `backend.auth.signIn.email` / `signUp.email` |
| Setup_Workshop_Flow | `/setup` | `workshop_members` (own rows) | `create_workshop` RPC |
| Workshop_Picker | `/choose-workshop` | `workshop_members` (own rows), `workshops` | — (stores the chosen workshop id in session state) |
| Customers list/detail | `/customers`, `/customers/:id` | `customers`, `current_consents` | `customers` (insert/update), `consents` (insert only) |
| Vehicles (under a customer) | `/customers/:id/vehicles/:vehicleId?` | `vehicles` | `vehicles` (insert/update) |
| Service_Record_Form | `/vehicles/:id/service/new` | `vehicles` | `service_records`, `service_costs`, `odometer_readings` |
| Mechanic_View | `/mechanic` | `vehicles`, `service_records` (no cost/customer columns in the select list) | `odometer_readings` (insert only) |
| CSV import | `/import` | existing `customers`/`vehicles` (duplicate snapshot) | `customers`, `vehicles` (confirmed rows only) |

Route guards: `Service_Record_Form` and the customer/vehicle write actions check the signed-in Member's Role client-side purely for navigation/UX (hiding a button a mechanic cannot use); the actual enforcement is Spec 1's RLS, which the client cannot bypass regardless of what the UI shows.

### Mechanic_View's query shape (Requirement 8.3)

```ts
// vehicles: never selects customer_id-joined customer fields
backend.from('vehicles').select('id, make, model, year, plate_normalised, current_mileage, vehicle_use')

// service_records: never selects technician/notes if treated as sensitive-adjacent; definitely never joins service_costs
// next_due_mileage added for the due-status fix (Checkpoint F): Overdue/Due soon/OK must be
// computed from whichever of date or mileage comes first, so Mechanic_View needs this column
// too, the same way the customer page already reads it from its own service_records query.
// Not a customer, consent or cost field, so adding it does not change what Requirement 8.3
// forbids.
backend.from('service_records').select('id, vehicle_id, last_service_date, next_due_date, next_due_mileage, status, service_type')

// odometer_readings: insert only
backend.from('odometer_readings').insert({ vehicle_id, reading_km, source: 'staff' })
```

No query string in `Mechanic_View`'s code ever names `customers.*`, `consents.*`, `service_costs.*`, `labour_cost`, `total_cost`, or `invoice_reference`. This is enforced both by code review and by the test in Requirement 12.7, which inspects every query the view issues.

### Demo Workshop seed data

A new file, `seed-demo-workshop.sql`, separate from Spec 1's `seed.sql` (never edited), run with `local backend seed --file seed-demo-workshop.sql` (and the equivalent `backend seed --file ... --env preview`). Contains:
- One workshop, name "Demo Workshop", fictional city, `country_code = 'NG'`.
- One `service_adviser` membership for the Demo_User (created separately via `backend user create`, same pattern as Spec 1's demo users; the password set at creation is the same value written to `.secrets/demo-password`, per "Open proposal 2" above).
- A richer customer/vehicle/service-record mix than Spec 1's own seed workshops: enough customers and vehicles with varied `last_service_date`/mileage to show a believable spread of due-soon and overdue vehicles once Spec 3's Pit Wall exists, so this data keeps paying off in later specs rather than needing re-seeding.
- All fictional: `@example.com` emails, `+234 800 000 0xxx` phones, `DEM`-prefixed plates, consistent with every other seed file in this project.

### CSV template and sample file

- **Template** (`public/templates/customer-import-template.csv`, or generated at runtime from a column-name constant — implementation detail for the design, decided in tasks): header row exactly matching `docs/product-spec.md` section 7's column list, in that order, with one example row of placeholder text (not real-looking data) showing the expected format per column.
- **Sample** (`docs/samples/sample-import.csv`): 30 data rows, fictional only, with at least one deliberate duplicate (two rows sharing a phone number) and at least one deliberate validation error (a malformed date or a missing required field), per Requirement 11.

## Data models

No existing Spec 1 table is altered except the proposed `workshops.country_code` addition above. This spec reads and writes only columns Spec 1 already grants to `authenticated` for the relevant roles; no new table is created.

## Error handling

| Situation | What the user sees | Where it's handled |
|---|---|---|
| Phone can't be normalised | Inline field error, "We couldn't read this phone number. Try it with the area code, like 080..." | `normalisePhone`'s typed error, surfaced by the form |
| Plate produces an empty/invalid result after stripping | Inline field error, "This plate doesn't look right." | `normalisePlate` plus a post-check that the result is non-empty |
| CSV row missing a required field | Per-row, per-field error in the Import_Preview | `validateRow` |
| CSV row's date isn't `DD/MM/YYYY` | Per-row, per-field error naming the expected format | `validateRow` |
| File has more than 500 rows | A single message before parsing proceeds further, "This file has more than 500 rows. Split it and import in batches." | Checked immediately after file read, before `validateRow` runs on anything |
| Duplicate detected | "Possible duplicate" row state with Skip / Link to existing | `findDuplicate`, surfaced per row |
| RLS rejects a write (e.g. a mechanic's client somehow calls a write endpoint) | Friendly message, "You don't have permission to do that here," never a raw `42501`/`409` | A shared error-mapping helper used by every screen's write calls |
| `create_workshop` called with an empty name | Inline field error on the setup form, matching Spec 1's own rejection | `create_workshop`'s existing validation (Spec 1), just surfaced by the form |

## Testing strategy

- **Phone_Normaliser property** (Requirement 12.2, 12.3): generate raw phone strings and a country code from a small fixed set (at least `NG` and one other, e.g. `GB`), assert (a) normalising an already-normalised E.164 number is a no-op, and (b) for any input the function accepts, the output always matches Spec 1's `^\+[1-9]\d{7,14}$` pattern.
- **Plate_Normaliser property** (Requirement 12.4): generate arbitrary strings, assert normalising twice gives the same result as normalising once, and the output always matches `^[A-Z0-9]*$`.
- **Row_Validator property** (Requirement 12.5): generate well-formed rows (always accepted) and rows each violating exactly one rule (missing field, bad phone, bad plate, bad date), asserting each is rejected with an error naming that specific field, not a generic failure.
- **Duplicate-detection property**: generate pairs of rows with a controlled, randomised overlap on phone/plate/VIN (zero, one, or more than one shared field) and assert the match is reported against the highest-priority shared field (phone over plate over VIN), covering Requirement 10.1's stated precedence.
- **500-row boundary property**: generate file row counts; assert acceptance if and only if the count is ≤ 500.
- **Interval-cap property** (Requirement 7.3): generate `mileage_interval`/`service_interval_days` pairs; assert the form accepts if and only if both are within `(0, 4000]` and `(0, 180]` respectively.
- **Integration test**: run the Sample_CSV through the full import flow against the Local_Stack as a real signed-in `service_adviser`, confirm the expected imported/skipped/error counts, and confirm the deliberate duplicate is flagged (not silently merged) and that choosing "Skip" leaves no new row while "Link to existing" leaves the existing customer/vehicle row unchanged.
- **Mechanic query-shape test** (Requirement 12.7): a fixed, exhaustive check against every query `Mechanic_View`'s code issues (via a text/AST scan of the view's query-building code, or by intercepting every call the view makes during a scripted run and asserting none selects a forbidden column).
- **Demo isolation test** (Requirement 12.8): reusing Spec 1's pattern, sign in as the Demo_User and assert every read returns only Demo Workshop rows, and every write attempted against another workshop's id is rejected — this is Spec 1's existing RLS doing the work; the test only proves the Demo_User's own membership is correctly scoped to one workshop.
- **Demo session UI containment test**: render every screen while a Demo_Session is active and assert none contains an account-settings control or a Setup_Workshop_Flow entry point (Property 10).
- All tests run at `--test-concurrency=1`, continuing Spec 1's convention (Requirement 12.1).

## Correctness Properties

### Property 1: Phone normalisation idempotence

For all E.164-valid phone strings `s` and country codes `c`, `normalisePhone(normalisePhone(s, c).value, c)` equals `normalisePhone(s, c)`.

**Validates: Requirements 12.2**

### Property 2: Phone normalisation output validity

For all raw phone strings `s` and country codes `c` in the supported set, if `normalisePhone(s, c)` succeeds, its output matches `^\+[1-9]\d{7,14}$`.

**Validates: Requirements 5.4, 12.2, 12.3**

### Property 3: Non-Nigerian country handled by the same function

For all raw phone strings `s` and for both `c = 'NG'` and at least one other country code in the supported table, `normalisePhone(s, c)` is computed by the same function and the same lookup table, and succeeds or fails according to that country's own trunk-prefix and calling-code rule, not a Nigeria-specific branch.

**Validates: Requirements 5.4, 5.5, 12.3**

### Property 4: Plate normalisation idempotence and validity

For all strings `s`, `normalisePlate(normalisePlate(s))` equals `normalisePlate(s)`, and `normalisePlate(s)` always matches `^[A-Z0-9]*$`.

**Validates: Requirements 6.2, 12.4**

### Property 5: Row validator acceptance and rejection

For all well-formed CSV rows, `validateRow` returns `ok: true`. For all rows modified to violate exactly one rule (a missing required field, an unparseable phone, an unparseable plate, or a non-`DD/MM/YYYY` date), `validateRow` returns `ok: false` with an error naming that field.

**Validates: Requirements 9.4, 9.5, 9.6, 9.7, 12.5**

### Property 6: Duplicate-match field precedence

For all row pairs sharing a controlled, randomised subset of `{phone, plate, VIN}`, `findDuplicate` reports a match on the highest-priority shared field in the order phone, then plate, then VIN, and reports no match when none of the three fields is shared.

**Validates: Requirements 10.1**

### Property 7: 500-row boundary

For all positive integers `n`, a CSV file with `n` data rows is accepted for validation if and only if `n <= 500`.

**Validates: Requirements 9.3**

### Property 8: Service interval cap

For all integers `m` (mileage_interval) and `d` (service_interval_days), the Service_Record_Form accepts the pair if and only if `0 < m <= 4000` and `0 < d <= 180`.

**Validates: Requirements 7.3**

### Property 9: Demo session workshop isolation

For every Business_Table and every operation, a Demo_Session's attempt against any workshop other than the Demo_Workshop is denied, exactly as Spec 1's Property 1 and Property 3 already guarantee for any `service_adviser` acting outside their own workshop.

**Validates: Requirements 3.6, 3.7, 12.8**

### Property 10: Demo session UI containment

For every screen the App can render, while a Demo_Session is active, no account-settings control (change password, change email) and no Setup_Workshop_Flow entry point is present in the rendered screen, regardless of the Demo_User's actual workshop membership count.

**Validates: Requirements 3.8**

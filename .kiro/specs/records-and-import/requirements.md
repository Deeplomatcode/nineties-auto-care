# Requirements Document

## Introduction

Spec 2 (Records and Import) builds the first real screens of Nineties Auto Care on top of Spec 1's data foundation: the public landing page, sign-in and first-run workshop setup, customer and vehicle records, completed-service entry, a mechanic's read-only view, and CSV import with duplicate detection. It is a React + Vite single-page app, built locally and deployed as a prebuilt static bundle, so no Amplify build minutes are spent on every deploy.

This spec does not change any Spec 1 migration. If a database change is found to be genuinely necessary, it is proposed here as a new migration (never an edit to an applied one) and built only after the user approves it separately from this requirements document.

Out of scope for this spec: the Pit Wall dashboard and reminders (Spec 3/4), AI reply sorting, the public QR passport page itself (Spec 5 — this spec only links to a placeholder for it), photo uploads, payments, `.xlsx` import, and data export.

Decisions already given by the user and reflected here:

- App shell: React + Vite, mobile-first, built locally, deployed with `deploy --prebuilt <dir>` so Amplify's build service does not run.
- Every screen follows `docs/design-system.md` exactly, including §10 (the public landing page).
- `backend.auth.appName` is set to "Nineties Auto Care".
- The landing page headline is "Customers don't leave. They forget." with the hero preview card, six-step loop, before/after table, "Built on AWS" text strip (no logos), footer, and the two buttons "Try the live demo" and "Scan a sample passport" (the second links to a placeholder until Spec 5 exists).
- A dedicated demo service adviser, belonging only to a brand-new "Demo Workshop" created specifically for this spec, separate from both of Spec 1's seed workshops ("Nineties Auto Care" and "Demo Motors Ikeja"), so a nightly reset of the Demo Workshop never touches isolation-test data. The Demo Workshop holds rich, realistic fictional data (customers, vehicles, services, a mix of due/overdue states) so a judge sees a lively demo, not an empty shell. The user has not yet approved a specific sign-in implementation; the design proposes it with pros/cons for approval.
- Phone numbers are normalised using the workshop's own country setting (default Nigeria), never a hard-coded `+234`. This needs a new `workshops.country_code` column, which does not exist in any Spec 1 migration; the design proposes it as a new migration (never an edit to a Spec 1 file) for the user's separate approval.
- The default service interval shown when recording a completed service is 3,000 km or 90 days (shown as "3 months (90 days)"), whichever comes first, editable up to a maximum of 4,000 km or 180 days (shown as "6 months (180 days)"). This is a form default in the app, not a database default or constraint.
- `vehicle_use` is shown as four plain-English choices with no brand names, one per database value: "Private" (`private`), "Ride-hailing / taxi" (`ride_hailing`), "Commercial (delivery, business)" (`commercial`), "Company / fleet" (`fleet`).
- CSV import: a downloadable template, in-browser parsing and validation, a preview with per-row errors, duplicate detection against the file and existing records (phone, then plate, then VIN), "Skip" or "Link to existing" per flagged row, never auto-merge, a 500-row limit, and a summary after import.
- A fictional 30-row sample CSV, with deliberate duplicates and errors, lives in `docs/samples/`.

## Glossary

- **App**: The React + Vite single-page application built in this spec.
- **Landing_Page**: The public route `/`, built per `docs/design-system.md` §10.
- **Demo_Session**: A sign-in as the Demo_User, started by the "Try the live demo" button.
- **Demo_User**: The dedicated sign-in user used only for Demo_Session, a Member of the Demo_Workshop with Role `service_adviser`.
- **Demo_Workshop**: A new Workshop, created specifically for this spec and separate from every Spec 1 seed workshop, whose data the Demo_User and Demo_Session are confined to. Holds rich, realistic fictional data, not an empty shell.
- **Signed_In_User**: A caller of the Data_API with a valid session (matches Spec 1's term).
- **Workshop**: A tenant business, a row in `workshops` (matches Spec 1's term).
- **Country_Setting**: The `workshops.country_code` column (a new column, proposed as a new migration in this spec's design) naming the country whose dialling convention the Phone_Normaliser uses for that Workshop; defaults to `'NG'` (Nigeria).
- **Phone_Normaliser**: The pure function that converts a locally-formatted phone number into E.164 using the Country_Setting.
- **Plate_Normaliser**: The pure function that converts a vehicle registration plate into the stored `plate_normalised` form (upper-case, no spaces or dashes).
- **Service_Record_Form**: The screen that records a completed service, writing to `service_records`, `service_costs` and `odometer_readings`.
- **Default_Interval**: The Service_Record_Form's pre-filled values of 3,000 km and 3 months (90 days), each independently editable up to 4,000 km and 6 months.
- **Mechanic_View**: The read-only screens available to a Signed_In_User whose Role is `mechanic`.
- **CSV_Row**: One data row of an uploaded CSV file, excluding its header row.
- **CSV_Template**: The downloadable CSV file naming the columns in `docs/product-spec.md` section 7: customer name, phone, WhatsApp, email, plate, VIN, make, model, year, vehicle use, last service date, last service mileage, service type, interval days, interval km, consent (Y/N).
- **Row_Validator**: The pure function that checks one CSV_Row against the CSV_Template's rules and returns either a normalised row or a list of field errors.
- **Duplicate_Match**: A CSV_Row that shares a phone, plate or VIN (checked in that order) with another CSV_Row in the same file or with an existing `customers`/`vehicles` row in the Workshop.
- **Import_Preview**: The screen listing every CSV_Row with its validation result and Duplicate_Match status, before any write happens.
- **Import_Summary**: The screen shown after import, reporting counts of rows imported, skipped and in error.
- **Sample_CSV**: The fictional 30-row file in `docs/samples/` used for manual testing and the integration test.
- **Privacy_Notice_Page**: The static page describing the app's data handling, linked from the Landing_Page, sign-in and settings.
- **Setup_Workshop_Flow**: The first-run screen shown to a Signed_In_User who is a Member of no Workshop, calling `create_workshop`.
- **Workshop_Picker**: The screen shown to a Signed_In_User who is a Member of more than one Workshop, letting them choose which to use for the session.

## Requirements

### Requirement 1: App shell and deployment

**User Story:** As a developer, I want a locally built single-page app deployed without spending Amplify build minutes, so that the project stays inside its cost and time budget.

#### Acceptance Criteria

1. THE App SHALL be a React application built with Vite.
2. THE App SHALL be mobile-first and fully responsive from a phone viewport to a desktop viewport.
3. THE App SHALL be built locally with `npm run build` (or equivalent) before every deployment, producing a static output directory.
4. THE Delivery_Process SHALL deploy the App with `aws amplifygen3 deploy --prebuilt <output-directory>`, and SHALL NOT rely on Amplify's own build step to compile the App.
5. THE App SHALL set `backend.auth.appName` to "Nineties Auto Care" in `amplify.jsonc`.
6. THE App SHALL NOT edit any file in `migrations/` that Spec 1 already created.
7. IF a database change is found to be necessary for this spec, THEN THE Delivery_Process SHALL propose it as a new migration file and SHALL NOT build it until the user approves that migration separately.
8. THE Delivery_Process SHALL propose a new migration adding a `country_code` column to `workshops`, not null, defaulting to `'NG'`, to back the Country_Setting, and SHALL NOT apply it until the user approves it.

### Requirement 2: Public landing page

**User Story:** As a judge or a prospective workshop owner, I want to understand the product within seconds of landing on the site, so that I decide whether to explore further.

#### Acceptance Criteria

1. THE Landing_Page SHALL be served at the route `/` with no sign-in required.
2. THE Landing_Page SHALL show the headline "Customers don't leave. They forget." with a one-line plain-English problem statement beneath it.
3. THE Landing_Page SHALL show the hero preview card from `docs/design-system.md` §10: 4 non-interactive sample rows, ranked, each with its status colour bar.
4. THE Landing_Page SHALL apply the hero preview card's tilt motion exactly as specified in `docs/design-system.md` §10, including turning it off under `prefers-reduced-motion: reduce`.
5. THE Landing_Page SHALL show the six-step closed loop, the before/after table, the "Built on AWS" text strip with no AWS or partner logos, and the footer, each exactly as specified in `docs/design-system.md` §10.
6. THE Landing_Page SHALL show two buttons: "Try the live demo" and "Scan a sample passport".
7. WHILE Spec 5 (the QR passport page) does not yet exist, THE "Scan a sample passport" button SHALL link to a placeholder page that states the passport page is coming soon, and SHALL NOT error or link to a missing route.
8. THE Landing_Page SHALL render correctly at a mobile viewport width and at a desktop viewport width, with no horizontal scrolling at either.

### Requirement 3: One-click demo sign-in

**User Story:** As a judge, I want to try the real app in one click without creating an account, so that I can evaluate it quickly and safely.

#### Acceptance Criteria

1. WHEN a visitor selects "Try the live demo", THE App SHALL sign that visitor in as the Demo_User with no credential entry.
2. THE Demo_User SHALL be a Member of the Demo_Workshop only, with Role `service_adviser`.
3. THE Demo_Workshop SHALL be a Workshop created specifically for this spec, separate from both Spec 1 seed workshops ("Nineties Auto Care" and "Demo Motors Ikeja"), so that resetting the Demo_Workshop's data never touches either seed workshop.
4. THE Demo_Workshop SHALL contain only fictional data, including a realistic mix of customers, vehicles, completed services and due/overdue states, so that a visitor sees a populated, lively demonstration rather than an empty workshop.
5. THE Demo_User's credentials SHALL be treated as public and SHALL NOT be reused for any other account or purpose.
6. WHILE a Demo_Session is active, THE App SHALL show the demo banner from `docs/design-system.md` §10 on every screen reached through the session, using the neutral `--color-ink`/`--color-bg` styling specified there, not the offline banner's amber.
7. THE App SHALL NOT let a Demo_Session read or write any Workshop's data other than the Demo_Workshop's, under the same row-level security Spec 1 already enforces.
8. WHILE a Demo_Session is active, THE App SHALL hide every account-settings control (change password, change email) and the Setup_Workshop_Flow entry point, regardless of the Demo_User's actual Workshop membership count.

### Requirement 4: Sign-in, sign-out and first run

**User Story:** As a workshop owner or staff member, I want to sign in, sign out, and be guided to set up or choose my workshop, so that I can start using the app with the right data in view.

#### Acceptance Criteria

1. THE App SHALL offer email and password sign-in and sign-out.
2. WHEN a Signed_In_User is a Member of no Workshop, THE App SHALL show the Setup_Workshop_Flow, labelled "Set up your workshop", which calls `create_workshop`.
3. WHEN a Signed_In_User is a Member of more than one Workshop, THE App SHALL show the Workshop_Picker and SHALL use only the chosen Workshop's data for that session.
4. WHEN a Signed_In_User is a Member of exactly one Workshop, THE App SHALL use that Workshop for the session with no extra step.
5. THE App SHALL provide a Privacy_Notice_Page, linked from the Landing_Page, the sign-in screen and settings.

### Requirement 5: Customers

**User Story:** As a service adviser, I want to add, edit and search customer records, so that the workshop's paper records become searchable and reliable.

#### Acceptance Criteria

1. THE App SHALL show a list of the Workshop's customers, searchable by name, phone or plate.
2. THE App SHALL let a Signed_In_User whose Role is `owner`, `manager` or `service_adviser` add a new customer.
3. THE App SHALL let a Signed_In_User whose Role is `owner`, `manager` or `service_adviser` edit an existing customer's details, limited to the columns Spec 1 grants `authenticated` UPDATE on.
4. WHEN a phone number is entered, THE App SHALL normalise it to E.164 using the Phone_Normaliser and the Workshop's Country_Setting before it is saved.
5. THE Country_Setting SHALL be the `workshops.country_code` column, SHALL default to `'NG'` (Nigeria), and SHALL NOT be hard-coded in the Phone_Normaliser.
6. THE App SHALL let a Signed_In_User whose Role is `owner`, `manager` or `service_adviser` record a consent decision (`given` or `withdrawn`) for a named purpose (`service_reminders` or `marketing`), with a source.
7. THE App SHALL display a customer's current consent per purpose from the `current_consents` view, and SHALL NOT display or rely on an individual `consents` row as if it mutates.
8. THE App SHALL NOT offer any control that updates or deletes a `consents` row, consistent with Spec 1's append-only grant.

### Requirement 6: Vehicles

**User Story:** As a service adviser, I want to add and edit vehicles under a customer, so that each customer's cars are on record with clean, searchable details.

#### Acceptance Criteria

1. THE App SHALL let a Signed_In_User whose Role is `owner`, `manager` or `service_adviser` add a vehicle under an existing customer in the same Workshop.
2. WHEN a plate is entered, THE App SHALL normalise it with the Plate_Normaliser (upper-case, no spaces or dashes) before it is saved.
3. THE App SHALL present `vehicle_use` as a choice among exactly four plain-English labels, with no brand names, one per `vehicle_use` value: "Private" (`private`), "Ride-hailing / taxi" (`ride_hailing`), "Commercial (delivery, business)" (`commercial`), "Company / fleet" (`fleet`).
4. THE App SHALL let a Signed_In_User whose Role is `owner`, `manager` or `service_adviser` edit an existing vehicle's details, limited to the columns Spec 1 grants `authenticated` UPDATE on.
5. THE App SHALL NOT offer any control that deletes a vehicle, consistent with Spec 1's no-DELETE grant.

### Requirement 7: Completed service entry

**User Story:** As a service adviser, I want to record a completed service quickly with sensible defaults, so that due dates stay accurate without extra typing.

#### Acceptance Criteria

1. THE Service_Record_Form SHALL let a Signed_In_User whose Role is `owner`, `manager` or `service_adviser` record a completed service for a vehicle, writing to `service_records`.
2. THE Service_Record_Form SHALL pre-fill `mileage_interval` with 3,000 and `service_interval_days` with 90 (the Default_Interval), labelled "3 months (90 days)", each independently editable.
3. THE Service_Record_Form SHALL reject an edited `mileage_interval` above 4,000 or an edited `service_interval_days` above 180 (labelled "6 months (180 days)"), with a plain-English message, before the row is submitted.
4. THE Service_Record_Form SHALL require every mandatory field Spec 1's `service_records` schema requires before allowing submission.
5. THE Service_Record_Form SHALL write labour cost, total cost and invoice reference, where entered, to `service_costs`, not to `service_records`.
6. THE Service_Record_Form SHALL write the mileage entered at the visit to a new `odometer_readings` row with `source` set to `service_visit`.
7. THE Service_Record_Form SHALL NOT be reachable by a Signed_In_User whose Role is `mechanic`.

### Requirement 8: Mechanic view

**User Story:** As a mechanic, I want to see vehicles and service history and add mileage readings, so that I can do my job without reaching customer, consent or cost data.

#### Acceptance Criteria

1. THE Mechanic_View SHALL show vehicles and service records as read-only.
2. THE Mechanic_View SHALL let a Signed_In_User whose Role is `mechanic` add an `odometer_readings` row.
3. THE Mechanic_View SHALL NOT issue any query that requests a customer field, a consent field, or a cost field (`labour_cost`, `total_cost`, `invoice_reference`).
4. THE Mechanic_View SHALL NOT render any customer name, phone number, consent status or cost value on any screen, consistent with Spec 1's Requirement 7.6.

### Requirement 9: CSV import — template and parsing

**User Story:** As a service adviser, I want a CSV template and in-browser parsing of my own file, so that I can bring the paper book into the app without needing a developer.

#### Acceptance Criteria

1. THE App SHALL offer a downloadable CSV_Template with the columns named in `docs/product-spec.md` section 7.
2. THE App SHALL parse an uploaded CSV file entirely in the browser, without sending the raw file to any server first.
3. THE App SHALL reject a CSV file with more than 500 CSV_Rows, with a plain-English message, before parsing proceeds to validation.
4. THE Row_Validator SHALL require every CSV_Template field the product spec marks as required, and SHALL report a missing required field as a per-field error.
5. THE Row_Validator SHALL validate a phone field with the Phone_Normaliser and report an unparseable phone as a per-field error.
6. THE Row_Validator SHALL validate a plate field with the Plate_Normaliser.
7. THE Row_Validator SHALL parse a date field only in `DD/MM/YYYY` format and report any other format as a per-field error.
8. THE Import_Preview SHALL list every CSV_Row with its validation result, showing field-level errors next to the row, before any row is imported.

### Requirement 10: CSV import — duplicate detection and confirmation

**User Story:** As a service adviser, I want possible duplicates flagged, not merged automatically, so that I stay in control of the workshop's records.

#### Acceptance Criteria

1. THE App SHALL detect a Duplicate_Match by checking, in order, phone, then plate, then VIN, against both other CSV_Rows in the same file and existing `customers`/`vehicles` rows in the Workshop.
2. WHEN a CSV_Row is a Duplicate_Match, THE Import_Preview SHALL show "Possible duplicate" on that row with the choices "Skip" and "Link to existing".
3. THE App SHALL NOT merge a Duplicate_Match's fields into an existing record automatically under any circumstance.
4. THE App SHALL import only the CSV_Rows the Signed_In_User has confirmed, after they have resolved every flagged Duplicate_Match with "Skip" or "Link to existing".
5. WHEN import completes, THE Import_Summary SHALL report the count of rows imported, the count skipped, and the count that ended in error.
6. THE App SHALL perform every import write through the Data_API as the Signed_In_User, so that Spec 1's row-level security applies to each row exactly as it would to a manually entered row.

### Requirement 11: Demo data for CSV import

**User Story:** As a developer, I want a realistic sample CSV with deliberate problems, so that the import flow can be demonstrated and tested without real data.

#### Acceptance Criteria

1. THE Sample_CSV SHALL contain 30 CSV_Rows and SHALL live at `docs/samples/`.
2. THE Sample_CSV SHALL include at least one deliberate duplicate (by phone, plate or VIN) and at least one deliberate validation error.
3. THE Sample_CSV SHALL use only `@example.com` email addresses, phone numbers in the `+234 800 000 0xxx` format, and plates beginning `DEM`.

### Requirement 12: Tests

**User Story:** As a developer, I want fast, targeted tests for the new normalisers, the import flow and role boundaries, so that correctness is checked without slowing down the suite.

#### Acceptance Criteria

1. THE test suite SHALL run with test concurrency 1, consistent with Spec 1's suite.
2. THE test suite SHALL include a property test for the Phone_Normaliser proving that normalising an already-normalised number is a no-op (idempotence).
3. THE test suite SHALL include a property test for the Phone_Normaliser proving a number in a non-Nigerian Country_Setting is normalised using that country's convention through the same function, not a separate code path.
4. THE test suite SHALL include a property test for the Plate_Normaliser proving idempotence and that its output always matches Spec 1's `plate_normalised` check constraint.
5. THE test suite SHALL include a property test for the Row_Validator proving that a well-formed row is always accepted and a row violating any one required rule is always rejected with an error naming that field.
6. THE test suite SHALL include an integration test that imports the Sample_CSV against the Local_Stack and asserts the resulting counts and that every deliberate duplicate was flagged, not merged.
7. THE test suite SHALL include a test proving that no query issued by the Mechanic_View requests a customer, consent or cost field.
8. THE test suite SHALL include a test proving that the Demo_User can read and write only the Demo_Workshop's data.

### Requirement 13: Delivery rules

**User Story:** As the project owner, I want this spec planned, built and tested in the same disciplined way as Spec 1, so that nothing risky or costly happens.

#### Acceptance Criteria

1. THE Delivery_Process SHALL produce requirements, then design, then tasks, and SHALL wait for the user's approval of each before proceeding to the next.
2. THE Delivery_Process SHALL build and test the App on the Local_Stack before any deployment.
3. THE Delivery_Process SHALL stop after each checkpoint in the tasks document for the user's review.
4. THE Delivery_Process SHALL deploy to the Preview_Environment only, and only in the final checkpoint, and only after the user says to proceed.
5. THE Delivery_Process SHALL NOT deploy to production.
6. THE Delivery_Process SHALL NOT add an AWS service beyond what Spec 1 already uses.
7. THE Delivery_Process SHALL NOT use any real customer data anywhere in code, tests, fixtures or samples.

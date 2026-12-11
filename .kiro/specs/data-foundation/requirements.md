# Requirements Document

## Introduction

Spec 1 delivers the data foundation for Nineties Auto Care, a mobile-first web app that helps a Lagos workshop bring customers back for servicing on time. It covers the database tables, row-level security (RLS), staff roles, fictional demo data and the tests that prove one workshop cannot see or change another workshop's data.

The work is built and tested on the local Amplify Gen 3 stack first, then deployed once to the preview environment. It does not include any user interface, CSV import, reminder engine, AI, QR page, Lambda function or EventBridge schedule. Those belong to later specs (see `docs/product-spec.md`, section 9).

Decisions already agreed with the product owner and reflected here:

- Mechanics see vehicles, service records and odometer readings only. They never see a customer name, phone number or cost. Costs live in a separate `service_costs` table.
- `workshop_id` is added to `consents`, `customer_replies` and `vehicle_passports`, and child rows use composite foreign keys so they cannot point at another workshop's rows.
- Sign-in user ids are `text`. Business ids are `uuid`.
- Consents are append-only, and the latest row for a customer, channel and purpose wins.
- `photos` is an unused `jsonb` column defaulting to `'[]'`.
- Invite-by-email is deferred. Demo members are seeded, and owners or managers add members by user id.
- Before the spec is finished, a written finding states whether an external AWS Lambda function can write to the backend with full access. The Lambda itself is not built here.

## Glossary

- **Data_Foundation**: The set of tables, columns, constraints, indexes, views, functions, triggers, grants and RLS policies delivered by this spec in the `public` and `private` schemas.
- **Backend**: The Amplify Gen 3 managed backend of the app: PostgreSQL, sign-in and the Data_API.
- **Data_API**: The PostgREST-compatible REST endpoint of the Backend, reached with the publishable key and, for signed-in users, a Bearer token.
- **Migration**: An ordered SQL file in the `migrations/` folder, applied by `aws amplifygen3 local migration apply` locally and by `deploy` in the cloud.
- **Local_Stack**: The Docker-based local copy of the Backend started with `aws amplifygen3 local run`.
- **Preview_Environment**: The Amplify environment named `preview` in app `nineties-auto-care`, region `eu-west-1`, in the competition account (ID in .secrets/aws-account-id).
- **Business_Table**: Each of these tables in the `public` schema: `workshops`, `workshop_members`, `customers`, `consents`, `vehicles`, `odometer_readings`, `service_records`, `service_costs`, `reminders`, `customer_replies`, `vehicle_passports`, `audit_log`.
- **Workshop**: One tenant business, a row in `workshops`.
- **Member**: A sign-in user with a row in `workshop_members` for a Workshop.
- **Role**: One of `owner`, `manager`, `service_adviser` or `mechanic`, stored in `workshop_members.role`.
- **Signed_In_User**: A caller of the Data_API that presents a valid user token (database role `authenticated`).
- **Anonymous_Caller**: A caller of the Data_API that presents only the publishable key (database role `anon`).
- **Service_Role_Caller**: A server-side caller that signs requests with AWS credentials and no key, and so runs as `service_role`, which bypasses RLS.
- **Create_Workshop_Function**: The `public.create_workshop` database function that creates a Workshop and makes the caller its `owner`.
- **Passport_Function**: The `public.get_vehicle_passport` database function that returns a vehicle's public service history for a passport token.
- **Current_Consents_View**: The `public.current_consents` view that returns, for each customer, channel and purpose, the latest consent row.
- **Seed_Data**: The fictional demo rows in `seed.sql`, loaded with `local backend seed` or `backend seed --env preview`.
- **Isolation_Test_Suite**: The automated tests in `tests/` that call the Data_API as different users and Roles.
- **Workshop_A**: The fictional demo Workshop that has one Member for each Role.
- **Workshop_B**: The fictional second demo Workshop used to prove isolation from Workshop_A.
- **Delivery_Process**: The sequence of commands and checks used to build, test, deploy and commit this spec.
- **Documentation**: The Markdown files in `docs/` and the spec folder written by this spec.

## Requirements

### Requirement 1: Migration-based schema delivery

**User Story:** As a developer, I want every schema change delivered as an ordered migration file, so that the same database can be rebuilt locally and in preview.

#### Acceptance Criteria

1. THE Data_Foundation SHALL be defined only by Migration files in the `migrations/` folder.
2. WHEN a Migration creates a Business_Table, THE Migration SHALL enable RLS on that table, grant its privileges and create its policies in the same file.
3. WHEN all Migrations are applied to an empty Local_Stack, THE Backend SHALL contain every Business_Table in the `public` schema.
4. THE Data_Foundation SHALL add schema changes as new Migration files and SHALL NOT edit a Migration after it has been applied.
5. THE Data_Foundation SHALL place every function that bypasses RLS in a schema named `private` that the Data_API does not serve, except the Create_Workshop_Function and the Passport_Function.
6. WHEN `aws amplifygen3 local migration list` runs after all Migrations are applied, THE Local_Stack SHALL report no pending Migration.

### Requirement 2: Workshop separation

**User Story:** As a workshop owner, I want my data kept apart from every other workshop, so that many workshops can share the app safely.

#### Acceptance Criteria

1. THE Data_Foundation SHALL include a `workshop_id` column in every Business_Table other than `workshops`.
2. WHEN a Signed_In_User reads a Business_Table, THE Backend SHALL return only rows whose Workshop the user is a Member of.
3. IF a Signed_In_User inserts a row whose `workshop_id` is a Workshop the user is not a Member of, THEN THE Backend SHALL reject the insert.
4. IF a Signed_In_User updates or deletes a row in a Workshop the user is not a Member of, THEN THE Backend SHALL leave that row unchanged.
5. IF an update changes the `workshop_id` of an existing row, THEN THE Data_Foundation SHALL reject the update.
6. IF a child row references a parent row whose `workshop_id` differs from the child's `workshop_id`, THEN THE Data_Foundation SHALL reject the write.
7. THE Data_Foundation SHALL apply the same-Workshop check in criterion 6 to these references: vehicles to customers, consents to customers, odometer_readings to vehicles, service_records to vehicles, service_costs to service_records, reminders to vehicles, reminders to service_records, customer_replies to reminders, and vehicle_passports to vehicles.

### Requirement 3: Identifiers and data constraints

**User Story:** As a developer, I want consistent identifiers and strict data rules, so that bad data is rejected at the database and later specs can rely on it.

#### Acceptance Criteria

1. THE Data_Foundation SHALL define every `id` column as a `uuid` with default `gen_random_uuid()`.
2. THE Data_Foundation SHALL define every column that holds a sign-in user id as `text`.
3. IF a `phone_e164` or `whatsapp_e164` value is not a plus sign followed by 8 to 15 digits starting 1 to 9, THEN THE Data_Foundation SHALL reject the row.
4. IF a column that the product spec limits to a fixed set of values receives a value outside that set, THEN THE Data_Foundation SHALL reject the row.
5. IF `vehicles.plate_normalised` contains a lower-case letter or a whitespace character, THEN THE Data_Foundation SHALL reject the row.
6. IF a mileage or kilometre column receives a negative number, THEN THE Data_Foundation SHALL reject the row.
7. THE Data_Foundation SHALL give every constraint, index and policy an explicit descriptive name.

### Requirement 4: Deny by default and least privilege

**User Story:** As a workshop owner, I want access denied unless a rule allows it, so that a mistake cannot expose customer data.

#### Acceptance Criteria

1. THE Data_Foundation SHALL enable RLS on every Business_Table.
2. THE Data_Foundation SHALL grant the Anonymous_Caller no privilege on any Business_Table.
3. THE Data_Foundation SHALL grant each Business_Table privileges only to the `authenticated` database role and only for operations that at least one policy covers.
4. WHEN no policy permits an operation for a caller on a Business_Table, THE Backend SHALL return an empty result for a read and reject a write by that caller.
5. THE Data_Foundation SHALL NOT contain a policy on a Business_Table whose condition is always true.
6. THE Data_Foundation SHALL create every view with the `security_invoker` option on.
7. WHERE a function is defined with `SECURITY DEFINER`, THE Data_Foundation SHALL set its `search_path` to empty and schema-qualify every object it references.
8. WHEN `aws amplifygen3 local db lint --level error --fail-on error` runs, THE Data_Foundation SHALL produce no error findings.

### Requirement 5: Owner and manager access

**User Story:** As an owner or manager, I want full working access to my workshop's data, so that I can run the business.

#### Acceptance Criteria

1. THE Backend SHALL determine a user's Role in a Workshop from `workshop_members` on every request and SHALL NOT use token claims.
2. WHILE a Signed_In_User is a Member with Role `owner` or `manager`, THE Backend SHALL allow that user to read every row of every Business_Table that belongs to that Workshop.
3. WHILE a Signed_In_User is a Member with Role `owner` or `manager`, THE Backend SHALL allow that user to insert and update rows in `customers`, `vehicles`, `service_records` and `service_costs` of that Workshop.
4. WHILE a Signed_In_User is a Member with Role `owner` or `manager`, THE Backend SHALL allow that user to insert rows in `consents` and `odometer_readings` of that Workshop.
5. WHILE a Signed_In_User is a Member with Role `owner` or `manager`, THE Backend SHALL allow that user to update rows in `reminders` and to insert and update rows in `customer_replies` and `vehicle_passports` of that Workshop.
6. WHILE a Signed_In_User is a Member with Role `owner` or `manager`, THE Backend SHALL allow that user to update the `workshops` row of that Workshop.
7. WHEN a Member's Role changes or the Member is removed, THE Backend SHALL apply the new access on the next request.

### Requirement 6: Service adviser access

**User Story:** As a service adviser, I want to manage customers, vehicles and reminders, so that I can bring customers back on time without seeing management data.

#### Acceptance Criteria

1. WHILE a Signed_In_User is a Member with Role `service_adviser`, THE Backend SHALL allow that user to read rows of `customers`, `consents`, `vehicles`, `odometer_readings`, `service_records`, `service_costs`, `reminders`, `customer_replies` and `vehicle_passports` of that Workshop.
2. WHILE a Signed_In_User is a Member with Role `service_adviser`, THE Backend SHALL allow that user to insert and update rows in `customers`, `vehicles`, `service_records`, `service_costs`, `customer_replies` and `vehicle_passports` of that Workshop.
3. WHILE a Signed_In_User is a Member with Role `service_adviser`, THE Backend SHALL allow that user to insert rows in `consents` and `odometer_readings` and to update rows in `reminders` of that Workshop.
4. WHILE a Signed_In_User is a Member with Role `service_adviser`, THE Backend SHALL return no rows from `audit_log` for that Workshop.
5. WHILE a Signed_In_User is a Member with Role `service_adviser`, THE Backend SHALL return only that user's own row from `workshop_members`.
6. IF a Member with Role `service_adviser` inserts, updates or deletes a `workshop_members` row, or updates the `workshops` row, THEN THE Backend SHALL reject the change.

### Requirement 7: Mechanic access and privacy

**User Story:** As a mechanic, I want to see vehicles and service history and add mileage readings, so that I can do my job without access to customer details or money.

#### Acceptance Criteria

1. WHILE a Signed_In_User is a Member with Role `mechanic`, THE Backend SHALL allow that user to read rows of `vehicles`, `service_records` and `odometer_readings` of that Workshop.
2. WHILE a Signed_In_User is a Member with Role `mechanic`, THE Backend SHALL allow that user to insert rows in `odometer_readings` of that Workshop.
3. WHILE a Signed_In_User is a Member with Role `mechanic`, THE Backend SHALL return no rows from `customers`, `consents`, `service_costs`, `reminders`, `customer_replies`, `vehicle_passports` or `audit_log`.
4. WHILE a Signed_In_User is a Member with Role `mechanic`, THE Backend SHALL return only that user's own row from `workshop_members`.
5. IF a Member with Role `mechanic` attempts any write other than inserting into `odometer_readings`, THEN THE Backend SHALL reject the write.
6. THE Data_Foundation SHALL NOT expose a customer name, phone number, email, address or cost value to a Member with Role `mechanic` through any table, view or function.

### Requirement 8: Workshop creation and membership

**User Story:** As a new workshop owner, I want to create my workshop and add my staff by user id, so that the right people have the right access.

#### Acceptance Criteria

1. WHEN a Signed_In_User calls the Create_Workshop_Function with a name and city, THE Create_Workshop_Function SHALL create one `workshops` row with `default_km_per_day` set to 30 and one `workshop_members` row that makes the caller `owner`, in one transaction.
2. IF an Anonymous_Caller calls the Create_Workshop_Function, THEN THE Backend SHALL reject the call.
3. IF the name passed to the Create_Workshop_Function is empty or only whitespace, THEN THE Create_Workshop_Function SHALL reject the call and create no rows.
4. WHEN a Member with Role `owner` or `manager` inserts a `workshop_members` row with an existing sign-in user id and a Role, THE Backend SHALL create the membership.
5. IF a `workshop_members` row names a user id that is not an existing sign-in user, THEN THE Data_Foundation SHALL reject the row.
6. THE Data_Foundation SHALL allow a user at most one Role in a Workshop.
7. IF a Member with Role `manager` creates, changes or removes a `workshop_members` row whose Role is `owner`, THEN THE Backend SHALL reject the change.
8. IF a change would leave a Workshop with no `owner`, THEN THE Data_Foundation SHALL reject the change.
9. WHEN a Member with Role `owner` or `manager` updates a `workshop_members` row, THE Backend SHALL allow the change only to the Role column.

### Requirement 9: Customers and append-only consent

**User Story:** As a service adviser, I want a permanent record of each customer's consent, so that reminders respect consent and opt-outs.

#### Acceptance Criteria

1. WHEN a consent is recorded, THE Data_Foundation SHALL store it as a new `consents` row and SHALL NOT change an earlier row.
2. THE Data_Foundation SHALL grant no UPDATE or DELETE privilege on `consents` to any database role.
3. THE Current_Consents_View SHALL return, for each customer, channel and purpose, only the `consents` row with the latest `captured_at`.
4. IF a customer has no `consents` row for a channel and purpose, THEN THE Current_Consents_View SHALL return no row with status `given` for that combination.
5. WHEN the latest `consents` row for a customer, channel and purpose has status `withdrawn`, THE Current_Consents_View SHALL return that row with status `withdrawn`.
6. IF a `consents` row is inserted with `captured_by` different from the caller's user id, THEN THE Data_Foundation SHALL reject the row.
7. THE Data_Foundation SHALL NOT grant DELETE on `customers` to any database role.

### Requirement 10: Vehicles and odometer readings

**User Story:** As a service adviser, I want vehicle records that allow possible duplicates and keep every mileage reading, so that staff decide on duplicates and mileage history stays intact.

#### Acceptance Criteria

1. THE Data_Foundation SHALL NOT reject a customer solely because its `phone_e164` matches another customer in the same Workshop.
2. THE Data_Foundation SHALL NOT reject a vehicle solely because its `plate_normalised` or `vin` matches another vehicle in the same Workshop.
3. THE Data_Foundation SHALL provide an index on each of `customers.phone_e164`, `vehicles.plate_normalised` and `vehicles.vin`, each led by `workshop_id`.
4. THE Data_Foundation SHALL grant no UPDATE or DELETE privilege on `odometer_readings` to any database role.
5. THE Data_Foundation SHALL grant no DELETE privilege on `vehicles` to any database role.
6. WHEN a `vehicles` row is inserted without `km_per_day_source`, THE Data_Foundation SHALL store `default`.

### Requirement 11: Service records and costs

**User Story:** As an owner, I want service dates calculated consistently and costs kept apart, so that due dates are reliable and mechanics never see money.

#### Acceptance Criteria

1. THE Data_Foundation SHALL calculate `service_records.next_due_date` as `last_service_date` plus `service_interval_days`.
2. THE Data_Foundation SHALL calculate `service_records.next_due_mileage` as `last_service_mileage` plus `mileage_interval`.
3. IF `service_interval_days` or `last_service_date` is null, THEN THE Data_Foundation SHALL store a null `next_due_date`.
4. IF `mileage_interval` or `last_service_mileage` is null, THEN THE Data_Foundation SHALL store a null `next_due_mileage`.
5. IF `service_interval_days` or `mileage_interval` is zero or negative, THEN THE Data_Foundation SHALL reject the row.
6. THE Data_Foundation SHALL store `labour_cost`, `total_cost` and `invoice_reference` only in `service_costs` and SHALL NOT include them in `service_records`.
7. THE Data_Foundation SHALL allow at most one `service_costs` row for each service record.
8. THE Data_Foundation SHALL define `service_records.photos` as `jsonb` with default `'[]'` and SHALL NOT use it in any policy, function or view.
9. THE Data_Foundation SHALL grant no DELETE privilege on `service_records` or `service_costs` to any database role.
10. THE Data_Foundation SHALL include a `warranty_period_days` column on `service_records`.
11. IF `service_records.warranty_period_days` is negative, THEN THE Data_Foundation SHALL reject the row.

### Requirement 12: Reminders and replies

**User Story:** As a service adviser, I want reminder and reply records that can never duplicate, so that no customer is messaged twice for the same service point.

#### Acceptance Criteria

1. IF a `reminders` row repeats an existing `service_record_id` and `lead_days` pair, THEN THE Data_Foundation SHALL reject the row.
2. IF `reminders.lead_days` is not 30, 14, 7 or 0, THEN THE Data_Foundation SHALL reject the row.
3. WHEN a `reminders` row is inserted without `outcome`, THE Data_Foundation SHALL store `pending`.
4. THE Data_Foundation SHALL grant INSERT on `reminders` to no Signed_In_User and no Anonymous_Caller.
5. WHEN a Service_Role_Caller inserts a `reminders` row, THE Backend SHALL accept it.
6. IF `customer_replies.ai_confidence` is outside 0 to 1, THEN THE Data_Foundation SHALL reject the row.
7. WHEN a `customer_replies` row is inserted without `needs_callback`, THE Data_Foundation SHALL store `false`.
8. THE Data_Foundation SHALL grant no DELETE privilege on `reminders` or `customer_replies` to any database role.
9. THE Data_Foundation SHALL include a `booked_for` column on `reminders` that holds the appointment date and time and is null until a booking is made.

### Requirement 13: Vehicle passport

**User Story:** As a car owner or buyer, I want to see a vehicle's verified service history without seeing the owner's details, so that I can trust the car without exposing anyone's data.

#### Acceptance Criteria

1. THE Data_Foundation SHALL generate each `vehicle_passports.public_token` from at least 128 bits of secure randomness and SHALL enforce that tokens are unique.
2. WHEN an Anonymous_Caller calls the Passport_Function with the token of an active passport, THE Passport_Function SHALL return the Workshop name, vehicle make, model and year, a masked plate, and the service date and service type of each `completed` service record of that vehicle.
3. THE Passport_Function SHALL mask a plate by replacing every character except the last three with an asterisk.
4. THE Passport_Function SHALL NOT return a customer name, phone number, email, address, VIN, cost, technician or notes.
5. IF the token is unknown or its passport is inactive, THEN THE Passport_Function SHALL return no rows, with the same result in both cases.
6. THE Data_Foundation SHALL grant the Anonymous_Caller EXECUTE on the Passport_Function and on no other function.
7. WHEN `vehicle_passports.active` is set to false, THE Passport_Function SHALL return no rows for that token.

### Requirement 14: Audit log

**User Story:** As an owner, I want a tamper-resistant record of who changed what, so that I can review changes and consent updates.

#### Acceptance Criteria

1. WHEN a row is inserted, updated or deleted in `workshops`, `workshop_members`, `customers`, `consents`, `vehicles`, `service_records`, `service_costs` or `vehicle_passports`, THE Data_Foundation SHALL insert one `audit_log` row with the `workshop_id`, actor, action, entity, entity id and time.
2. THE Data_Foundation SHALL record in `audit_log` the caller's user id as actor when the write is made by a Signed_In_User, and the text `system` when the write has no signed-in user or is signed by an AWS identity rather than a sign-in user (including a `Service_Role_Caller` writing with its own AWS credentials).
3. THE Data_Foundation SHALL record in `audit_log` only identifiers and action names and SHALL NOT copy column values such as names, phone numbers or costs.
4. THE Data_Foundation SHALL grant no INSERT, UPDATE or DELETE privilege on `audit_log` to any database role used by the Data_API.

### Requirement 15: Fictional demo data

**User Story:** As a developer, I want realistic but clearly invented demo data, so that I can build and demonstrate the app without real customer data.

#### Acceptance Criteria

1. THE Seed_Data SHALL be stored in `seed.sql` and SHALL NOT be stored in a Migration.
2. WHEN `seed.sql` runs more than once, THE Seed_Data SHALL leave the same set of rows without duplicates.
3. THE Seed_Data SHALL create Workshop_A with one Member for each Role and Workshop_B with one `owner`.
4. THE Seed_Data SHALL create for Workshop_A at least 6 customers, 8 vehicles, 8 service records with costs, 10 odometer readings, 6 reminders covering at least 4 different statuses, 3 customer replies, one active passport and one inactive passport.
5. THE Seed_Data SHALL create for Workshop_B at least 2 customers, 2 vehicles and 2 service records.
6. THE Seed_Data SHALL include customers with `given` consent, with `withdrawn` consent and with no consent, and one pair of customers in Workshop_A that share a phone number.
7. THE Seed_Data SHALL use only the phone number format `+234 800 000 0xxx` (stored in E.164), the email domain `example.com` and plates beginning with `DEM`.
8. THE Seed_Data SHALL link Members to demo sign-in users by looking up their `example.com` email address, and SHALL NOT contain a password.
9. THE Delivery_Process SHALL NOT commit a demo password, `.secrets/` or `amplify.local.json`.

### Requirement 16: Isolation and role test suite

**User Story:** As a workshop owner, I want automated proof that no workshop can reach another's data and that each Role sees only its own scope, so that I can trust the foundation.

#### Acceptance Criteria

1. THE Isolation_Test_Suite SHALL call the Data_API as separate users: an owner of Workshop_A, a manager, a service adviser and a mechanic of Workshop_A, an owner of Workshop_B, and an Anonymous_Caller.
2. WHEN the Isolation_Test_Suite runs, THE Isolation_Test_Suite SHALL attempt a cross-Workshop read, insert, update and delete on every Business_Table and SHALL pass only when each attempt is rejected or returns no rows.
3. WHEN the Isolation_Test_Suite runs, THE Isolation_Test_Suite SHALL check every Role against every Business_Table and operation and SHALL pass only when the result matches the access defined in Requirements 5 to 8.
4. WHEN the Isolation_Test_Suite runs, THE Isolation_Test_Suite SHALL confirm that the Anonymous_Caller reads no rows from any Business_Table.
5. WHEN the Isolation_Test_Suite runs, THE Isolation_Test_Suite SHALL confirm that a cross-Workshop reference is rejected for each reference listed in Requirement 2.
6. WHEN the Isolation_Test_Suite runs, THE Isolation_Test_Suite SHALL confirm that the Passport_Function output contains none of the fields excluded by Requirement 13.
7. WHEN the Isolation_Test_Suite runs, THE Isolation_Test_Suite SHALL confirm that RLS is enabled on every Business_Table.
8. WHEN the Isolation_Test_Suite finishes, THE Isolation_Test_Suite SHALL print a pass or fail line for each case and exit with a non-zero status if any case failed.
9. WHEN the Isolation_Test_Suite finishes, THE Isolation_Test_Suite SHALL delete every test user and test row that it created, by key.
10. THE Isolation_Test_Suite SHALL read the backend URL and publishable key from environment variables and SHALL NOT contain a secret.
11. THE Isolation_Test_Suite SHALL run against both the Local_Stack and the Preview_Environment.
12. THE Isolation_Test_Suite SHALL include a unit test for each calculation and validation rule in Requirements 3, 9, 11, 12 and 13.

### Requirement 17: Delivery rules

**User Story:** As the project owner, I want the work built locally, deployed only to preview and kept inside the agreed account and budget, so that nothing risky or costly happens.

#### Acceptance Criteria

1. WHEN the Delivery_Process is about to run an AWS command that creates, updates or deletes a resource, THE Delivery_Process SHALL first run `aws sts get-caller-identity` with profile `nineties-comp` and confirm that the account is the competition account (ID in .secrets/aws-account-id).
2. THE Delivery_Process SHALL run every AWS command with profile `nineties-comp` and region `eu-west-1`.
3. THE Delivery_Process SHALL apply and test every Migration on the Local_Stack before any deployment.
4. WHEN all Isolation_Test_Suite cases pass on the Local_Stack, THE Delivery_Process SHALL deploy to the Preview_Environment with `aws amplifygen3 deploy --prebuilt public`.
5. WHEN the deployment to the Preview_Environment succeeds, THE Delivery_Process SHALL run `aws amplifygen3 migration list --env preview` and `aws amplifygen3 db lint --env preview` and report their results.
6. WHEN the deployment to the Preview_Environment succeeds, THE Delivery_Process SHALL run the Isolation_Test_Suite against the Preview_Environment.
7. THE Delivery_Process SHALL NOT deploy to production or run Seed_Data on production.
8. THE Delivery_Process SHALL NOT select a paid Amplify plan or add an AWS service other than the Amplify backend.
9. THE Delivery_Process SHALL NOT commit `.secrets/`, `amplify.local.json`, `.env*`, `.amplify/` or `docs/build-evidence/`.
10. WHEN a Migration is added or changed, THE Delivery_Process SHALL regenerate the TypeScript types file with `aws amplifygen3 local gen-types --output-file <path>`.
11. THE Delivery_Process SHALL push to GitHub only after the Isolation_Test_Suite passes.

### Requirement 18: Server-side access finding

**User Story:** As the project owner, I want to know whether an external Lambda function can write to the backend with full access, so that the later reminder engine design is sound.

#### Acceptance Criteria

1. WHEN a Service_Role_Caller reads or writes any Business_Table on the Local_Stack, THE Backend SHALL accept the request regardless of RLS.
2. WHEN the implementation of this spec is otherwise complete, THE Documentation SHALL state whether an external Lambda function can write to the Backend with full access.
3. THE Documentation SHALL cite the official AWS page used for the finding and name the IAM action, the resource and the client option the finding relies on.
4. THE Documentation SHALL list each point of the finding that this spec did not verify by running it.
5. THE Delivery_Process SHALL NOT create a Lambda function, an EventBridge schedule or a SAM template in this spec.

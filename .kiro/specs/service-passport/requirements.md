# Requirements Document

## Introduction

Spec 5 (Service Passport) delivers feature F5 of `docs/product-spec.md`: a public page for each
vehicle, reached by scanning a QR sticker, plus the workshop controls behind it. The page shows when
the car's next service is due and its verified service history. It is useful when the car is sold,
because the buyer can trust the history without learning anything about the owner. The page layout
follows `docs/design-system.md` §6 and the landing-page sample button follows §10.

It builds on Spec 1 (`vehicle_passports`, the existing `get_vehicle_passport` function, Requirement
13), Spec 2 (service records), Spec 3 (the nightly Demo_Reset) and Spec 4b (the pattern for a
reasoned, audited, never-deleting correction: the mileage void).

Out of scope: owner login or any owner account, a passport for a vehicle with no workshop record,
prices or payment information, photos, sharing by e-mail or SMS, automatic WhatsApp messaging, and
offline use of the public page.

Decisions already given by the user and reflected here:

- The page URL carries an unguessable token, never a plate or VIN.
- Public access is one narrow `SECURITY DEFINER` function that returns only the allowed fields. The
  existing `get_vehicle_passport` function is extended rather than adding new tables where possible.
- "Contact workshop" and "Report an error" are click-to-chat links to the **workshop's** own
  WhatsApp number, never the owner's.
- The car drawings are our own SVGs, one per body type (saloon, SUV, pickup, hatchback), drawn from
  generic proportions only.
- Re-issuing a passport is owner or manager only, revokes the old token and is audited.
- A completed service record that appears on a passport cannot be edited in place. A correction
  needs a reason, deletes nothing and is audited, like the mileage void.
- The nightly Demo_Reset reseeds a demo passport with a fixed token, so "Scan a sample passport"
  always works.
- Rules: show every migration's SQL in full and wait for the user's go before applying it; no new AWS
  service and no new npm package without asking; fictional data only; no car brand names in demo
  data or copy; no deploy and no commit without the user's go-ahead.

Points the requirements settle by a default that the user can change at review (each is marked
**Default** where it is used, and listed again in the closing section):

1. **Body type has no column today.** `vehicles` has no body-type field, and the demo cars keep the
   body type in the free-text `model` ("Saloon", "Hatchback", "Pickup", "SUV", "Bus"). The default is
   one new nullable column, `vehicles.body_type`, limited to the four drawable values, set by staff
   on the vehicle screen and filled for the demo cars.
2. **Record ID on a public page.** `docs/design-system.md` §6 says "no internal codes", but the user
   asked for a record ID on each entry. The default is a short, read-only **Record_Reference**
   derived from the record's id, shown so a viewer can quote it in "Report an error", with §6
   updated to allow it.
3. **QR image (changed at review).** The user does not want an encoder written in this project. One
   small, well-known, dependency-free QR package is proposed in the design (the QR_Package). It is
   installed only after the user approves it by name and version, and with `--ignore-scripts`.
4. **Interval bar basis.** The bar uses days since the latest completed service against that
   record's interval in days. Where the record has only a mileage interval, the bar is left out and
   the due mileage is shown as text, because the public page does not publish the car's current
   mileage.
5. **Who may correct a record.** Owner or manager only, like the mileage void. Service advisers can
   still add new records.
6. **What the lock covers.** The fields the passport shows or derives from (service date, mileage,
   intervals, service type, status) are locked. Private fields (technician, notes, parts, photos,
   warranty) and costs stay editable, because they never reach the page.
7. **How a corrected record looks publicly.** The replacement is listed with "Corrected on 12 Dec
   2026". The replaced record is not listed. The correction reason is never public.

## Glossary

- **App**: The signed-in web application, as in Spec 4a and Spec 4b.
- **Passport_Page**: The public page at `#/passport/<token>` that shows one vehicle's passport. It
  needs no sign-in.
- **Passport_Token**: The random value in `vehicle_passports.public_token` that identifies a
  passport in a Passport_Page address (at least 128 bits, unique, from Spec 1).
- **Passport_Function**: The `public.get_vehicle_passport` database function from Spec 1, extended by
  this spec. It is the only data source of the Passport_Page.
- **Passport_Record**: A `service_records` row with status `completed` that belongs to a vehicle
  with a `vehicle_passports` row and has not been replaced by a correction.
- **Latest_Record**: The Passport_Record with the most recent service date.
- **Next_Due**: The due date and due mileage of the Latest_Record (`next_due_date` and
  `next_due_mileage`).
- **Interval_Bar**: The bar on the Passport_Page hero that shows how much of the service interval has
  passed.
- **Verified_Stamp**: The "Verified by [workshop name]" stamp drawn in CSS and SVG on each history
  entry.
- **Record_Reference**: A short read-only reference derived from a record's id (the first 8
  characters of its id, in upper case), shown on each history entry.
- **Masked_Plate**: The plate with every character except the last three replaced by an asterisk, as
  in Spec 1.
- **Workshop_WhatsApp**: `workshops.whatsapp_number`, the workshop's own number.
- **Contact_Link**: The "Contact workshop" click-to-chat (`wa.me`) link to the Workshop_WhatsApp.
- **Report_Link**: The "Report an error" click-to-chat link to the Workshop_WhatsApp, with the
  Record_Reference in its prepared message.
- **Never_Public_Data**: The owner's name, phone number, e-mail and address, any price or payment
  status, internal notes, technician names, the full plate and the VIN.
- **Car_Drawing**: One of the four project-made SVG illustrations: saloon, SUV, pickup, hatchback.
- **Body_Type**: One of `saloon`, `suv`, `pickup`, `hatchback`, stored in `vehicles.body_type`.
- **Passport_Panel**: The staff section on the vehicle screen that shows the passport link and QR
  code and holds the Re_Issue action.
- **Re_Issue**: Replacing a vehicle's Passport_Token with a new one so the old link stops working.
- **Locked_Record**: A Passport_Record. It cannot be edited in place in its locked fields.
- **Locked_Field**: A column of a Locked_Record that the passport shows or derives a shown value
  from: service date, service mileage, service interval days, mileage interval, service type and
  status.
- **Correction**: The audited action that replaces or withdraws a Locked_Record. It needs a reason
  and deletes nothing.
- **Correction_Reason**: The text of 3 to 200 characters that staff give for a Correction.
- **Withdrawn_Record**: A Locked_Record that a Correction has taken off the passport. It is stored
  with status `cancelled`.
- **Management_Role**: `owner` or `manager`.
- **Staff_Role**: `owner`, `manager` or `service_adviser`.
- **Demo_Workshop**, **Demo_Reset**, **Demo_Session**, **Demo_User**: As defined in Spec 3 and
  Spec 4a.
- **Demo_Passport**: The passport of one fixed demo vehicle, with a fixed Demo_Token.
- **Demo_Token**: The fixed Passport_Token of the Demo_Passport. It is fictional and public by
  design.
- **Lagos_Today**: The current calendar day in Africa/Lagos, as in Spec 4a.
- **Stamp_Press**: The one motion moment of the page: each Verified_Stamp presses in.
- **QR_Package**: The one small, dependency-free npm package that turns the passport address into a QR
  matrix. The design names it; it is installed only with the user's approval.
- **Anonymous_Caller**, **Signed_In_User**, **Workshop**, **Role**, **Local_Stack**,
  **Preview_Environment**, **Delivery_Process**, **Data_Foundation**, **Isolation_Test_Suite**: As
  defined in Spec 1.
- **Reminder_Job**: The nightly Lambda function from Spec 3.

## Requirements

### Requirement 1: Public page at an unguessable address

**User Story:** As a car buyer, I want to scan a sticker and see the car's service history without
signing in, so that I can judge the car on the spot.

#### Acceptance Criteria

1. WHEN a visitor opens `#/passport/<token>`, THE Passport_Page SHALL load without sign-in and
   without a Demo_Session.
2. THE Passport_Page address SHALL contain the Passport_Token and no plate, VIN, vehicle id,
   customer id or workshop id.
3. THE Data_Foundation SHALL keep generating each Passport_Token from at least 128 bits of secure
   randomness and keep it unique.
4. THE Passport_Page SHALL get its data only by calling the Passport_Function with the token from the
   address, and SHALL NOT read any table or any other function.
5. WHILE the Passport_Page is loading, THE Passport_Page SHALL show a plain "Loading passport…"
   message.
6. IF the Passport_Page cannot reach the service, THEN THE Passport_Page SHALL show "We couldn't load
   this passport. Check your network and try again." with a "Try again" button of at least 48 by 48
   CSS pixels.
7. THE Passport_Page SHALL ask the browser not to index it, with a `noindex` robots instruction.
8. THE Passport_Page SHALL NOT send the Passport_Token to any third-party address, including in a
   referrer.

### Requirement 2: Link that is no longer valid

**User Story:** As a car buyer holding an old sticker, I want a clear message when the link is dead,
so that I know to ask the workshop for the current one.

#### Acceptance Criteria

1. IF the Passport_Function returns no rows for the token, THEN THE Passport_Page SHALL show the
   heading "This passport link is no longer valid" and one sentence telling the visitor to ask the
   workshop for the current QR code.
2. THE Passport_Page SHALL show the same page for an unknown token, an inactive passport and a
   revoked token, so the page does not reveal which of the three it is.
3. THE Passport_Page SHALL NOT show any vehicle, workshop or service detail on that page.
4. THE no-longer-valid page SHALL use the same header, tokens and footer as the passport and SHALL
   contain no sign-in prompt.

### Requirement 3: Next service due hero

**User Story:** As a car buyer, I want to see when the car is next due for a service, so that I know
whether it has been looked after.

#### Acceptance Criteria

1. THE Passport_Page SHALL show "Next service due" as its hero, above the vehicle details and the
   history.
2. WHERE the Latest_Record has a due date, THE Passport_Page SHALL show that date in the hero in the
   format "Fri 18 Dec 2026".
3. WHERE the Latest_Record has a due mileage, THE Passport_Page SHALL show that mileage in the hero
   with the unit, for example "61,000 km".
4. WHERE the Latest_Record has both a due date and a due mileage, THE Passport_Page SHALL show both,
   labelled "By date" and "By mileage", and SHALL NOT claim which will come first.
5. WHERE the Latest_Record has a due date, THE Passport_Page SHALL show the Interval_Bar filled to
   the whole-number percentage of the interval in days that has passed between the service date and
   Lagos_Today, with the label "N% of interval" (**Default** 4: days only).
6. IF more than 100% of the interval has passed, THEN THE Passport_Page SHALL fill the Interval_Bar
   completely and show the label "Overdue by N days" in place of the percentage.
7. IF the percentage is below 0 because the service date is after Lagos_Today, THEN THE Passport_Page
   SHALL show 0%.
8. WHERE the Latest_Record has no due date, THE Passport_Page SHALL leave out the Interval_Bar and
   SHALL show only the due mileage.
9. IF the Latest_Record has neither a due date nor a due mileage, THEN THE Passport_Page SHALL show
   "No next service date has been set yet." in the hero.
10. IF the vehicle has no Passport_Record, THEN THE Passport_Page SHALL show "No completed service has
    been recorded yet." in the hero and in the history, and no Interval_Bar.
11. THE Interval_Bar SHALL carry a text label and an accessible name so its state is never shown by
    colour or width alone.
12. THE Passport_Page SHALL show the due state with an icon and text as well as the status colour
    token (overdue uses `--status-overdue`, otherwise `--status-due` or `--status-booked` as the
    design system §3 defines), never colour alone.
13. THE Passport_Page SHALL take the due date and due mileage from the Latest_Record only, never from
    an older record.

### Requirement 4: Vehicle details and Car_Drawing

**User Story:** As a car buyer, I want to see the car's basic facts, so that I can check I am looking
at the right car without learning its owner.

#### Acceptance Criteria

1. THE Passport_Page SHALL show the vehicle's make, model, year, fuel type and Masked_Plate.
2. THE Passport_Function SHALL return the plate only in masked form, and no other function or column
   SHALL give the Anonymous_Caller the full plate.
3. IF a vehicle detail (make, model, year or fuel type) is missing, THEN THE Passport_Page SHALL show
   "Not recorded" for it.
4. THE Passport_Page SHALL show the Car_Drawing that matches the vehicle's Body_Type.
5. IF the vehicle has no Body_Type, THEN THE Passport_Page SHALL show the saloon Car_Drawing.
6. THE Passport_Page SHALL mark the Car_Drawing as decorative with empty alternative text, and the
   vehicle details SHALL carry the same facts in text.
7. THE Passport_Page SHALL show the vehicle details under the labels "Make", "Model", "Year", "Fuel"
   and "Plate".

### Requirement 5: Verified service history

**User Story:** As a car buyer, I want a clear list of past services that the workshop stands
behind, so that I can trust what I read.

#### Acceptance Criteria

1. THE Passport_Page SHALL list every Passport_Record, newest service date first.
2. THE Passport_Page SHALL show, for each entry, a plain-English title, the service date, the
   service mileage, a Verified_Stamp and the Record_Reference.
3. WHERE a service type is blank, THE Passport_Page SHALL use the title "Service".
4. WHERE a service mileage is missing, THE Passport_Page SHALL show "Mileage not recorded".
5. THE Verified_Stamp SHALL read "Verified by" followed by the Workshop name, and SHALL be drawn in
   CSS and SVG with no image file.
6. THE Passport_Function SHALL return no technician name, no notes, no parts, no costs and no
   invoice reference for any record.
7. THE Passport_Function SHALL return no record of a service whose status is not `completed`.
8. WHERE a Passport_Record was created by a Correction, THE Passport_Page SHALL show "Corrected on"
   and the correction date on that entry, and SHALL NOT show the Correction_Reason (**Default** 7).
9. THE Passport_Page SHALL NOT list a Withdrawn_Record or a record that a Correction replaced
   (**Default** 7).
10. THE Passport_Page SHALL show the history as a list in which each entry can be read without
    colour, and the Verified_Stamp text SHALL be real text, not only a drawing.

### Requirement 6: Contact the workshop and report an error

**User Story:** As a car buyer, I want to message the workshop about the car or about a wrong entry,
so that I can ask a question without contacting the owner.

#### Acceptance Criteria

1. THE Passport_Page SHALL show a "Contact workshop" button that opens a `wa.me` link to the
   Workshop_WhatsApp.
2. THE Passport_Page SHALL show a "Report an error" button that opens a `wa.me` link to the
   Workshop_WhatsApp.
3. THE Contact_Link message SHALL name the vehicle by make, model, year and Masked_Plate and SHALL
   NOT contain the full plate, the VIN or any owner detail.
4. THE Report_Link message SHALL name the vehicle in the same way and SHALL include the
   Record_Reference of the entry the visitor chose, or no reference when the visitor used the
   page-level button.
5. WHERE a history entry exists, THE Passport_Page SHALL offer "Report an error" on that entry as
   well as once for the whole page.
6. THE Passport_Function SHALL return the Workshop_WhatsApp, and no other phone number.
7. IF the workshop has no Workshop_WhatsApp, THEN THE Passport_Page SHALL leave out both buttons and
   show "This workshop has not added a WhatsApp number yet."
8. THE Passport_Page SHALL show a plain text button with the project's own neutral chat-bubble icon
   and SHALL NOT use the WhatsApp logo or anything that resembles it (design system §5).
9. THE two buttons SHALL be at least 48 by 48 CSS pixels.

### Requirement 7: Footer and last-updated date

**User Story:** As a car buyer, I want to see how fresh the information is and what it does not
contain, so that I know how far to trust it.

#### Acceptance Criteria

1. THE Passport_Page SHALL end with the footer text "This passport shows verified workshop records
   only. No owner contact details or prices are published."
2. THE Passport_Page SHALL show "Last updated" with a date, in the format "18 Dec 2026".
3. THE Passport_Function SHALL return the last-updated date as the latest of: the date the passport
   was issued or re-issued, the date of the most recent Passport_Record change, and the date of the
   most recent Correction.
4. THE Passport_Page SHALL show the footer and the last-updated date on the no-longer-valid page only
   as the footer line, without a last-updated date.

### Requirement 8: Narrow public access and never-public data

**User Story:** As a workshop owner, I want the public page to be unable to leak my customer's
details, so that publishing a passport is safe.

#### Acceptance Criteria

1. THE Passport_Function SHALL be the only way the Anonymous_Caller reaches passport data, as a
   `SECURITY DEFINER` function with an empty `search_path`.
2. THE Data_Foundation SHALL keep granting the Anonymous_Caller EXECUTE on the Passport_Function and
   on no other function, and SHALL grant the Anonymous_Caller no table privilege.
3. THE Passport_Function SHALL return only: workshop name, Workshop_WhatsApp, make, model, year, fuel
   type, Body_Type, Masked_Plate, last-updated date, and for each Passport_Record its service date,
   service type, service mileage, due date, due mileage, service interval in days, Record_Reference
   and correction date.
4. THE Passport_Function SHALL NOT return any Never_Public_Data.
5. IF the token is unknown or its passport is inactive, THEN THE Passport_Function SHALL return no
   rows, with the same result in both cases and in the case of a revoked token.
6. THE Data_Foundation SHALL extend the existing Passport_Function and `vehicle_passports` table and
   SHALL add no new table for the public page.
7. THE Passport_Function SHALL return only the rows of the one vehicle that owns the token.
8. THE Passport_Function SHALL ignore a token of the wrong length or with characters outside the
   token alphabet and return no rows, without an error message that names the cause.
9. THE Data_Foundation SHALL change the Passport_Function by migration, and every migration's SQL
   SHALL be shown in full to the user, who gives the go before it is applied.
10. THE Passport_Page SHALL NOT render any text that the Passport_Function did not return, other than
    its own labels.

### Requirement 9: Body type and Car_Drawings

**User Story:** As a workshop owner, I want the passport to show a drawing of the right kind of car,
so that the page looks like a real vehicle record, without using any maker's artwork.

#### Acceptance Criteria

1. THE App SHALL provide exactly four Car_Drawings: saloon, SUV, pickup and hatchback.
2. THE Car_Drawings SHALL be drawn for this project as SVG from generic proportions, in a neutral
   finish using only design-system tokens for colour.
3. THE Car_Drawings SHALL contain no badge, logo, lettering, real grille or signature shape of any
   real model.
4. THE Car_Drawings, all four together, SHALL weigh less than 40 KB, so the page's critical assets
   stay under the 100 KB of design system §6.
5. THE Car_Drawings SHALL stay readable at 360 CSS pixels width and in both Daylight and Night.
6. THE Data_Foundation SHALL add a nullable `vehicles.body_type` column that accepts only `saloon`,
   `suv`, `pickup` or `hatchback` (**Default** 1).
7. THE App SHALL let a Staff_Role user choose the Body_Type on the vehicle screen, with the labels
   "Saloon", "SUV", "Pickup" and "Hatchback", and a first option "Not set".
8. THE Data_Foundation SHALL leave the grant that stops a mechanic from changing a vehicle in place,
   so a mechanic cannot set the Body_Type.
9. WHEN the migration adds `body_type`, THE Data_Foundation SHALL fill it for existing fictional demo
   cars from their model text, and leave every other vehicle at "Not set".
10. THE project SHALL contain no car brand name in demo data, in copy, or in a Car_Drawing file or its
    comments.
11. WHEN a vehicle's make is a brand name typed by staff, THE Passport_Page SHALL show it as typed,
    because it is the vehicle's own record and not project copy.

### Requirement 10: Staff controls for the passport

**User Story:** As a service adviser, I want to create a passport for a car and give the customer its
QR code, so that the customer can show the history when selling.

#### Acceptance Criteria

1. WHERE the Signed_In_User has a Staff_Role, THE App SHALL show the Passport_Panel on the vehicle
   screen.
2. THE App SHALL show no Passport_Panel to a `mechanic`.
3. WHEN the vehicle has no passport and a Staff_Role user taps "Create passport", THE Data_Foundation
   SHALL create one active passport for that vehicle with a new Passport_Token.
4. WHEN the vehicle has a passport, THE Passport_Panel SHALL show the full passport address, a
   "Copy link" button, a "Open passport" link and a QR code of that address.
5. THE QR code SHALL encode the full passport address and nothing else, and SHALL be produced by the
   QR_Package once the user has approved it (**Changed** 3).
6. THE Passport_Panel SHALL show the QR code large enough to scan from a printed sticker, with a
   quiet zone around it, and a "Print sticker" button that prints the QR code with the Masked_Plate
   and no other owner or vehicle detail.
7. WHILE the passport is inactive, THE Passport_Panel SHALL show "Passport is switched off" and
   SHALL NOT show the QR code.
8. WHEN the user taps "Create passport" while the browser is offline, THE App SHALL refuse it with
   "You're offline."
9. THE Passport_Panel SHALL tell the user, before a passport is first created, that completed
   service records will be locked and can then only be changed by a correction.
10. IF the create call fails, THEN THE Passport_Panel SHALL show a specific, friendly sentence and
    SHALL leave the vehicle as it was.
11. THE Data_Foundation SHALL write one `audit_log` row when a passport is created, with
    identifiers and the action only.

### Requirement 11: Re-issue the passport

**User Story:** As an owner, I want to cancel an old QR sticker and issue a fresh one, so that a link
that has gone to the wrong person stops working.

#### Acceptance Criteria

1. WHERE the Signed_In_User has a Management_Role, THE Passport_Panel SHALL show a "Re-issue
   passport" action.
2. THE App SHALL show no "Re-issue passport" action to a `service_adviser` or `mechanic`.
3. WHEN the user taps "Re-issue passport", THE App SHALL ask for a second confirming tap, with text
   saying that the old link and sticker will stop working.
4. WHEN the user confirms, THE Data_Foundation SHALL replace the vehicle's Passport_Token with a new
   one from at least 128 bits of secure randomness, in one step, so the vehicle never has two valid
   tokens.
5. WHEN a passport is re-issued, THE Data_Foundation SHALL make the old Passport_Token return no
   rows from the Passport_Function.
6. WHEN a passport is re-issued, THE Passport_Panel SHALL show the new address and QR code and say
   "New passport issued. The old link no longer works."
7. WHEN a passport is re-issued, THE Data_Foundation SHALL set the passport to active.
8. THE Data_Foundation SHALL refuse a Re_Issue from any user whose Role is not `owner` or `manager`,
   in the database and not only in the screen.
9. THE Data_Foundation SHALL refuse a Re_Issue for a vehicle of another Workshop.
10. WHEN a passport is re-issued, THE Data_Foundation SHALL write exactly one `audit_log` row with
    action `reissue`, the passport's vehicle and the actor, and SHALL NOT copy the old or new token
    into the audit log.
11. THE Data_Foundation SHALL NOT store the old Passport_Token anywhere after a Re_Issue.
12. WHEN a passport is re-issued, THE App SHALL announce the result in an `aria-live="polite"`
    region.
13. WHILE the browser is offline, THE App SHALL disable "Re-issue passport" with the reason "You're
    offline."
14. WHEN a passport is re-issued, THE Data_Foundation SHALL leave the passport's last-updated date
    changed to that day.

### Requirement 12: Locked service records

**User Story:** As a car buyer, I want the history on the page to be tamper-evident, so that nobody
can quietly rewrite a past service.

#### Acceptance Criteria

1. WHILE a vehicle has a passport, THE Data_Foundation SHALL refuse an in-place change to a
   Locked_Field of any of that vehicle's completed service records.
2. THE Data_Foundation SHALL enforce criterion 1 in the database for every caller, including a
   Management_Role user and a `service_role` caller.
3. WHEN a Staff_Role user opens a Locked_Record, THE App SHALL show it as read-only, with the label
   "Locked: on the vehicle passport" and the one action "Correct this record" for a Management_Role
   user.
4. THE App SHALL show no "Correct this record" action to a `service_adviser` or `mechanic` (**Default**
   5).
5. THE Data_Foundation SHALL leave the Locked_Fields editable on a service record that is not
   completed or that belongs to a vehicle with no passport.
6. THE Data_Foundation SHALL leave the private fields (technician, notes, parts, photos, warranty)
   and the record's costs editable on a Locked_Record (**Default** 6).
7. THE Data_Foundation SHALL NOT delete a Locked_Record or a Withdrawn_Record, and SHALL keep granting
   no DELETE on `service_records`.
8. WHEN a new passport is created for a vehicle, THE Data_Foundation SHALL lock that vehicle's
   existing completed records from that moment, with no change to their content.
9. THE Data_Foundation SHALL leave adding a new completed service record for the vehicle unchanged.
10. THE Data_Foundation SHALL change a record's status from `completed` only through a Correction.
11. THE Data_Foundation SHALL refuse a Signed_In_User's attempt to set `replaced_at`,
    `corrects_record_id` or `recorded_at` on a service record, on insert or on update, through
    column privileges, and SHALL let only the Correction function set `corrects_record_id`.

### Requirement 13: Correct a locked record

**User Story:** As an owner or manager, I want to fix a genuine mistake in a locked record without
losing the original, so that the history stays honest and the passport stays right.

#### Acceptance Criteria

1. WHERE the Signed_In_User has a Management_Role, THE App SHALL show a "Correct this record" action
   on each Locked_Record.
2. WHEN the user taps "Correct this record", THE App SHALL ask for a Correction_Reason and let the
   user either enter the corrected service details or withdraw the record.
3. THE App SHALL ask for a Correction_Reason of 3 to 200 characters before saving.
4. IF the Correction_Reason is missing or outside that length, THEN THE App SHALL refuse it with
   "Write a short reason, between 3 and 200 characters."
5. WHEN a Correction replaces a record, THE Data_Foundation SHALL, in one transaction, store the
   replacement as a new completed record linked to the replaced record, and mark the replaced record
   as replaced with the correcting user, the time and the Correction_Reason.
6. WHEN a Correction replaces or withdraws a record, THE Data_Foundation SHALL set the replaced or
   withdrawn record's status to `cancelled`, so that the Reminder_Job and the Pit_Wall ignore it as
   they ignore any cancelled record.
7. THE Data_Foundation SHALL NOT delete a replaced or withdrawn record, and SHALL refuse every update
   to it for every caller, including updates to its private fields.
8. THE Data_Foundation SHALL NOT allow a Correction to be undone in this build.
9. THE Data_Foundation SHALL refuse a Correction from any user whose Role is not `owner` or
   `manager`, in the database and not only in the screen.
10. THE Data_Foundation SHALL refuse a Correction without a valid Correction_Reason.
11. THE Data_Foundation SHALL refuse a Correction on a record of another Workshop, on a record that is
    not a Locked_Record, and on a record that has already been replaced or withdrawn.
12. WHEN a Correction saves a replacement record, THE Data_Foundation SHALL NOT mark any reminder as
    `returned` because of it and SHALL NOT add an odometer reading or change the vehicle's current
    mileage, because the customer did not come back for a new visit.
13. WHEN a Correction replaces a record whose mileage is a new, higher figure than the vehicle's
    current mileage, THE Data_Foundation SHALL leave the vehicle's current mileage unchanged and
    staff SHALL add a reading in the usual way.
14. WHEN a Correction saves, THE Data_Foundation SHALL write exactly one `audit_log` row with action
    `correct` for the replaced or withdrawn record, with identifiers and the action only, and SHALL
    NOT copy the Correction_Reason or any service value into it. A replacement record also gets the
    usual `insert` row that every new service record gets.
15. THE App SHALL keep a replaced or withdrawn record visible to staff in the vehicle's service
    history, marked "Corrected" with its reason, who corrected it and when.
16. THE Data_Foundation SHALL show the correcting user and reason only to Management_Role users of
    that Workshop.
17. WHEN a Correction saves, THE Passport_Function SHALL return the replacement and no longer return
    the replaced record, and THE Passport_Page SHALL show the updated history on the next load.
18. WHEN a Correction saves, THE App SHALL announce "Record corrected." in an `aria-live="polite"`
    region.
19. WHILE the browser is offline, THE App SHALL disable "Correct this record" with the reason "You're
    offline."
20. IF the correction call fails, THEN THE App SHALL show a specific, friendly sentence and SHALL
    leave every record as it was.

### Requirement 14: Demo passport and landing button

**User Story:** As a judge or workshop owner on the landing page, I want "Scan a sample passport" to
open a real passport every time, so that I can see the feature without a camera.

#### Acceptance Criteria

1. THE Demo_Reset SHALL recreate one active Demo_Passport for a fixed Demo_Workshop vehicle with a
   fixed Demo_Token, so the token is the same after every reset.
2. THE Demo_Token SHALL be a fictional value that is public by design, and SHALL NOT be a real
   passport token of any other workshop.
3. WHEN a visitor opens "Scan a sample passport" on the landing page, THE App SHALL open the
   Passport_Page for the Demo_Token, replacing the "The vehicle passport page is coming soon."
   placeholder.
4. THE Demo_Reset SHALL keep removing every other passport of the Demo_Workshop and of any workshop
   the Demo_User owns, as it does today.
5. THE Demo_Passport vehicle SHALL have at least three Passport_Records with a mix of service types,
   at least one record with both a due date and a due mileage, and a due state that shows the
   Interval_Bar between 10% and 90% on the day of the reset.
6. THE Demo_Passport vehicle SHALL have a make, model and plate that use no real car brand, and a
   plate that begins with `DEM`.
7. WHILE a visitor views the sample passport from the landing button, THE App SHALL show the Demo
   banner "Demo: fictional data, resets every night." across the page.
8. WHERE a visitor opens any passport that is not the Demo_Passport, THE App SHALL NOT show the Demo
   banner.
9. THE Demo_Reset SHALL restore the Demo_Workshop's Locked_Records and any Corrections made during
   the day to the seeded set.
10. THE Demo_Reset SHALL NOT fail because of the lock in Requirement 12, so the reset SHALL run as
    before and delete and recreate the records it seeds.
11. THE Data_Foundation SHALL refuse, for every caller and in the database, any change to the
    Demo_Passport's token or `active` value, including a Re_Issue, with the staff message "The
    sample passport can't be changed."
12. THE Data_Foundation SHALL leave every other Demo_Workshop vehicle's passport open to Re_Issue by
    a Management_Role user.
13. IF a passport is inserted for the Demo_Passport's vehicle with any token other than the
    Demo_Token, THEN THE Data_Foundation SHALL refuse it.
14. THE Demo_Reset change SHALL be a migration that replaces the current reset function, shown in
    full to the user before it is applied.

### Requirement 15: Motion and look

**User Story:** As a buyer on a phone, I want a page that is quick to read and feels like a stamped
service book, so that I trust it at a glance.

#### Acceptance Criteria

1. WHEN the Passport_Page first renders, THE Passport_Page SHALL press each Verified_Stamp in once,
   scaling from 1.04 to 1.0 over 120 ms (`--motion-tap`) with `--ease-race`, with no delay chain
   longer than 300 ms in total across all stamps.
2. WHILE the user prefers reduced motion, THE Passport_Page SHALL show every Verified_Stamp at once
   in its final state, with no scale animation (design system §7).
3. THE Passport_Page SHALL run no other animation and SHALL loop nothing.
4. THE Passport_Page SHALL use only design-system tokens for colour, type, space, radius and motion,
   and no hard-coded hex colour.
5. THE Passport_Page SHALL use Barlow Condensed only at 16 px or larger, with the numbers (dates,
   mileage, record references) in JetBrains Mono.
6. THE Passport_Page SHALL work at a 360 CSS pixel width without sideways scrolling, and at 200% text
   zoom.
7. EVERY button and link of the Passport_Page and the Passport_Panel SHALL be at least 48 by 48 CSS
   pixels and show the design system's visible focus ring.
8. THE Passport_Page SHALL give text contrast of at least 4.5:1 in Daylight and in Night, including
   the Verified_Stamp text and the Interval_Bar label.
9. THE Passport_Page SHALL use semantic HTML (`main`, `header`, `h1`, `ul`, `a`, `button`, `footer`)
   and one `h1`.
10. THE Passport_Page SHALL offer the Daylight and Night toggle in its header.
11. THE Passport_Page SHALL use clear Nigerian English and SHALL NOT use any word on the design
    system's "Never use" list.
12. THE Passport_Page's critical assets (HTML, CSS, one Car_Drawing, fonts excluded) SHALL stay under
    100 KB.
13. THE UI SHALL show every error as a specific, friendly sentence naming the action, never a raw
    error or stack trace.

### Requirement 16: Tests, documentation and delivery

**User Story:** As the project owner, I want proof that the passport leaks nothing and that locking
and re-issue work, so that I can rely on it before the competition.

#### Acceptance Criteria

1. THE Delivery_Process SHALL include property tests, with at least 100 runs each, proving that the
   Passport_Function output never contains any Never_Public_Data value, for generated vehicles and
   customers containing names, phones, e-mails, addresses, notes, technician names, prices and VINs.
2. THE Delivery_Process SHALL include a test proving that the Passport_Function returns the same
   empty result for an unknown token, an inactive token and a revoked token.
3. THE Delivery_Process SHALL include a test proving that, after a Re_Issue, the old token returns no
   rows and the new token returns the vehicle's history.
4. THE Delivery_Process SHALL include a test proving that only an owner or manager can Re_Issue and
   Correct, and that a `service_adviser`, a `mechanic`, an Anonymous_Caller and a user of another
   Workshop are refused.
5. THE Delivery_Process SHALL include tests proving that a Signed_In_User cannot set `replaced_at`,
   `corrects_record_id` or `recorded_at` on insert or update, that a replaced record refuses every
   update from every caller, and that the Demo_Passport refuses a Re_Issue, an `active` change and a
   wrong-token insert while another demo vehicle's passport can still be re-issued.
6. THE Delivery_Process SHALL include tests proving that a Locked_Field cannot be changed in place by
   any role, that nothing is deleted by a Correction, that a Correction writes an audit row without
   the reason, and that a Correction does not mark reminders `returned`.
7. THE Delivery_Process SHALL include tests that call the Passport_Function as the Anonymous_Caller
   and check the exact set of returned columns.
8. THE Delivery_Process SHALL include unit tests for the Interval_Bar percentage and label, the Masked
   _Plate, the history ordering, the click-to-chat message builders and the Body_Type to drawing
   choice.
9. THE Delivery_Process SHALL include a rendering test that the Passport_Page shows the footer, the
   hero, the stamps, both buttons and no Never_Public_Data, and that it never contains a technician
   name, a price or a full plate.
10. THE Delivery_Process SHALL include a test that the reduced-motion style removes the Stamp_Press
   animation and that no other animation exists on the page.
11. THE Delivery_Process SHALL include a test that no car brand name appears in the Car_Drawing
    files, the demo data or the passport copy.
12. THE Delivery_Process SHALL include a test that the Demo_Reset leaves the Demo_Token unchanged and
    that the landing button opens a page that shows the Demo_Passport vehicle.
13. THE Delivery_Process SHALL include a test that the QR code drawn for a fixed address has the
    matrix the QR_Package returns for that address, that the drawn code contains only that address,
    and that the quiet zone is at least 4 modules.
14. THE Delivery_Process SHALL run tests with the `env -u` prefix and run the full suite in the
    background.
15. THE Delivery_Process SHALL show the SQL of every migration in full and wait for the user's go
    before applying it, and SHALL NOT deploy, commit or push without the user's go-ahead.
16. THE Delivery_Process SHALL use only fictional data, SHALL add no AWS service, and SHALL add no npm
    package other than the QR_Package, which it installs only after the user's approval and with
    `--ignore-scripts`.
17. WHEN the work is done, THE Delivery_Process SHALL update `docs/design-system.md` §6 for the
    Record_Reference, the Corrected label and the stamp motion, and `docs/product-spec.md` F5 and §5
    for the new columns, without any claim that has not been verified.
18. THE README SHALL keep its proof section matching the screenshots in `docs/build-evidence/`, and
    no spec or doc SHALL commit that folder.

## Open points for your review

These are the places where the brief left a choice. Each has a default in the requirements above.
Please confirm or change them before design starts.

1. **New column `vehicles.body_type`** (Req 9.6): needed because no body type exists today. The
   alternative is to guess from the model text, which fails for real data.
2. **Record_Reference on the public page** (Req 5.2): the first 8 characters of the record id. The
   design system §6 currently says "no internal codes", so this adds an exception.
3. **QR package** (Req 10.5): decided at review. No own encoder. The design proposes one package by
   name and version; nothing is installed until you approve it.
4. **Interval bar uses days only** (Req 3.5, 3.8): the page does not publish the car's current
   mileage, so a mileage-only record shows no bar.
5. **Correction is owner or manager only** (Req 12.4, 13.9).
6. **Only published fields are locked** (Req 12.6): technician, notes, parts, photos, warranty and
   costs stay editable.
7. **Corrected records on the public page** (Req 5.8, 5.9): the replacement shows "Corrected on
   [date]"; the replaced record is not listed; the reason is never public.
8. **Re-issue needs no reason**, only a second confirming tap (Req 11.3). The void pattern asks for a
   reason. Say if you want one here too.
9. **Locking starts when a passport is created** (Req 12.8), not before. Records of a vehicle with
   no passport stay editable.
10. **Demo "Bus" cars** have no matching drawing; they show the saloon (Req 4.5). The Demo_Passport
    vehicle is a saloon, SUV, pickup or hatchback.

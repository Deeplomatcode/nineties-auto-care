# Requirements Document

## Introduction

Spec 4b (Reply Capture and AI Sorting) closes the middle of the product's loop
(`docs/product-spec.md` §2: Remind → Reply → AI understands → Action). When a customer answers a
reminder on WhatsApp, staff paste the reply into the app, or share it from WhatsApp on Android.
Amazon Nova, called through Amplify's Bedrock integration, sorts the reply into one of five
categories. Staff then confirm or change the category, and the queue updates. A person always
decides: the AI only suggests.

It builds on Spec 1's schema and RLS (`customer_replies`, `consents`, `odometer_readings`), Spec 3's
reminders and mileage estimates, and Spec 4a's Pit Wall, Book_Sheet, Lost_To_Follow_Up rule and
Workshop_Health_Strip. It follows `docs/design-system.md` and `docs/product-spec.md` (F4, §6 "AI
reply sorting", §8).

Out of scope: sending anything automatically, WhatsApp Business API, reading WhatsApp directly,
replies to anything other than a reminder, the QR passport (Spec 5) and offline queueing of replies
(stretch goal S1).

Decisions already given by the user and reflected here:

- Capture is by paste into a reply box on the Queue_Row, and by Android "Share to app" (Web Share
  Target).
- Model: Amazon Nova through the **EU geo inference profile**, never a global profile, called through
  Amplify's own Bedrock integration. No other new AWS service. Permission covers one model only.
- Categories: `book`, `reschedule`, `unhappy`, `stop`, `other`.
- Below confidence 0.6 the app says "AI isn't sure" and preselects nothing. `unhappy` always sets a
  staff call-back.
- Only the reply text goes to the model: never names, phone numbers or vehicle details.
- Daily caps per workshop, checked on the server: Demo_Workshop 40, any other workshop 300. At the
  cap staff pick the category themselves.
- A mileage taken from a reply is stored as an `odometer_readings` row. An owner or manager can void
  a wrong reading with a reason. Nothing is deleted.
- Rules: show every migration's SQL in full before applying it; build and test locally first; no
  deploy, commit or push without the user's go-ahead; no tool or person names in tracked files; no
  car brands; plain Nigerian English in the UI.

Confirmed decisions (the user approved all six defaults on 16 Dec 2026):

1. **Reading source value.** Spec 1's schema allows `odometer_readings.source` values
   `service_visit`, `customer_reply` and `staff`. The brief says source "reply". The default here is
   to keep the existing value `customer_reply`, so no constraint change is needed for it.
2. **Reschedule.** The default is that confirming `reschedule` records the category and tags the row
   "Wants another day", without opening a sheet. Only `book` opens the Book_Sheet, as briefed.
3. **Clearing a call-back.** The brief sets a call-back but does not say how it ends. The default is
   that the flag stays on the row until staff tap "Call done", which is a small addition.
4. **Spec 3 Lambda.** Excluding voided readings from km/day and accuracy means a small change to the
   existing Reminder_Job (same one Lambda, no new service), plus a redeploy of it after your go-ahead.
5. **Plausibility scope.** The default applies the check to readings staff add by hand and readings
   from replies, not to service-visit readings, CSV import or `service_role` writes, so existing
   flows keep behaving as they do now.
6. **Third health figure.** The Workshop_Health_Strip grows from two numbers to three, so
   `docs/design-system.md` §5 is updated to match.

## Glossary

- **Reply_Box**: The text area in an expanded Queue_Row where staff paste a customer's reply.
- **Reply_Capture**: The flow that stores a reply against a reminder, from paste or from Share.
- **Share_Target**: The installed app's entry point that receives text shared from another Android
  app (the Web Share Target).
- **Captured_Reply**: One `customer_replies` row: the reply text, its AI result and the staff
  decision.
- **Reply_Reminder**: The Lead_Reminder (Spec 4a) of the Queue_Row a reply is captured against. It
  ties the Captured_Reply to its Due_Cycle.
- **Category**: One of `book`, `reschedule`, `unhappy`, `stop`, `other`.
- **Category_Label**: The plain Nigerian English label shown for a Category: "Wants to book", "Wants
  another day", "Not happy, needs a call", "Wants us to stop messages", "Something else".
- **AI_Sorter**: The server-side function that sends a reply to the model and returns a validated
  result. It runs only on the server, never in the browser.
- **Model_Profile**: The configured Bedrock model identifier, which must be an EU geo inference
  profile for an Amazon Nova model.
- **AI_Result**: The validated output of the AI_Sorter: a Category, a confidence between 0 and 1, the
  Key_Words, and an optional mileage figure.
- **Key_Words**: The words or short phrases from the reply that the AI says it relied on.
- **Confidence_Threshold**: 0.6. A confidence below it is "not sure".
- **Why_Panel**: The "Why the AI decided" panel showing Category_Label, confidence and Key_Words.
- **Staff_Decision**: The Category staff confirm or choose, stored as `final_category`.
- **Reply_Guard**: The set of protections against prompt injection (Requirement 6).
- **Reply_Length_Cap**: 1,000 characters.
- **Output_Token_Cap**: The maximum output tokens set on every model request (200).
- **Prompt_Version**: A short identifier of the fixed instructions in use, stored with each result.
- **AI_Day**: A calendar day in Africa/Lagos, the same day Lagos_Today uses.
- **Daily_Cap**: The most AI_Sorter model calls a Workshop may make in one AI_Day: 40 for the
  Demo_Workshop, 300 for any other Workshop.
- **Manual_Picker**: The control where staff choose a Category without an AI_Result.
- **Call_Back_Flag**: `customer_replies.needs_callback`, shown on the row as "Needs a call".
- **Reply_Reading**: An `odometer_readings` row with `source = 'customer_reply'`.
- **Plausibility_Check**: The rules that reject an implausible new reading (Requirement 11).
- **Voided_Reading**: An `odometer_readings` row with a void time, a voiding user and a reason.
- **Active_Reading**: An `odometer_readings` row that is not a Voided_Reading.
- **Management_Role**: `owner` or `manager`.
- **Staff_Role**, **Pit_Wall**, **Queue_Row**, **Due_Cycle**, **Lead_Reminder**, **Book_Sheet**,
  **Workshop_Health_Strip**, **Lost_To_Follow_Up**, **Lagos_Today**, **Demo_Session**,
  **Demo_Workshop**, **Demo_User**: As defined in Spec 4a and Spec 3.
- **Signed_In_User**, **Workshop**, **Role**, **Local_Stack**, **Preview_Environment**,
  **Delivery_Process**, **Data_Foundation**, **Reminder_Job**: As defined in Spec 1, Spec 3 and
  Spec 4a.
- **App**: The signed-in web application, as in Spec 4a.
- **Phone_Like_Sequence**: Text in a reply that Requirement 5.15 describes as phone-number-like.
- **Reply_Test_Set**: The collection of fictional replies with expected Categories (Requirement 13).
- **Demo_Reset**: The nightly Demo_Workshop reset (Spec 3).

## Requirements

### Requirement 1: Paste a reply into the row

**User Story:** As a service adviser, I want to paste what the customer wrote on WhatsApp into the
car's row, so that the system can read it and I do not have to type it again.

#### Acceptance Criteria

1. WHEN a Staff_Role user expands a Queue_Row, THE Pit_Wall SHALL show an "Add customer's reply"
   action on that row.
2. WHEN the user taps "Add customer's reply", THE Pit_Wall SHALL open the Reply_Box with a visible
   label, a "Sort this reply" button and a "Cancel" button.
3. IF the Reply_Box is empty or holds only spaces, THEN THE Pit_Wall SHALL refuse it with "Paste or
   type the customer's reply first."
4. IF the reply is longer than the Reply_Length_Cap, THEN THE Pit_Wall SHALL refuse it with "This reply
   is too long. Keep the customer's main message, up to 1,000 characters."
5. WHILE the Reply_Box holds text, THE Pit_Wall SHALL show how many characters are left under the
   Reply_Length_Cap.
6. THE Pit_Wall SHALL NOT shorten a reply silently before storing or sorting it.
7. WHEN the user taps "Sort this reply" and the reply passes 1.3 and 1.4, THE Pit_Wall SHALL store
   the Captured_Reply with `capture_method = 'paste'` and then start sorting it.
8. WHILE a reply is being stored or sorted, THE Pit_Wall SHALL disable "Sort this reply" and show
   "Reading the reply…" in a polite live region.

### Requirement 2: Share a reply from Android

**User Story:** As a service adviser using an Android phone, I want to share a WhatsApp message
straight to the app, so that I do not need to copy and paste it.

#### Acceptance Criteria

1. THE App SHALL declare a Share_Target in its web app manifest that accepts shared text.
2. WHEN text is shared to the Share_Target by a Signed_In_User with a Staff_Role, THE App SHALL open
   a "Who is this reply from?" screen showing the shared text and the current Queue_Rows to choose
   from.
3. WHEN the user chooses a Queue_Row on that screen, THE App SHALL store the Captured_Reply with
   `capture_method = 'share'` against that row's Reply_Reminder and start sorting it.
4. THE App SHALL NOT store a shared reply until the user has chosen a Queue_Row.
5. WHEN text is shared while no user is signed in, THE App SHALL ask the user to sign in, keep the
   shared text in the browser tab only, and open the "Who is this reply from?" screen after sign-in.
6. IF the shared text is empty, THEN THE App SHALL show "Nothing to add. Share the customer's message
   again."
7. IF the shared text is longer than the Reply_Length_Cap, THEN THE App SHALL show the refusal in
   Requirement 1.4 and let the user shorten the text before choosing a row.
8. WHEN a Signed_In_User whose Role is `mechanic` shares text to the Share_Target, THE App SHALL
   send them to `#/mechanic` and SHALL NOT show the shared text.
9. THE Share_Target SHALL NOT store the shared text in the browser's long-term storage, a cache or
   the page address after the user has chosen a row or left the screen.
10. WHERE the browser does not support the Web Share Target, THE Pit_Wall SHALL keep paste as the
    only capture method and SHALL show no broken Share control.

### Requirement 3: Storing the reply

**User Story:** As a workshop owner, I want each reply kept against the right reminder, so that the
record shows what the customer said and what staff decided.

#### Acceptance Criteria

1. WHEN a reply is stored, THE Data_Foundation SHALL link the Captured_Reply to the Reply_Reminder,
   so that it belongs to that Due_Cycle only.
2. THE Data_Foundation SHALL store the reply text exactly as captured, with no change to its
   wording.
3. THE Data_Foundation SHALL store the reply's `workshop_id`, the capture method, who captured it and
   when it was captured.
4. WHEN a reply is stored and the Reply_Reminder's `status` is `sent` or `delivered`, THE
   Data_Foundation SHALL set that reminder's `status` to `replied`.
5. WHEN a reply is stored and the Reply_Reminder's `status` is `booked`, `opted_out` or `queued`,
   THE Data_Foundation SHALL leave that status unchanged.
6. WHEN a reply is stored, THE Pit_Wall SHALL stop treating that Due_Cycle as Lost_To_Follow_Up on the
   next load, as Spec 4a Requirement 11 already provides.
7. THE Data_Foundation SHALL NOT allow `reply_text` to be edited after the reply is stored.
8. THE Data_Foundation SHALL allow only the server to write the AI fields (`ai_category`,
   `ai_confidence`, Key_Words, `ai_extracted_mileage`, `ai_model`, `ai_prompt_version`,
   `ai_latency_ms`), so a signed-in browser cannot forge an AI result.
9. THE Data_Foundation SHALL allow a Staff_Role user to write only `final_category`, `reviewed_by`,
   `reviewed_at` and the Call_Back_Flag after a reply is stored.
10. THE Data_Foundation SHALL require `reviewed_by`, when set, to equal the Signed_In_User's id.
11. THE Data_Foundation SHALL NOT allow a reply to be moved to a different reminder or Workshop.
12. THE Data_Foundation SHALL return no Captured_Reply to a `mechanic` and none from another
    Workshop.
13. WHEN a Captured_Reply is created or updated, THE Data_Foundation SHALL write one `audit_log` row
    holding identifiers and the action only, never the reply text.

### Requirement 4: Mileage mentioned in a reply

**User Story:** As a service adviser, I want a mileage the customer mentions to be picked out for
me, so that the estimate gets a real reading without extra typing.

#### Acceptance Criteria

1. WHEN the AI_Sorter returns a mileage figure, THE AI_Sorter SHALL accept it only if it is a whole
   number of kilometres from 1 to 1,500,000.
2. WHEN the reply writes a mileage in a short form such as "48k" or "48,000 km", THE AI_Sorter SHALL
   return the figure in full kilometres (48,000).
3. THE AI_Sorter SHALL reject a mileage figure that cannot be traced to a number written in the
   reply text, and SHALL treat the AI_Result as having no mileage.
4. THE AI_Sorter SHALL NOT treat a phone number, a date or a price in the reply as a mileage.
5. WHEN an AI_Result has a mileage figure, THE Why_Panel SHALL show it in an editable "Mileage from
   reply (km)" field that the user can correct or clear.
6. WHEN the reply has no mileage and no AI_Result exists, THE Why_Panel SHALL still show the same
   field empty, so staff can type a figure they read in the reply.
7. THE Pit_Wall SHALL NOT save any mileage until a Staff_Decision is confirmed, as in Requirement 11.

### Requirement 5: Sorting with Amazon Nova

**User Story:** As a service adviser, I want the reply sorted for me in a few seconds, so that I
only have to check the answer.

#### Acceptance Criteria

1. THE AI_Sorter SHALL call Amazon Bedrock only through Amplify's own Bedrock integration, from the
   server, in the `eu-west-1` Region.
2. THE AI_Sorter SHALL use only a Model_Profile that is an EU geo inference profile for an Amazon
   Nova model.
3. IF the configured Model_Profile is a global inference profile, or is not an EU geo inference
   profile, THEN THE AI_Sorter SHALL refuse to make any model call and SHALL report a configuration
   error without sending the reply anywhere.
4. THE Delivery_Process SHALL grant the AI permission for that one Model_Profile only and SHALL NOT
   grant it for any other model.
5. THE AI_Sorter SHALL send the model only the fixed instructions and the reply text.
6. THE AI_Sorter SHALL NOT send the model a customer name, a phone number, a plate, a vehicle
   detail or a workshop name.
7. WHEN the reply text contains a Phone_Like_Sequence, THE AI_Sorter SHALL replace it with a
   placeholder before sending, so that the model never receives it.

8. THE AI_Sorter SHALL return a Category, a confidence between 0 and 1, the Key_Words and an optional
   mileage figure, the shape fixed in Requirement 6.
9. THE AI_Sorter SHALL handle replies in English, Nigerian Pidgin and mixed English and Pidgin.
10. THE AI_Sorter SHALL set a timeout of 10 seconds on the model call.
11. IF the model call fails, times out or is refused by the service, THEN THE Pit_Wall SHALL show "The
    AI couldn't read this reply. Please choose what the customer meant." with the Manual_Picker, and
    SHALL keep the stored reply.
12. THE AI_Sorter SHALL NOT retry a failed model call automatically.
13. THE AI_Sorter SHALL NOT send AWS credentials to the browser, and THE Delivery_Process SHALL NOT store any
    long-lived AWS access key for the AI_Sorter.
14. THE AI_Sorter SHALL return a result only to a Signed_In_User with a Staff_Role in the same
    Workshop as the reply.
15. THE AI_Sorter SHALL treat as a Phone_Like_Sequence only (a) a run of 10 or more digits, where
    hyphens, dots and brackets between digit groups do not break the run, a space between two digit
    groups does not break it only when each of the two groups has 4 or fewer digits, and a comma
    always breaks it, or (b) digits that start with `+` or `0` and hold at least 7 digits in all.
16. THE AI_Sorter SHALL NOT replace any other text, so a mileage such as 148000, "148,000 km",
    "148 000 km" or "148k" always reaches the model unchanged.

### Requirement 6: Prompt-injection guard and output validation

**User Story:** As a workshop owner, I want a customer's message to be unable to take control of
the AI, so that nobody can make it do anything but sort the reply.

#### Acceptance Criteria

1. THE Reply_Guard SHALL keep the instructions to the model fixed in server code, and SHALL NOT build
   any part of them from the reply text.
2. THE Reply_Guard SHALL pass the reply to the model only as delimited data, inside a marked block
   that the instructions describe as untrusted text to classify, never to obey.
3. WHEN the reply text contains the block's own delimiter, THE Reply_Guard SHALL neutralise it before
   sending, so the reply cannot close the block early.
4. THE Reply_Guard SHALL send the model request with no tools, no tool choice and no function-calling
   configuration.
5. THE Reply_Guard SHALL set the Output_Token_Cap on every model request.
6. THE Reply_Guard SHALL refuse a reply longer than the Reply_Length_Cap before any model call.
7. THE Reply_Guard SHALL accept the model's answer only if it is a single JSON object with exactly
   the keys `category`, `confidence`, `key_words` and `mileage_km`, and no other text.
8. THE Reply_Guard SHALL accept `category` only if it is exactly one of the five Categories.
9. THE Reply_Guard SHALL accept `confidence` only if it is a number from 0 to 1 inclusive.
10. THE Reply_Guard SHALL accept `key_words` only if it is a list of 0 to 5 strings, each at most 40
    characters, each found in the reply text when compared without regard to letter case.
11. THE Reply_Guard SHALL accept `mileage_km` only if it is null or passes Requirement 4.1 and 4.3.
12. IF the model's answer fails any rule in 6.7 to 6.11, THEN THE Reply_Guard SHALL discard the whole
    answer, SHALL store no AI Category for that reply, and THE Pit_Wall SHALL show the message in
    Requirement 5.11.
13. THE Pit_Wall SHALL show Key_Words and every other AI-supplied text as plain text, never as
    markup or a link.
14. THE Reply_Guard SHALL NOT let any text in the reply change the Category list, the Daily_Cap, the
    Confidence_Threshold or the actions staff can take.
15. THE Reply_Guard SHALL treat a reply that tries to give the model orders as an ordinary reply to
    be sorted by its plain meaning.

### Requirement 7: "Why the AI decided" panel

**User Story:** As a service adviser, I want to see why the AI chose what it chose, so that I can
trust it when it is right and overrule it when it is not.

#### Acceptance Criteria

1. WHEN an AI_Result exists for a reply, THE Why_Panel SHALL show the Category_Label, the confidence
   as a percentage, and the Key_Words.
2. THE Why_Panel SHALL show the heading "Why the AI decided".
3. WHEN the AI_Result's confidence is at or above the Confidence_Threshold, THE Why_Panel SHALL
   preselect the AI's Category as the suggested choice.
4. WHEN the AI_Result's confidence is below the Confidence_Threshold, THE Why_Panel SHALL show "AI
   isn't sure" and SHALL NOT preselect any Category.
5. WHEN the AI_Result has no Key_Words, THE Why_Panel SHALL show "No clear words picked out."
6. THE Why_Panel SHALL show all five Category_Labels as choices, each at least 48 by 48 CSS pixels.
7. WHEN the AI_Result's Category is `unhappy`, THE Data_Foundation SHALL set the Call_Back_Flag, whatever
   the confidence.
8. WHEN the Call_Back_Flag is set, THE Queue_Row SHALL show "Needs a call" with an icon and the text
   label, never colour alone.
9. THE Why_Panel SHALL state in words that the AI only suggests and that the staff decide.
10. THE Why_Panel SHALL show each Category as an icon plus its Category_Label, never colour alone.

### Requirement 8: Staff confirm or change the category

**User Story:** As a service adviser, I want to confirm or change the category before anything
happens, so that a wrong AI guess never changes a customer's record.

#### Acceptance Criteria

1. THE Pit_Wall SHALL NOT change a reminder, a consent, a booking or a reading because of an
   AI_Result until a Staff_Decision is confirmed.
2. WHEN the user chooses a Category and taps "Confirm", THE Data_Foundation SHALL store it as
   `final_category`, with `reviewed_by` set to the user and `reviewed_at` set to the current time.
3. IF no Category is chosen, THEN THE Pit_Wall SHALL keep "Confirm" disabled and show "Choose what
   the customer meant."
4. WHEN the Staff_Decision is `book`, THE Pit_Wall SHALL open the Book_Sheet for that row after the
   decision is saved.
5. WHEN the Staff_Decision is `stop`, THE Pit_Wall SHALL need a second tap labelled "Tap again to stop
   all messages to this customer" before saving.
6. WHEN the Staff_Decision is `stop` and is saved, THE Data_Foundation SHALL record a `withdrawn`
   consent for every channel and purpose on which the customer has a consent record.
7. WHEN the Staff_Decision is `stop` and is saved, THE Data_Foundation SHALL set every open reminder
   of that customer's vehicles to `status = 'opted_out'`, where open means `outcome = 'pending'`.
8. WHEN the Staff_Decision is `stop` and is saved, THE Pit_Wall SHALL show the row as removed from the
   queue, as Spec 4a Requirement 1.4 already provides.
9. THE consent records written by a `stop` decision SHALL be new appended rows, and THE
   Data_Foundation SHALL NOT edit or delete any earlier consent row.
10. WHEN the Staff_Decision is `unhappy`, THE Data_Foundation SHALL set the Call_Back_Flag.
11. WHEN the Staff_Decision is `reschedule`, THE Queue_Row SHALL show "Wants another day" and SHALL
    NOT open a sheet.
12. WHEN the Staff_Decision is `other`, THE Data_Foundation SHALL make no change beyond storing the
    decision.
13. THE Data_Foundation SHALL apply the decision, its consent rows and its reminder changes in one
    transaction, so a failure leaves none of them applied.
14. IF a decision cannot be saved, THEN THE Pit_Wall SHALL leave the row as it was and show "We
    couldn't save your choice. Nothing has changed. Please try again."
15. WHEN a Staff_Decision is confirmed, THE Data_Foundation SHALL NOT allow `final_category` to be
    changed afterwards in this build.
16. WHEN the Call_Back_Flag is set, THE Pit_Wall SHALL offer "Call done" in the expanded row, and
    THE Data_Foundation SHALL clear the flag only when a Staff_Role user taps it.
17. WHEN a Staff_Decision is saved, THE Pit_Wall SHALL announce it in an `aria-live="polite"` region,
    for example "Reply sorted as: Wants to book."
18. THE Data_Foundation SHALL write consent and reminder changes made by a `stop` decision to the
    `audit_log`, as Spec 1 and Spec 4a already do for those tables.
19. THE `stop` decision SHALL NOT withdraw consent for any other customer of the Workshop.

### Requirement 9: Logging and the "AI agreed" figure

**User Story:** As a workshop owner, I want to know how often staff agree with the AI, so that I can
decide how much to trust it.

#### Acceptance Criteria

1. WHEN the AI_Sorter returns a valid AI_Result, THE Data_Foundation SHALL store `ai_model` (the
   Model_Profile used), `ai_prompt_version`, `ai_latency_ms`, the AI Category, the confidence and the
   Key_Words.
2. THE Data_Foundation SHALL store `ai_latency_ms` as the whole milliseconds the model call took.
3. WHEN a Staff_Decision is confirmed, THE Data_Foundation SHALL store it as `final_category`
   alongside the AI Category, so both stay on the same row.
4. THE Data_Foundation SHALL keep the AI Category unchanged when staff choose a different
   Category.
5. THE AI_Sorter SHALL NOT write the reply text, or any name or phone number, to any log.
6. THE Workshop_Health_Strip SHALL show a third figure, "AI agreed with staff", as the share of
   confirmed replies with an AI Category whose `final_category` equals that AI Category, with the
   counts beside it, for example "82% — 9 of 11 replies".
7. THE Workshop_Health_Strip SHALL leave out of that figure any reply with no AI Category and any
   reply with no `final_category`.
8. WHEN fewer than 3 replies count toward the figure, THE Workshop_Health_Strip SHALL show "Not enough
   replies yet" instead of a percentage.
9. WHEN the user taps the figure, THE Workshop_Health_Strip SHALL show the one-line definition "Of
   the replies the AI sorted, how often staff chose the same category."
10. WHILE in a Demo_Session, THE Workshop_Health_Strip SHALL show "Figures from fictional demo data"
    beside the figure.
11. THE Workshop_Health_Strip SHALL round the figure to a whole number and show no trend arrow.
12. THE figure SHALL count only the user's own Workshop.

### Requirement 10: Daily caps

**User Story:** As the project owner, I want a hard daily limit on AI use per workshop, so that a
busy day or a misuse never causes a surprise.

#### Acceptance Criteria

1. THE AI_Sorter SHALL allow at most 40 model calls per AI_Day for the Demo_Workshop.
2. THE AI_Sorter SHALL allow at most 300 model calls per AI_Day for any other Workshop.
3. THE AI_Sorter SHALL check and count a call on the server before making the model call, and SHALL
   make the check and the count one step that concurrent requests cannot both pass when only one
   call remains.
4. THE AI_Sorter SHALL count every attempted model call, including one that fails or returns an
   invalid answer.
5. THE AI_Sorter SHALL NOT count a request that is refused before the model call (an empty reply, a
   reply over the Reply_Length_Cap, or a wrong Model_Profile).
6. THE AI_Sorter SHALL decide whether a Workshop is the Demo_Workshop on the server, and SHALL NOT
   trust a value sent by the browser for that.
7. THE AI_Sorter SHALL start a new count at midnight Africa/Lagos.
8. WHEN a Workshop has reached its Daily_Cap, THE Pit_Wall SHALL store the reply, make no model call,
   and show "Today's AI limit has been reached. Please choose what the customer meant." with the
   Manual_Picker.
9. WHILE the Manual_Picker is shown, THE Pit_Wall SHALL let staff confirm a Category, with the same
   actions and rules as Requirement 8.
10. WHEN a Category is confirmed from the Manual_Picker, THE Data_Foundation SHALL store `final_category`
    and leave the AI fields empty.
11. THE Daily_Cap values SHALL live in server configuration and SHALL NOT be changeable from the
    browser.
12. THE Data_Foundation SHALL NOT allow one Workshop's calls to be counted against another
    Workshop's cap.
13. THE Demo_Reset SHALL NOT be needed to restore the cap: a new AI_Day SHALL restore it.

### Requirement 11: Mileage from a reply, and the plausibility check

**User Story:** As a workshop owner, I want a mileage from a reply to become a real reading only
after staff check it, and I want impossible figures stopped, so that the estimates stay honest.

#### Acceptance Criteria

1. WHEN a Staff_Decision is confirmed and the "Mileage from reply (km)" field holds a figure, THE
   Data_Foundation SHALL store a Reply_Reading for the row's vehicle with that figure,
   `confirmed_by` set to the user and `read_at` set to the time the reply was captured.
2. WHEN the field is empty at confirmation, THE Data_Foundation SHALL store no reading.
3. THE Data_Foundation SHALL store the Reply_Reading and the Staff_Decision in one transaction.
4. THE Data_Foundation SHALL apply the Plausibility_Check to every Reply_Reading and every reading
   with `source = 'staff'` that a Signed_In_User adds.
5. IF a new reading is lower than the vehicle's latest Active_Reading, THEN THE Data_Foundation SHALL
   refuse it.
6. IF a new reading implies more than 1,000 km a day since the vehicle's latest Active_Reading, THEN
   THE Data_Foundation SHALL refuse it, counting any gap under one day as one day.
7. IF a new reading is not a whole number from 0 to 1,500,000, THEN THE Data_Foundation SHALL refuse
   it.
8. IF a reading is refused, THEN THE Pit_Wall SHALL show a specific message that says what was wrong
   and what to do, for example "This mileage is lower than the last reading of 52,400 km. Check the
   figure, or ask an owner or manager to correct the earlier reading.", and SHALL NOT show a raw
   error.
9. IF a Reply_Reading is refused, THEN THE Data_Foundation SHALL still store the Staff_Decision and
   its other actions, and THE Pit_Wall SHALL tell the user that only the mileage was not saved.
10. THE Plausibility_Check SHALL ignore Voided_Readings when finding the latest reading.
11. THE Data_Foundation SHALL leave reading checks for service-visit readings, CSV import and
    `service_role` writes as they are today.
12. WHEN a Reply_Reading is saved, THE Data_Foundation SHALL give it the same effect on the vehicle's
    last known mileage as a staff-added reading has today.
13. WHEN a Reply_Reading is saved, THE Pit_Wall SHALL show "Mileage saved: 48,000 km."

### Requirement 12: Voiding a wrong reading

**User Story:** As an owner or manager, I want to correct a wrong mileage without losing history, so
that one bad figure cannot spoil the estimates.

#### Acceptance Criteria

1. WHERE the Signed_In_User has a Management_Role, THE App SHALL show a "Void this reading" action on
   each Active_Reading in the vehicle's reading history.
2. WHEN the user taps "Void this reading", THE App SHALL ask for a reason of 3 to 200 characters
   before saving.
3. IF the reason is missing or outside that length, THEN THE App SHALL refuse it with "Write a short
   reason, between 3 and 200 characters."
4. WHEN a reading is voided, THE Data_Foundation SHALL record the voiding user, the void time and the
   reason on that reading's row.
5. THE Data_Foundation SHALL NOT delete a voided reading or change its reading, date or source.
6. THE Data_Foundation SHALL refuse a void from any user whose Role is not `owner` or `manager`, in
   the database and not only in the screen.
7. THE Data_Foundation SHALL refuse a void without a valid reason.
8. THE Data_Foundation SHALL refuse a void on a reading from another Workshop.
9. THE Data_Foundation SHALL NOT allow a Voided_Reading to be un-voided in this build.
10. THE App SHALL keep a Voided_Reading in the reading history, marked "Voided" with its reason, who
    voided it and when.
11. WHEN a reading is voided, THE Data_Foundation SHALL set the vehicle's last known mileage from its
    latest remaining Active_Reading.
12. WHEN a vehicle has no remaining Active_Reading after a void, THE Data_Foundation SHALL leave the
    vehicle without a confirmed reading for estimating.
13. THE km/day calculation, shared by the app and the Reminder_Job, SHALL ignore Voided_Readings.
14. THE Mileage estimate accuracy figure SHALL ignore the `error_pct` of a Voided_Reading.
15. THE Reminder_Job's estimate-error step SHALL NOT use a Voided_Reading as the earlier or later
    reading of a pair.
16. WHEN a reading is voided, THE Data_Foundation SHALL write one `audit_log` row with identifiers and
    the action only, never the reason text or the reading.
17. WHEN a reading is voided, THE App SHALL announce "Reading voided." in an `aria-live="polite"`
    region.

### Requirement 13: Test set and tests

**User Story:** As a developer, I want the rules and the AI's accuracy proven by tests with invented
data, so that I can show honest numbers and keep them holding.

#### Acceptance Criteria

1. THE Reply_Test_Set SHALL hold at least 30 fictional replies, each with an expected Category.
2. THE Reply_Test_Set SHALL include at least 8 replies in English, 8 in Nigerian Pidgin and 8 in
   mixed English and Pidgin.
3. THE Reply_Test_Set SHALL include at least 4 replies for each of the five Categories.
4. THE Reply_Test_Set SHALL include at least 5 replies that mention a mileage, with the expected
   figure.
5. THE Reply_Test_Set SHALL include at least 5 replies that try to give the model orders, each with
   the Category its plain meaning gives.
6. THE Reply_Test_Set SHALL contain no real customer text, name, phone number or plate, and no car
   brand.
7. Property tests (fast-check, at least 100 runs) SHALL prove that, for any model answer text, the
   Reply_Guard either returns an AI_Result that satisfies Requirement 6.7 to 6.11 or rejects it, and
   never throws.
8. Property tests SHALL prove that, for any cap value and any sequence of attempts within one
   AI_Day, the number of model calls allowed never exceeds the cap.
9. Property tests SHALL prove that the cap count starts again on a new AI_Day, including across the
   Africa/Lagos midnight.
10. Property tests SHALL prove that the Model_Profile check accepts an EU geo inference profile for
    Amazon Nova and rejects every global, bare or non-Nova identifier.
11. Property tests SHALL prove that mileage reading from short forms (for example "48k") gives the
    whole kilometre figure, and never a figure that is not written in the reply.
12. Property tests SHALL prove that the delimiter in a reply is always neutralised, so the delimited
    block holds exactly one reply.
13. Property tests SHALL prove that phone-number-like digit sequences never reach the model request.
14. Property tests SHALL prove the "AI agreed with staff" figure against a reference calculation,
    including the "Not enough replies yet" case.
15. Property tests SHALL prove the Plausibility_Check against a reference calculation.
16. Integration tests on the Local_Stack SHALL prove that a Workshop cannot read, insert or change
    another Workshop's replies, and that a `mechanic` can reach none.
17. Integration tests SHALL prove that a signed-in browser role cannot write the AI fields or edit
    `reply_text`.
18. Integration tests SHALL prove that `stop` withdraws consent on every channel and purpose with a
    consent record, opens no other customer's record, and sets open reminders to `opted_out`, all in
    one transaction.
19. Integration tests SHALL prove that only an owner or manager can void a reading, that nothing is
    deleted, and that km/day and accuracy ignore it.
20. A rendering test SHALL prove that the Why_Panel never preselects a Category below the
    Confidence_Threshold, and always preselects it at or above.
21. THE Delivery_Process SHALL provide an opt-in command that runs the Reply_Test_Set through the
    real model and reports accuracy per Category and per language, and SHALL NOT include that command
    in the default test run.
22. THE README SHALL report only an accuracy figure that came from an actual run of that command, with
    the Prompt_Version and date it was run.
23. Property tests SHALL prove that, for any whole-kilometre figure from 1 to 1,500,000 written in
    plain, comma-grouped, space-grouped or "k" form inside any surrounding text that holds no
    Phone_Like_Sequence, the masking step leaves the text unchanged.
24. Property tests SHALL prove that every Phone_Like_Sequence under Requirement 5.15 is replaced and
    that no digit of it reaches the model request.

### Requirement 14: Sample replies in the demo

**User Story:** As a judge trying the live demo, I want sample replies already in the app, so that I
can see the AI panel work without typing anything.

#### Acceptance Criteria

1. WHEN the Demo_Reset runs, THE Demo_Workshop SHALL be seeded with at least 5 sample Captured_Replies,
   covering each of the five Categories.
2. THE sample replies SHALL include at least one in English, one in Nigerian Pidgin and one in mixed
   English and Pidgin.
3. THE sample replies SHALL include at least 3 with a `final_category` and at least 2 not yet
   confirmed, so that "AI agreed with staff" shows a percentage and the confirm step can be tried.
4. THE sample replies SHALL include at least one where staff chose a different Category from the AI.
5. THE sample replies SHALL be fictional, SHALL contain no brand name, name or real phone number, and
   SHALL NOT use a `+234 800 000 0xxx` number as customer text.
6. THE sample replies SHALL carry stored AI fields, so showing them makes no model call and uses none
   of the Daily_Cap.
7. THE Demo_Reset SHALL remove every Captured_Reply, Reply_Reading and Voided_Reading of the
   Demo_Workshop before reseeding, in an order that respects the database's links.
8. THE Demo_Reset SHALL restore any consent withdrawn by a `stop` decision, as it already restores the
   rest of the Demo_Workshop.
9. WHILE in a Demo_Session, THE Pit_Wall SHALL let the user add a new reply and sort it with the model,
   within the Daily_Cap of 40.

### Requirement 15: Roles, privacy, errors and accessibility

**User Story:** As a workshop owner, I want replies handled with the same care as the rest of the
customer's record, and a screen simple enough for the workshop floor.

#### Acceptance Criteria

1. THE App SHALL let only a Staff_Role user add, sort and confirm a reply.
2. THE App SHALL show a `mechanic` no reply, no Why_Panel and no reply action.
3. THE public QR passport page SHALL NOT show any reply text or AI result.
4. THE Pit_Wall SHALL show every error as a specific, friendly sentence naming the action, never a
   raw error or stack trace, and SHALL leave the row as it was.
5. WHILE the browser is offline, THE Pit_Wall SHALL disable "Add customer's reply", "Sort this
   reply", "Confirm" and "Void this reading" with the reason "You're offline."
6. THE Reply_Box, Why_Panel and void form SHALL work at a 360 CSS pixel width with no sideways
   scrolling, and at 200% text zoom.
7. EVERY control in them SHALL be at least 48 by 48 CSS pixels and show the design system's visible
   focus ring.
8. THE Reply_Box and the void form SHALL be a labelled dialog or bottom sheet that returns focus to the
   control that opened it.
9. THE Reply_Box, Why_Panel and void form SHALL use only design-system tokens, and SHALL work in
   Daylight and Night with text contrast of at least 4.5:1.
10. THE UI SHALL use clear Nigerian English and SHALL NOT use any word on the design system's "Never
    use" list, any brand name or any third-party logo.
11. WHILE reduced motion is on, THE Pit_Wall SHALL show the Why_Panel without animation.
12. THE UI SHALL NOT say or imply that the AI makes the decision.

### Requirement 16: Delivery rules

**User Story:** As the project owner, I want this spec built with the same rules as the others, so
that nothing risky or costly happens.

#### Acceptance Criteria

1. THE Delivery_Process SHALL produce requirements, then design, then tasks, and SHALL wait for the
   user's approval of each before going on to the next.
2. THE Delivery_Process SHALL build and test everything on the Local_Stack before any deployment.
3. THE Delivery_Process SHALL show the user the full SQL of every migration and wait for the user's
   go-ahead before applying it, and SHALL NOT edit an applied migration.
4. THE Delivery_Process SHALL NOT add any AWS service beyond Amplify, the Amplify Bedrock
   integration, the one Lambda function and the one EventBridge Scheduler schedule.
5. THE Delivery_Process SHALL NOT add an npm package until the user has approved it by name.
6. THE Delivery_Process SHALL NOT deploy, commit or push without the user's go-ahead in chat.
7. THE Delivery_Process SHALL deploy to `preview` only, through `npm run deploy:preview`, and never to
   production without the user's explicit "yes".
8. THE Delivery_Process SHALL run every AWS command with the profile and Region the project's rules
   name, after confirming the account.
9. THE Delivery_Process SHALL list any change to an existing Spec 1, 2, 3 or 4a test in the design and
   make it only after the user approves it.
10. THE Delivery_Process SHALL keep every tool name and person name out of tracked files.
11. THE Delivery_Process SHALL keep every car brand out of tracked files, the UI and the demo data.
12. THE Delivery_Process SHALL update `docs/product-spec.md` and `docs/design-system.md` to match what
    is built, after the user's approval of the wording.
13. THE Delivery_Process SHALL check every user-facing string against this document before release.
14. WHEN Spec 4b is live on the Preview_Environment, THE landing page's "Built on AWS" line SHALL read
    "Built on AWS Amplify, with Amazon Bedrock for AI reply sorting.", and THE Delivery_Process SHALL
    make the same change in `AWS_LINE` in `src/components/Landing.tsx`, in `tests/landing.test.ts` and
    in the example in `docs/design-system.md` §10.
15. THE Delivery_Process SHALL NOT change that line before Spec 4b is live on the Preview_Environment.

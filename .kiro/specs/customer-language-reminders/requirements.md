# Requirements Document

## Introduction

Customer-language reminders lets staff write a reminder to a customer in English or Nigerian
Pidgin. Staff set each customer's language. Amazon Nova (EU geo inference profile, through the
existing Bedrock integration and the existing daily cap) drafts the reminder in that language.
Staff always read and edit the draft before sending. Nothing is ever sent automatically.

It builds on the Pit Wall send flow (Spec 4a: `buildReminderMessage`, the Send sheet, click-to-chat
`wa.me`), the AI server and daily cap (Spec 4b: `claim_ai_call`, `isEuNovaProfile`, the local fake
model) and Spec 1's `customers` table and row-level security.

Status: this spec is written and its database-free parts are built (`src/lib/reminderDraft.ts`,
`tests/reminder-draft.test.ts`). One migration file exists and is **not applied**. The server
route, the customer-page control and the Send-sheet wiring wait for the user's go-ahead.

Out of scope: sending anything automatically, detecting a customer's language, translating
customer replies, languages other than English and Pidgin, WhatsApp Business API or message
templates, and any change to the Reminder_Job Lambda.

Decisions already given by the user and reflected here:

- Two languages only: English (`en`) and Nigerian Pidgin (`pcm`).
- Staff set the language on each customer. Nothing guesses it.
- Model: Amazon Nova Lite through the **EU geo inference profile only**, the existing Bedrock
  integration, the existing daily cap (Demo Workshop 40, any other workshop 300). No new AWS
  service.
- Staff **always** read and edit before sending. Never auto-send.
- The model never sees names, phone numbers or plates. It writes with placeholders (`{first_name}`,
  `{vehicle}`, `{due_date}`, `{workshop}` and two more), and the app fills them in on the device.
- If the model fails, the cap is reached or the output is invalid, a fixed template in the chosen
  language is used.
- Every Pidgin text is marked "draft — native-speaker check needed" until a native speaker has
  checked it.
- WhatsApp stays click-to-chat (`wa.me`). Consent and opt-out are checked exactly as today.

## Glossary

- **Language**: `en` (English) or `pcm` (Nigerian Pidgin), stored on the customer.
- **Draft**: the reminder text written for staff to edit. It is a suggestion, never a message that
  has been sent.
- **Placeholder**: a name in curly braces that the model writes and the app replaces locally:
  `{first_name}`, `{vehicle}`, `{service}`, `{due_date}`, `{due_mileage}`, `{workshop}`.
- **Fixed_Template**: the built-in message for a language, used when the model cannot be used.
- **Draft_Request**: the only facts the model receives: the language, whether the reminder is due
  by date, by mileage or neither, and whether it is overdue.
- **Daily_Cap**: the existing per-workshop daily limit on model calls.

## Requirements

### Requirement 1: Staff set the customer's language

**User Story:** As a service adviser, I want to choose English or Pidgin for each customer, so
that reminders sound natural to them.

#### Acceptance Criteria

1. THE customer page SHALL show a "Reminder language" choice with "English" and "Pidgin".
2. A new customer and every existing customer SHALL default to English.
3. THE choice SHALL be saved on the customer and SHALL be editable by owner, manager and service
   adviser of that workshop only, enforced by row-level security and not only by the screen.
4. A mechanic SHALL NOT see or change it.
5. THE database SHALL accept only `en` or `pcm`.
6. THE choice SHALL never be sent to the model as a customer detail: the Draft_Request carries the
   language alone.

### Requirement 2: Drafting

**User Story:** As a service adviser, I want a ready-written reminder in the customer's language,
so that I only have to check it.

#### Acceptance Criteria

1. WHEN staff open a reminder to send, THE Send sheet SHALL show a draft in the customer's
   language, using the model when it is available and the Fixed_Template otherwise.
2. THE draft SHALL be shown in an editable box. Staff SHALL be able to change any word before
   sending.
3. THE app SHALL NOT send, queue or schedule a message without a staff tap on "Send on WhatsApp".
   Drafting SHALL never mark a reminder as contacted.
4. THE sheet SHALL say whether the text came from the AI or is the standard message, in plain words.
5. WHEN the language is Pidgin, THE sheet SHALL show "draft — native-speaker check needed" next to
   the text.
6. Staff SHALL be able to use the standard message instead, or ask for a new draft. A new draft
   SHALL count against the Daily_Cap like any other call.

### Requirement 3: Privacy

**User Story:** As the workshop owner, I want customer details to stay on the device, so that no
personal data goes to the model.

#### Acceptance Criteria

1. THE request to the model SHALL contain fixed instructions and the Draft_Request only. It SHALL
   NOT contain a name, phone number, plate, vehicle make or model, date, mileage, workshop name,
   price or any text typed by staff or the customer.
2. THE app SHALL fill every Placeholder on the device, after the model has answered.
3. THE model's answer SHALL NOT be stored. The edited text a staff member sends follows the
   existing rules for reminders.
4. THE server log SHALL record only the event, the status and the latency, never the draft or the
   model's raw answer.
5. Consent and opt-out SHALL be respected exactly as in the Send sheet today. A customer who has
   not given consent SHALL get no draft.

### Requirement 4: The model and the cap

**User Story:** As the product owner, I want the same safe model rules as reply sorting.

#### Acceptance Criteria

1. THE model id SHALL be an EU geo inference profile for an Amazon Nova model. IF it is not, THEN
   THE app SHALL use the Fixed_Template and SHALL NOT claim a call.
2. EACH draft SHALL claim one call from the Daily_Cap, shared with reply sorting, before the model
   is called. IF the cap is reached, THEN THE app SHALL use the Fixed_Template and make no model
   call.
3. THE model call SHALL stop after 10 seconds and SHALL NOT be retried.
4. IF the model fails or times out, THEN THE app SHALL use the Fixed_Template.

### Requirement 5: Checking the model's answer

**User Story:** As a service adviser, I want a bad AI draft never to reach me.

#### Acceptance Criteria

1. THE app SHALL reject a draft that is not text, is shorter than 20 or longer than 400 characters,
   or contains markdown, code fences, tags or wrapping quotation marks.
2. THE app SHALL reject a draft that contains a price or money word, a link or email address, a
   phone number, or any digit at all (dates and mileage come from Placeholders).
3. THE app SHALL reject a draft that is missing `{first_name}`, `{vehicle}` or `{workshop}`, or the
   due Placeholder for its kind (`{due_date}` for a date reminder, `{due_mileage}` for a mileage
   reminder), or that uses a Placeholder it does not know or one for the wrong kind.
4. AFTER filling, THE app SHALL check that no `{...}` is left and that the text is at most 700
   characters. IF either fails, THEN THE app SHALL use the Fixed_Template.
5. A rejected draft SHALL be replaced by the Fixed_Template. It SHALL NOT be repaired or partly used.

### Requirement 6: Fixed templates

**User Story:** As a service adviser, I want a good message even when AI is off.

#### Acceptance Criteria

1. A Fixed_Template SHALL exist in English and in Pidgin for each of: due by date, due by mileage,
   no due point; each in an on-time and an overdue form.
2. EVERY Fixed_Template SHALL pass the same checks as an AI draft (Requirement 5) and SHALL fill
   completely from the Placeholder values.
3. THE English Fixed_Template for a date reminder SHALL read like the Pit Wall's current message.
4. EVERY Pidgin text SHALL be marked "draft — native-speaker check needed" in the code and on the
   screen, until a native speaker approves it.
5. IF a Placeholder value is blank, THEN THE app SHALL use a plain default ("there", "car",
   "service", "your workshop"). IF a date or mileage value is missing, THEN THE draft SHALL be
   written without a due point.

### Requirement 7: Database

**User Story:** As the product owner, I want the smallest possible database change.

#### Acceptance Criteria

1. THE database SHALL gain one column, `customers.preferred_language`, text, not null, default
   `'en'`, limited to `'en'` or `'pcm'`.
2. THE existing select, insert and update policies on `customers` SHALL stay as they are. Only
   column-level UPDATE on the new column SHALL be granted.
3. THE migration SHALL be shown in full and SHALL NOT be applied until the user says so.
4. NOTHING built before the migration is applied SHALL depend on it.

### Requirement 8: Plain wording

1. ALL screen text SHALL be plain Nigerian English, in line with `docs/design-system.md`.
2. NO car brand, person name, tool name or cost figure SHALL appear in this spec, the code, the
   tests or the screen text.

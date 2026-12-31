# Design Document

## Overview

A reminder is written by Amazon Nova Lite from a request that holds no personal data, in the
customer's language. The model's text contains placeholders. The app checks the text, fills the
placeholders on the device and shows the result in an editable box. A person edits and taps
"Send on WhatsApp". If anything goes wrong, a fixed template in the same language is used. The
language is one new column on `customers`.

The database-free core is already built and tested (`src/lib/reminderDraft.ts`). The server route,
the customer-page control and the Send-sheet changes are planned below and wait for the user's go.

## What exists today (facts checked in the repo)

- `src/lib/whatsappMessage.ts` builds the English reminder (`buildReminderMessage`) and the
  `wa.me` link. It stays the source for English wording and is not changed by this spec.
- `src/lib/replyGuard.ts` exports `ConverseInput` and `OUTPUT_TOKEN_CAP`. `src/lib/modelProfile.ts`
  exports `isEuNovaProfile`.
- `server/` has the Bedrock call (`server/bedrock.ts`, `ModelFn`), the local fake model
  (`server/fakeModel.ts`) and the flow for sorting replies (`server/sortReply.ts`). The daily cap is
  the database function `claim_ai_call(p_workshop_id, p_cap)`, callable by `service_role` only, with
  `capFor` in `src/lib/aiCap.ts` (Demo Workshop 40, other 300).
- `customers` has column-level UPDATE grants and three policies for owner, manager and service
  adviser. A mechanic has no access to the table.

## Key decisions

| # | Decision | Why |
|---|---|---|
| D1 | The model receives a `Draft_Request` of three facts (language, due kind, overdue) and nothing else. | The only way to be sure no personal data leaks is to give the model nothing to leak. The type `DraftRequest` has no field for it. |
| D2 | The model writes placeholders; the app fills them. | Names, plates, dates and mileage stay on the device. It also makes the output checkable. |
| D3 | Reject, never repair. A bad draft becomes the fixed template. | Repairing model text invites subtle errors. A fixed template is always safe. |
| D4 | Any digit in a model draft is rejected. | Dates and mileage come from placeholders, so a digit means the model invented a figure, price or number. This also catches phone numbers. |
| D5 | Check the model id before claiming a call. | A refused request must not use up the cap (same rule as reply sorting). |
| D6 | The claim and the model call happen on the server, like reply sorting. The pure module takes both as injected functions. | The cap function is `service_role` only, and the model needs server credentials. |
| D7 | `preferred_language` is a column on `customers`, `en`/`pcm`, default `'en'`. | One value per customer, read with the customer, covered by the existing policies. |
| D8 | The model's answer is not stored. | The text staff send is the record. Less data kept. |
| D9 | The existing fake model is used in tests as it is. | It answers in the reply-sorting format, so it proves that a wrong-shaped answer falls back to the template. The success path uses a small stub of the same function type. |

## Architecture

```mermaid
sequenceDiagram
  participant S as Send sheet (browser)
  participant API as /api/reminders/draft (server)
  participant DB as Database (claim_ai_call)
  participant M as Nova Lite (EU profile)
  S->>API: reminder id + user token
  API->>API: read reminder, customer language, trigger, overdue (as the user, RLS)
  API->>API: check model id is EU Nova
  API->>DB: claim one call
  API->>M: Draft_Request only (language, due kind, overdue)
  M-->>API: text with placeholders
  API->>API: validateDraft
  API-->>S: placeholder text, or "use the standard message" + reason
  S->>S: fill placeholders locally, show in editable box
  Note over S: staff edit, then tap Send on WhatsApp
```

The server returns text that still holds placeholders. The browser fills them from data it already
has. The server therefore never handles a name, number or plate for this feature, apart from
reading the language and the due kind through row-level security.

## Components and interfaces

### Built now: `src/lib/reminderDraft.ts` (pure, no database, no network)

| Export | Purpose |
|---|---|
| `LANGUAGES`, `Language`, `LANGUAGE_LABELS`, `DEFAULT_LANGUAGE`, `PIDGIN_REVIEW_NOTE` | Languages and the note "draft — native-speaker check needed". |
| `PLACEHOLDERS`, `requiredPlaceholders(trigger)` | The six placeholders; the required set (`first_name`, `vehicle`, `workshop` plus `due_date` or `due_mileage`). |
| `buildDraftPrompt(request, modelId)` | Fixed instructions plus a `<draft_request>` block (language, due kind, overdue). Returns a `ConverseInput` (`temperature` 0.2, `maxTokens` 200). |
| `valuesFor(values)`, `fillPlaceholders(text, values)`, `findUnfilled(text)` | Fill on the device with plain defaults for blanks; one pass, so a value is never filled twice; report anything left. |
| `validateDraft(raw, trigger)` | Rules in Requirement 5. Returns `{ ok: true, text }` or `{ ok: false, reason, detail? }`. |
| `fallbackTemplate(language, trigger, overdue)` | The fixed message, still holding placeholders. |
| `composeReminderDraft(request, values, deps)` | The whole flow with injected `model`, `modelId`, `claimCall`: profile check, claim, one call with a 10-second stop, validate, fill, final check. Returns `{ text, source: 'ai' \| 'template', language, fallbackReason?, reviewRequired: true, languageNote }`. |

Fallback reasons: `model_profile`, `cap_reached` (also used when the cap check itself fails),
`model_error`, `invalid_<reason>`, `fill_failed`.

The module defines its own `DraftModel` type (same shape as the server's `ModelFn`), so `src/lib`
does not import from `server/`.

### Planned after the go-ahead

| Piece | Change |
|---|---|
| `server/draftReminder.ts` (new) | Route `POST /api/reminders/draft` `{ reminder_id }`. Reads the reminder as the user, checks consent, then calls the same steps as `composeReminderDraft` with `claim_ai_call` and Bedrock injected. One log line: event, status, latency. |
| `server/fakeModel.ts` | Optional: recognise `<draft_request>` and return a fixed draft, for the local browser check. Not needed by any test. |
| `src/customers.ts` and the customer page | A "Reminder language" choice (English, Pidgin) that saves `preferred_language`. Hidden from mechanics. |
| `SendSheet` | Shows the draft in an editable box, the source line, the Pidgin note, "Use standard message" and "Write a new draft". The send button behaves as today. |

## Data models

### Migration (shown in full, **not applied**): `20261231020000_customers_preferred_language.sql`

```sql
alter table public.customers
  add column preferred_language text not null default 'en'
    constraint customers_preferred_language_check check (preferred_language in ('en', 'pcm'));
comment on column public.customers.preferred_language is
  'Language for reminder messages to this customer: en (English) or pcm (Nigerian Pidgin). Set by staff.';
grant update (preferred_language) on public.customers to authenticated;
```

Select and insert are table-level grants and already cover the column. The three `customers`
policies are unchanged. A constant default means no table rewrite and no backfill.

When it is applied: `tests/migration-0002.test.ts` lists the `customers` columns it checks; the new
column does not break it, but a test for the new column's grant, default and check is added in the
same step. The CSV import does not set the column, so imported customers get `'en'`.

## Error handling

| Situation | What happens | What staff see |
|---|---|---|
| Model id not an EU Nova profile | No claim, no call, standard message | "Standard message" |
| Cap reached, or cap check fails | No model call, standard message | "AI draft limit reached for today. Here is the standard message." |
| Model error or timeout | Standard message | "AI draft isn't available. Here is the standard message." |
| Draft rejected | Standard message | Same as above |
| Fill failed (value too long or a placeholder left) | Standard message | Same as above |
| No consent or no WhatsApp number | No draft | The existing Send sheet reasons |
| Network failure to the server | Standard message built in the browser | "You're offline. Here is the standard message." |

Pidgin results always show "draft — native-speaker check needed".

## Testing strategy

Built now, in `tests/reminder-draft.test.ts` (no database, no network): the prompt holds no personal
detail for any input; filling is complete, single-pass and uses defaults for blanks; the validator
has a test for each rejection reason; every fixed template passes the validator and fills fully;
the flow handles an invalid draft, a model error, a timeout, a refused profile (no claim), a reached
cap (no model call) and a failing cap check; the existing fake model's reply-sorting answer falls
back to the template; Pidgin results carry the note.

After the migration is applied: RLS tests (owner, manager and service adviser can set the language
in their own workshop; a mechanic and another workshop cannot), default and check-constraint tests,
and the route's tests with a fake database and fake model, in the style of `sort-reply`.

## Correctness properties

1. **No personal data in the request.** For any language, due kind and overdue state, the model
   request contains none of the customer's name, plate, number, dates, mileage or workshop name.
2. **Always complete.** The text returned for any input never contains `{` or `}`.
3. **Always reviewable.** Every result has `reviewRequired: true`, and nothing in the module sends.
4. **Cap discipline.** At most one claim per draft; none when the model id is refused; no model call
   when the claim is refused.
5. **Reject, don't repair.** A draft accepted by the validator is returned unchanged except for
   placeholder filling.
6. **Pidgin is marked.** Every Pidgin result carries the review note.

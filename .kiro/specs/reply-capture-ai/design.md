# Design Document

## Overview

Spec 4b adds the middle of the loop: a customer's WhatsApp reply gets into the app (paste, or Android
Share), Amazon Nova suggests a category, staff confirm or change it, and the queue updates. A person
always decides. The design reuses what already exists: Spec 1's `customer_replies` table and RLS,
Spec 4a's Pit Wall, Book_Sheet and Workshop_Health_Strip, and Spec 3's `src/lib` pattern of pure
functions shared by the app and the nightly Lambda.

### Pre-design check on the model (read-only, 16 Dec 2026)

Identity first: `aws sts get-caller-identity` with profile `nineties-comp` returned the account
documented in `.secrets/aws-account-id`. Then, with no changes made:

| Check | Result |
|---|---|
| `list-inference-profiles` (system-defined), `eu-west-1` | `eu.amazon.nova-micro-v1:0`, `eu.amazon.nova-lite-v1:0`, `eu.amazon.nova-pro-v1:0` and `eu.amazon.nova-2-lite-v1:0` are all `ACTIVE`. A `global.amazon.nova-2-lite-v1:0` profile also exists and must never be used. |
| EU profile coverage | The Nova Lite EU profile routes across `eu-west-1`, `eu-west-3`, `eu-central-1` and `eu-north-1`. It is an EU geo profile, not an in-Region-only one, so the reply may be processed in any of those four EU Regions. |
| `get-foundation-model-availability` for Nova Micro, Lite and 2 Lite | Each returned `authorizationStatus: AUTHORIZED`, `entitlementAvailability: AVAILABLE`, `agreementAvailability: AVAILABLE`, `regionAvailability: AVAILABLE`. |
| Not checked | A real model call. Nothing was invoked, so the first call in this account is still untested. Task 1 makes one fictional call, after your go-ahead. |

Amplify's Bedrock integration (read from the Amplify skill's integration references): it is created
with `aws amplifygen3 integration connect bedrock --name <name> --arn <profile ARN> --env preview`.
With an inference-profile ARN it pins that one profile and grants access only to it and the models it
routes to. It then supplies `BEDROCK_REGION` and `BEDROCK_MODEL_ID` to server code only, never to the
browser. The skill states that the CLI does not check model access, which is why task 1 includes one
real call.

### Key decisions

| # | Decision | Why |
|---|---|---|
| D1 | **Model: `eu.amazon.nova-lite-v1:0`**, pinned in the integration by the profile's ARN. | Nova Micro is text-only and cheaper, but Pidgin and mixed text is the hard part of this job, so Lite is the safer default. The opt-in test-set run (Requirement 13.21) compares Micro and Lite before submission, and the model id is one setting. |
| D2 | **A small Node.js server under `/api`** in the same Amplify app, built with Amplify's Node.js adapter. The static site stays as it is. | The skill allows integrations from server code only. The app today is a static Vite site with no server, so the AI call needs one. The product spec already shows `/api/*` "only for the AI call". No other AWS service is added. |
| D3 | **The browser stores the reply under RLS first.** Then it asks the server to sort it by reply id. | Storing never depends on the AI, the cap or the network to Bedrock (Requirements 5.11, 10.8). The server reads the reply with the user's own token, so RLS proves the caller is staff in that workshop. |
| D4 | **Only the server can write AI fields.** Column grants are narrowed, and a `service_role`-only function `record_ai_result` writes them once. | Requirement 3.8. A forged `ai_category` would corrupt the "AI agreed" figure. |
| D5 | **One `confirm_reply` function** (SECURITY INVOKER, like `record_service`) applies the decision, the consent withdrawals, the reminder changes and the optional reading in one transaction. | Requirements 8.13 and 11.3. Every existing RLS policy still applies to each write. |
| D6 | **The daily cap lives in a small `ai_usage` table** with an atomic `claim_ai_call` function, called by the server as `service_role`. The Lagos day is worked out in the database. | Requirements 10.3, 10.4, 10.7. One `INSERT … ON CONFLICT DO UPDATE … WHERE calls < cap` step cannot be passed twice for the last call. |
| D7 | **Voiding uses column grants, an RLS policy and triggers on `odometer_readings`**, with no new function. | Owner and manager only, enforced in the database. Existing columns stay untouched, and nothing is deleted. |
| D8 | **Plausibility is a trigger** that applies only when a signed-in user inserts a `staff` or `customer_reply` reading. | Requirements 11.4 and 11.11. `service_role`, CSV import and `record_service` are exempt. |
| D9 | **Pure logic lives in `src/lib/`** (guard, masking, mileage parsing, cap model, suggestion rule, agreement figure, plausibility, active readings). The server, the app and the tests import the same code. | The same pattern Spec 3 used for the Lambda. It makes the property tests cheap. |
| D10 | **Android Share is the last checkpoint and can be dropped.** | Your instruction. Nothing else depends on it. Paste is the complete feature. |

## Architecture

```mermaid
sequenceDiagram
    participant S as Staff browser (SPA)
    participant DB as Backend (Postgres + Data API)
    participant API as /api server (Node)
    participant BR as Bedrock (eu.amazon.nova-lite-v1:0)

    S->>DB: insert customer_replies (RLS, staff only)
    DB-->>S: reply id (trigger: reminder sent/delivered -> replied)
    S->>API: POST /api/replies/sort {reply_id} + user token
    API->>DB: read reply as the user (RLS proves staff + workshop)
    API->>DB: claim_ai_call(workshop, cap) as service_role
    alt cap reached
        API-->>S: status cap_reached
    else claimed
        API->>BR: Converse (fixed instructions, delimited masked reply, no tools, 200 tokens)
        BR-->>API: text
        API->>API: validate strictly against the reply
        API->>DB: record_ai_result(...) as service_role (once)
        API-->>S: status sorted + result  (or unavailable)
    end
    S->>S: Why the AI decided panel; staff choose
    S->>DB: rpc confirm_reply(reply, category, mileage?) (one transaction)
    DB-->>S: ok + mileage saved / refused
    S->>S: Book -> Book_Sheet; row refreshes
```

The nightly Lambda is unchanged in shape. It gains one filter (`voided_at is null`) on its three
reads of `odometer_readings`, and is redeployed only after your go-ahead.

### Build and deploy impact (needs your decision)

Today `npm run deploy:preview` builds with Vite and uploads `dist` prebuilt. A server under `/api`
needs Amplify's Node.js adapter. Per the skill's framework table: `deploy.build` becomes
`npx @aws-amplifygen3/adapter-nodejs build --entrypoint <bundled server file> --route /api --static-dir dist`,
which writes `.amplify/`. The deploy script would upload that folder prebuilt. I have not confirmed
two things, and task 2 settles them locally before anything is deployed:

1. That the free Basic plan serves this compute (the skill's references do not say either way).
2. That a plain `node:http` server works with the adapter. The skill names Express, Fastify, Koa and
   Hono. If plain `node:http` is not accepted, work stops and the user decides. Hono is not approved.

New packages (Requirement 16.5 needs your approval of each by name):

| Package | Kind | Use |
|---|---|---|
| `@aws-amplifygen3/adapter-nodejs` | dev | builds the `/api` server for Amplify |
| `@aws-sdk/client-bedrock-runtime` | runtime | the `Converse` call. I chose it over the AI SDK the skill shows, because it exposes `toolConfig`, `inferenceConfig` and abort signals directly and adds fewer packages. |
| `@aws-sdk/credential-providers` | moves from dev to runtime | the `service_role` SigV4 client on the server, as the Lambda already does |
| `esbuild` | dev, if not already present | bundles `server/` so the adapter gets one file (already used by `build:job`) |

## Components and Interfaces

### Server: `server/`

| File | Responsibility |
|---|---|
| `server/index.ts` | `node:http` server listening on `HOST` and `PORT`. One route, `POST /api/replies/sort`. Anything else returns 404. |
| `server/sortReply.ts` | The whole request flow with injected dependencies (`userClient`, `adminClient`, `model`, `now`), so tests can fake every one. |
| `server/bedrock.ts` | The only file that imports the Bedrock SDK. `converse(input, signal)` returns text and nothing else. |
| `server/config.ts` | Reads `AMPLIFY_BACKEND_URL`, `AMPLIFY_BACKEND_PUBLISHABLE_KEY`, `BEDROCK_REGION`, `BEDROCK_MODEL_ID`. Holds the cap constants (Demo_Workshop 40, other 300). |

`POST /api/replies/sort` takes `{ "reply_id": "<uuid>" }` and the user's access token in
`Authorization: Bearer`. It answers:

| HTTP | Body | When |
|---|---|---|
| 200 | `{ status: 'sorted', result: { category, confidence, key_words, mileage_km } }` | A valid result was stored |
| 200 | `{ status: 'cap_reached' }` | The Daily_Cap is used up. No model call. |
| 200 | `{ status: 'unavailable' }` | Model failure, timeout, refusal or an answer that failed validation. The call is counted. |
| 401 | `{ code: 'not_signed_in' }` | No or bad token |
| 404 | `{ code: 'reply_not_found' }` | RLS returned no row (wrong workshop, mechanic, or no such reply) |
| 409 | `{ code: 'already_sorted' }` | The reply already has an AI result or a Staff_Decision |
| 500 | `{ code: 'ai_not_configured' }` | The Model_Profile is not an EU Nova geo profile. No claim, no call. |

Flow inside `sortReply` (the order matters):

1. Check the bearer token and the uuid shape.
2. Read the reply with a client built from the user's token (`webTokenProvider`). RLS decides.
3. Refuse a reply that already has `ai_model` or `final_category`.
4. `validateReplyInput` again, defensively.
5. `isEuNovaProfile(BEDROCK_MODEL_ID)`. If false, stop with 500, before the claim.
6. `capFor(workshop_id)` (Demo_Workshop id `d0000000-0000-4000-9000-000000000001` gets 40, anything
   else 300). Then `rpc('claim_ai_call')`. If it returns false, answer `cap_reached`.
7. `buildConverseInput(reply_text)`, then call Bedrock with a 10 second abort signal. Time it with
   `performance.now()`.
8. `parseModelAnswer(text, reply_text)`. On rejection answer `unavailable`.
9. `rpc('record_ai_result')`. If that fails, answer `unavailable`.

No step retries. The server logs one JSON line per request: event, reply id, status and latency. It
never logs reply text, the model's raw answer, names or numbers (Requirement 9.5).

### Shared pure modules: `src/lib/`

| Module | Exports | Requirements |
|---|---|---|
| `replyInput.ts` | `REPLY_LENGTH_CAP = 1000`, `validateReplyInput(text)` returns `{ ok: true, text }` (text unchanged) or `{ ok: false, reason: 'empty' \| 'too_long' }`; `charsLeft(text)` | 1.3 to 1.6, 2.6, 2.7, 6.6 |
| `maskPhoneLike.ts` | `maskPhoneLike(text)`, `PLACEHOLDER = '[number removed]'` | 5.6, 5.7, 5.15, 5.16 |
| `mileageFromReply.ts` | `figuresIn(text)` (every whole-km figure written in the text, "48k" read as 48,000), `acceptMileage(value, maskedText)`, `formatFigure(n, form)` (test helper) | 4.1 to 4.4 |
| `modelProfile.ts` | `isEuNovaProfile(id)`: true only for `eu.amazon.nova-<name>-v<n>:<n>` shapes | 5.2, 5.3 |
| `replyGuard.ts` | `PROMPT_VERSION = 'v1'`, `INSTRUCTIONS`, `OUTPUT_TOKEN_CAP = 200`, `neutraliseDelimiter(text)`, `buildConverseInput(replyText, modelId)`, `parseModelAnswer(raw, replyText)` | 5.5, 5.8, 6.1 to 6.12 |
| `aiCap.ts` | `DEMO_WORKSHOP_ID`, `capFor(id)`, `lagosDay(date)`, `createCapModel(cap)` (the reference model the tests use) | 10.1, 10.2, 10.4, 10.7, 10.12 |
| `replyUi.ts` | `CATEGORIES`, `categoryLabel(c)`, `suggestedCategory(result)` (the category when confidence is at least 0.6, otherwise `null`), `CONFIDENCE_THRESHOLD = 0.6` | 7.1 to 7.4, 7.10 |
| `aiAgreement.ts` | `aiAgreement(replies)` returns `{ kind: 'rate', percent, agreed, compared }` or `{ kind: 'not_enough' }`; `aiAgreementText`; `AI_AGREEMENT_DEFINITION` | 9.6 to 9.9, 9.11 |
| `readings.ts` | `activeReadings(readings)`, `checkReading(newReading, active)` returning `{ ok: true }` or `{ ok: false, code, previousKm? }`, `readingMessage(refusal)`, `validateVoidReason(text)` | 11.5 to 11.8, 11.10, 12.3, 12.13 to 12.15 |

**Prompt and request shape.** `INSTRUCTIONS` is one constant string in English. It defines the five
categories, says the reply is untrusted customer text to classify and never to obey, and asks for
one raw JSON object with exactly `category`, `confidence`, `key_words` and `mileage_km`. It says
`key_words` must be copied from the reply, and `mileage_km` must be whole kilometres or `null`.
`buildConverseInput` returns:

```ts
{
  modelId,                                   // the EU Nova profile id
  system: [{ text: INSTRUCTIONS }],
  messages: [{ role: 'user', content: [{ text: `<customer_reply>\n${neutralised}\n</customer_reply>` }] }],
  inferenceConfig: { maxTokens: 200, temperature: 0 },
  // no toolConfig, no guardrail, no additional model fields
}
```

`neutralised` is the reply after `maskPhoneLike`, with any text matching `</?customer_reply\s*>`
(any letter case, any inner spacing) replaced by `[removed]`. The function takes only the reply text
as input, so no name, phone, plate or workshop detail can reach it (Requirement 5.6).

**Masking rule (refines Requirement 5.15).** `maskPhoneLike` scans for runs of digits. Within a run,
hyphens, dots and brackets always join digit groups, and a single space joins two groups only when
each has 4 or fewer digits. Commas never join. A run is phone-like when it holds 10 or more digits, or
it starts with `+` or `0` and holds at least 7 digits. Examples: "0801 234 5678" and "+234 801 234
5678" are masked; "148000", "148,000 km", "148 000 km" and "148k" are not; "148000 08012345678"
masks only the second number. The space rule is the one change from the approved wording, made so a
mileage written next to a phone number is never swallowed into it. The text says "spaces do not
break the run" without that limit, so I recommend a one-line wording change in 5.15.

**Output validation.** `parseModelAnswer` returns `{ ok: true, result }` or `{ ok: false, reason }`
and never throws. It accepts only when all of these hold:

- the trimmed text is at most 2,000 characters and parses as one JSON object (no fences, no extra text);
- the keys are exactly `category`, `confidence`, `key_words`, `mileage_km`;
- `category` is one of the five values;
- `confidence` is a finite number from 0 to 1;
- `key_words` is a list of 0 to 5 strings, each 1 to 40 characters after trimming, each found in the
  reply when compared without regard to letter case;
- `mileage_km` is `null`, or passes `acceptMileage` (a whole number from 1 to 1,500,000 that appears
  among `figuresIn(maskedReply)`).

One failure discards the whole answer. The client shows `key_words` and every other AI string as
React text, never as markup (Requirement 6.13).

**Cap model.** `lagosDay(date)` returns `YYYY-MM-DD` in Africa/Lagos (UTC+1, no daylight saving).
`createCapModel(cap)` is a small in-memory reference: `attempt(workshopId, instant)` allows a call
when that workshop's count for that Lagos day is below `cap`, and counts every allowed attempt. The
database function is the real implementation. An integration test checks the two agree, including
with parallel calls.

### App: `src/`

| File | Change |
|---|---|
| `src/replies.ts` (new) | `captureReply(client, {workshopId, reminderId, text, method})`, `sortReply(replyId)` (calls `/api/replies/sort` with the session's access token), `confirmReply(client, replyId, category, mileageKm)`, `markCallDone(client, replyId)`. Friendly error mapping. No raw errors reach the screen. |
| `src/pitWall.ts` | Reads more reply columns: `id, reminder_id, reply_text, created_at, ai_category, ai_confidence, ai_key_words, ai_extracted_mileage, ai_model, final_category, needs_callback`. Reads `voided_at` on readings and passes them through `activeReadings`. |
| `src/lib/pitWall.ts` | Gives each Queue_Row its newest reply, its "Needs a call" flag and its "Wants another day" tag. Status ranking is unchanged. |
| `src/components/ReminderRow.tsx` | Expanded row gains "Add customer's reply", the newest reply's summary or Why_Panel, the "Needs a call" chip and "Call done". |
| `src/components/ReplySheet.tsx` (new) | Bottom-sheet dialog with the Reply_Box. States: `idle`, `storing`, `sorting`, `sorted`, `unavailable`, `cap_reached`, `confirming`, `done`. |
| `src/components/WhyPanel.tsx` (new) | The "Why the AI decided" panel, the five choices (radio group, each 48px), the mileage field, "Confirm" and the stop two-tap. Also serves as the Manual_Picker, without the AI block. |
| `src/components/WorkshopHealthStrip.tsx` | Third figure, "AI agreed with staff", with its definition and the demo note. |
| `src/components/CustomerDetailScreen.tsx` and a new `src/components/ReadingHistory.tsx` | A "Mileage readings" list per vehicle. **No reading history exists in the app today**, so this is new UI. It shows each reading, source and date. Owners and managers get "Void this reading". Voided readings stay listed, marked "Voided". |
| `src/serviceRecords.ts` | The "latest reading" query adds `voided_at is null`. |
| `src/components/Landing.tsx`, `tests/landing.test.ts`, `docs/design-system.md` §10 | Restore the "Built on AWS" line at the final checkpoint only (Requirement 16.14). |

### Android Share (last checkpoint, droppable)

- `public/manifest.webmanifest` with `share_target`: `action: "/"`, `method: "GET"`, `params: { text: "text" }`, plus name, `start_url`, `display: "standalone"` and the project's own icons. `index.html` links it.
- `src/shareTarget.ts` reads `?text=` once at start, removes it from the address with `history.replaceState`, and keeps the text in a module variable only. Nothing goes to `localStorage`, `sessionStorage` or any cache (Requirement 2.9).
- `src/components/ShareScreen.tsx` at `#/app/share`: "Who is this reply from?" lists the Queue_Rows. Choosing one calls `captureReply(..., 'share')` and opens that row's Why_Panel. A signed-out visitor is asked to sign in first and then lands here. A mechanic is redirected to `#/mechanic`.
- No in-app Share control exists, so a browser without the Share Target has nothing broken to show (Requirement 2.10).
- The `public/` folder does not exist yet. Icons must be 192 and 512 pixel PNGs drawn from our own simple shape, with no brand assets, under the design system's 100KB asset budget. Whether Chrome on Android also needs a service worker to install the app is unconfirmed, so this is tested on a real Android phone against the preview URL. A worker, if needed, is a no-op fetch handler that caches nothing.

## Data Models

Five new migrations, in this order. Nothing is applied until you approve each file's full SQL
(Requirement 16.3). The SQL below is the proposal. Existing migrations are not edited.

### Migration 1: `customer_replies_ai_fields.sql`

```sql
alter table public.customer_replies
  add column created_at         timestamptz not null default now(),
  add column captured_by        text default auth.uid(),
  add column ai_key_words       text[],
  add column ai_model           text,
  add column ai_prompt_version  text,
  add column ai_latency_ms      integer check (ai_latency_ms is null or ai_latency_ms >= 0),
  add column final_category     text check (final_category in ('book','reschedule','unhappy','stop','other'));

create index customer_replies_reminder_idx
  on public.customer_replies (workshop_id, reminder_id, created_at desc);

-- Staff may insert only the four fields that describe the capture, and update only their own
-- decision fields. The AI fields are written by the server alone (record_ai_result).
-- Revoking at table level also removes the earlier column-level grants.
revoke insert, update on public.customer_replies from authenticated;
grant insert (workshop_id, reminder_id, reply_text, capture_method) on public.customer_replies to authenticated;
grant update (final_category, needs_callback, reviewed_by, reviewed_at) on public.customer_replies to authenticated;

-- A confirmed decision cannot be changed afterwards (Requirement 8.15).
create or replace function private.check_reply_update()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if old.final_category is not null and new.final_category is distinct from old.final_category then
    raise exception 'reply_already_confirmed' using errcode = 'P0001',
      hint = 'This reply has already been sorted by staff.';
  end if;
  return new;
end;
$$;
revoke all on function private.check_reply_update() from public;
create trigger customer_replies_check_update
  before update on public.customer_replies
  for each row execute function private.check_reply_update();

-- A stored reply moves a sent or delivered reminder to 'replied' (Requirements 3.4, 3.5).
create or replace function private.mark_reminder_replied()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  update public.reminders set status = 'replied'
  where id = new.reminder_id and workshop_id = new.workshop_id and status in ('sent','delivered');
  return new;
end;
$$;
revoke all on function private.mark_reminder_replied() from public;
create trigger customer_replies_mark_replied
  after insert on public.customer_replies
  for each row execute function private.mark_reminder_replied();

-- Audit: identifiers and the action only (Requirement 3.13). Spec 1's function, unchanged.
create trigger customer_replies_write_audit_log
  after insert or update or delete on public.customer_replies
  for each row execute function private.write_audit_log();
```

`ai_reason` stays in the table, unused by this spec. The existing insert and update policies stay as
they are.

### Migration 2: `ai_usage_and_ai_functions.sql`

```sql
create table public.ai_usage (
  workshop_id uuid not null references public.workshops(id),
  ai_day      date not null,
  calls       integer not null default 0 check (calls >= 0),
  primary key (workshop_id, ai_day)
);
alter table public.ai_usage enable row level security;
-- No policy and no grant: staff cannot read or write it. Only the two functions below touch it.
revoke all on public.ai_usage from authenticated, anon;

-- Atomic: the check and the count are one statement, so two requests cannot both take the last call.
-- SECURITY DEFINER with an empty search_path, as reset_demo_workshop() already is: it is callable
-- by service_role only.
create or replace function public.claim_ai_call(p_workshop_id uuid, p_cap integer)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  v_day   date := (now() at time zone 'Africa/Lagos')::date;
  v_calls integer;
begin
  if p_cap is null or p_cap < 1 then return false; end if;
  insert into public.ai_usage as u (workshop_id, ai_day, calls)
  values (p_workshop_id, v_day, 1)
  on conflict (workshop_id, ai_day) do update set calls = u.calls + 1 where u.calls < p_cap
  returning u.calls into v_calls;
  return v_calls is not null;
end;
$$;
revoke all on function public.claim_ai_call(uuid, integer) from public;
revoke execute on function public.claim_ai_call(uuid, integer) from authenticated, anon;

-- Writes the AI result once, only for a reply that has no AI result and no staff decision yet.
create or replace function public.record_ai_result(
  p_reply_id uuid, p_category text, p_confidence numeric, p_key_words text[],
  p_mileage integer, p_model text, p_prompt_version text, p_latency_ms integer)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(array_length(p_key_words, 1), 0) > 5 then
    raise exception 'too_many_key_words' using errcode = 'P0001';
  end if;
  update public.customer_replies
     set ai_category = p_category, ai_confidence = p_confidence, ai_key_words = p_key_words,
         ai_extracted_mileage = p_mileage, ai_model = p_model,
         ai_prompt_version = p_prompt_version, ai_latency_ms = p_latency_ms,
         needs_callback = needs_callback or p_category = 'unhappy'
   where id = p_reply_id and ai_model is null and final_category is null;
  return found;
end;
$$;
revoke all on function public.record_ai_result(uuid, text, numeric, text[], integer, text, text, integer) from public;
revoke execute on function public.record_ai_result(uuid, text, numeric, text[], integer, text, text, integer) from authenticated, anon;
```

### Migration 3: `odometer_void_and_plausibility.sql`

```sql
alter table public.odometer_readings
  add column voided_at   timestamptz,
  add column voided_by   text,
  add column void_reason text,
  add constraint odometer_readings_void_consistent check (
    (voided_at is null and voided_by is null and void_reason is null)
    or (voided_at is not null and voided_by is not null
        and char_length(btrim(void_reason)) between 3 and 200));

-- Only the three void columns can ever be updated by a signed-in user, and only by owner or manager.
grant update (voided_at, voided_by, void_reason) on public.odometer_readings to authenticated;
create policy "odometer_void_management" on public.odometer_readings
  for update to authenticated
  using (workshop_id in (select private.my_workshop_ids())
         and (select private.my_role(workshop_id)) in ('owner','manager')
         and voided_at is null)
  with check (workshop_id in (select private.my_workshop_ids())
              and (select private.my_role(workshop_id)) in ('owner','manager')
              and voided_by = (select auth.uid()));

-- A void is a one-way change: the time is set by the database, and a voided reading cannot be
-- voided again or un-voided. The nightly job's error_pct write is unaffected.
create or replace function private.check_reading_void()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if (new.voided_at, new.voided_by, new.void_reason) is distinct from (old.voided_at, old.voided_by, old.void_reason) then
    if old.voided_at is not null then
      raise exception 'reading_already_voided' using errcode = 'P0001';
    end if;
    new.voided_at := now();
  end if;
  return new;
end;
$$;
revoke all on function private.check_reading_void() from public;
create trigger odometer_readings_check_void
  before update on public.odometer_readings
  for each row execute function private.check_reading_void();

-- After a void, bring the vehicle's last known mileage back to its latest remaining reading, but only
-- when the voided figure was the one on the vehicle (Requirements 12.11, 12.12).
create or replace function private.after_reading_voided()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare v_latest record;
begin
  if old.voided_at is null and new.voided_at is not null then
    select reading_km, read_at into v_latest
    from public.odometer_readings
    where vehicle_id = new.vehicle_id and workshop_id = new.workshop_id and voided_at is null
    order by read_at desc, reading_km desc limit 1;
    if found then
      update public.vehicles set current_mileage = v_latest.reading_km, mileage_updated_at = v_latest.read_at
       where id = new.vehicle_id and workshop_id = new.workshop_id and current_mileage = new.reading_km;
    else
      update public.vehicles set current_mileage = null, mileage_updated_at = null
       where id = new.vehicle_id and workshop_id = new.workshop_id and current_mileage = new.reading_km;
    end if;
  end if;
  return null;
end;
$$;
revoke all on function private.after_reading_voided() from public;
create trigger odometer_readings_after_void
  after update of voided_at on public.odometer_readings
  for each row execute function private.after_reading_voided();

create trigger odometer_readings_void_audit
  after update of voided_at on public.odometer_readings
  for each row execute function private.write_audit_log();

-- Plausibility (Requirements 11.4 to 11.7, 11.10, 11.11). Only for a signed-in user adding a
-- 'staff' or 'customer_reply' reading. service_role, CSV import and record_service are not affected.
-- (Superseded in part by Migration 3b below: the server-write test, the NULL source rule, the void
-- reason constraint and the two void triggers.)
create or replace function private.check_reading_plausible()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  v_prev record;
  v_days numeric;
begin
  if auth.uid() is null or new.source not in ('staff','customer_reply') then
    return new;
  end if;
  if new.reading_km > 1500000 then
    raise exception 'reading_out_of_range' using errcode = 'P0001';
  end if;
  select reading_km, read_at into v_prev
  from public.odometer_readings
  where vehicle_id = new.vehicle_id and workshop_id = new.workshop_id and voided_at is null
  order by read_at desc, reading_km desc limit 1;
  if found then
    if new.reading_km < v_prev.reading_km then
      raise exception 'reading_lower_than_previous' using errcode = 'P0001', detail = v_prev.reading_km::text;
    end if;
    v_days := greatest(extract(epoch from (new.read_at - v_prev.read_at)) / 86400.0, 1);
    if (new.reading_km - v_prev.reading_km) / v_days > 1000 then
      raise exception 'reading_rate_implausible' using errcode = 'P0001', detail = v_prev.reading_km::text;
    end if;
  end if;
  return new;
end;
$$;
revoke all on function private.check_reading_plausible() from public;
create trigger odometer_readings_check_plausible
  before insert on public.odometer_readings
  for each row execute function private.check_reading_plausible();
```

### Migration 3b: `odometer_void_fixes.sql`

Migration 3 was applied locally before four faults were found, so it is not edited. Migration 3b replaces
the affected parts, and together the two files are the design for reading voids and plausibility. The
file applied to preview is the pair, in order. What 3b changes from the Migration 3 SQL above:

1. **Plausibility skips server writes.** `service_role` is recognised the way migration 0008 records the
   audit actor: `auth.uid()` is null, is `'local-service-role'` (the local stack's synthetic value) or
   starts with `'arn:'` (the deployed form). A set source other than `'staff'` or `'customer_reply'`
   (record_service and CSV import write `'service_visit'`) still skips. A signed-in user with a NULL
   source is **checked**. Error codes and details are unchanged.
2. **Void consistency.** A voided reading needs a reason of 3 to 200 characters after trimming, and a NULL
   reason is invalid (`coalesce(char_length(btrim(void_reason)), 0)`). An unvoided reading has all three
   void columns null.
3. **Mileage roll-back and audit trigger.** Both are `after update` with
   `when (old.voided_at is null and new.voided_at is not null)`, not `after update of voided_at`. The
   database sets `voided_at` in a before-trigger, so a column list on the trigger did not fire when the
   client named only `voided_by` and `void_reason`. The audit row is written exactly once per void, with
   identifiers only.

```sql
-- odometer void fixes (migration 3b)
-- Corrects migration 3 without editing it:
--   1. The plausibility check must skip server writes. Locally service_role's auth.uid() is the synthetic
--      'local-service-role', and on a deployed backend it is an 'arn:' value (see migration 0008), so
--      "auth.uid() is null" alone was not enough.
--   2. A voided reading must have a reason of 3 to 200 characters; a NULL reason is invalid.
--   3. The void triggers fire on the void itself, whichever columns the client names, because
--      voided_at is set by a BEFORE trigger and "update of voided_at" does not see that.

-- 1. Plausibility check. Same errors and details as before.
-- Skipped for: a server write (service_role: null, 'local-service-role' or an 'arn:' caller, the same
-- rule migration 0008 uses for the audit actor), and for a reading whose source is set and is not
-- 'staff' or 'customer_reply' (record_service and CSV import write 'service_visit').
-- A signed-in user with a NULL source is CHECKED (stricter), so a missing source never skips the check.
create or replace function private.check_reading_plausible()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  v_prev record;
  v_days numeric;
begin
  if auth.uid() is null or auth.uid() = 'local-service-role' or auth.uid() like 'arn:%' then
    return new;
  end if;
  if new.source is not null and new.source not in ('staff','customer_reply') then
    return new;
  end if;
  if new.reading_km > 1500000 then
    raise exception 'reading_out_of_range' using errcode = 'P0001';
  end if;
  select reading_km, read_at into v_prev
  from public.odometer_readings
  where vehicle_id = new.vehicle_id and workshop_id = new.workshop_id and voided_at is null
  order by read_at desc, reading_km desc limit 1;
  if found then
    if new.reading_km < v_prev.reading_km then
      raise exception 'reading_lower_than_previous' using errcode = 'P0001', detail = v_prev.reading_km::text;
    end if;
    v_days := greatest(extract(epoch from (new.read_at - v_prev.read_at)) / 86400.0, 1);
    if (new.reading_km - v_prev.reading_km) / v_days > 1000 then
      raise exception 'reading_rate_implausible' using errcode = 'P0001', detail = v_prev.reading_km::text;
    end if;
  end if;
  return new;
end;
$$;

-- 2. Void consistency: a NULL reason is invalid.
alter table public.odometer_readings drop constraint odometer_readings_void_consistent;
alter table public.odometer_readings add constraint odometer_readings_void_consistent check (
  (voided_at is null and voided_by is null and void_reason is null)
  or (voided_at is not null and voided_by is not null
      and coalesce(char_length(btrim(void_reason)), 0) between 3 and 200));

-- 3 and 4. The mileage roll-back and the audit row fire once, when the reading becomes voided.
drop trigger odometer_readings_after_void on public.odometer_readings;
create trigger odometer_readings_after_void
  after update on public.odometer_readings
  for each row when (old.voided_at is null and new.voided_at is not null)
  execute function private.after_reading_voided();

drop trigger odometer_readings_void_audit on public.odometer_readings;
create trigger odometer_readings_void_audit
  after update on public.odometer_readings
  for each row when (old.voided_at is null and new.voided_at is not null)
  execute function private.write_audit_log();
```

### Migration 4: `confirm_reply_function.sql`

Two points follow from the review of this migration:

- **The category flag.** Migration 1's `check_reply_update` refuses any `final_category` change unless
  `app.confirming_reply` is `'on'`. `confirm_reply` sets it with `set_config('app.confirming_reply', 'on', true)`
  immediately before the update. The third argument `true` makes it local to the transaction, so a direct
  update in a later transaction is refused again.
- **Return shape.** `confirm_reply` returns a `jsonb` object with exactly two keys:
  `{"mileage": "none" | "saved" | "refused:<code>", "previous_reading_km": <integer or null>}`.
  `<code>` is `reading_lower_than_previous`, `reading_rate_implausible` or `reading_out_of_range`.
  `previous_reading_km` is the figure the plausibility trigger puts in the error detail, so the app can say
  "lower than the last reading of 52,400 km". It is a number only for `reading_lower_than_previous` and
  `reading_rate_implausible`, and `null` in every other case (`none`, `saved`, `reading_out_of_range`). The
  previous reading's date is not returned, because the trigger does not carry it.

```sql
-- confirm_reply returns jsonb {"mileage": "none"|"saved"|"refused:<code>", "previous_reading_km": integer|null}.
-- previous_reading_km is the previous active reading taken from the plausibility trigger's error detail;
-- it is set only for reading_lower_than_previous and reading_rate_implausible, otherwise null.
create or replace function public.confirm_reply(
  p_reply_id uuid, p_final_category text, p_mileage_km integer default null)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  v_reply       public.customer_replies%rowtype;
  v_customer_id uuid;
  v_vehicle_id  uuid;
  v_mileage     text := 'none';
  v_detail      text;
  v_prev_km     integer;
begin
  if p_final_category not in ('book','reschedule','unhappy','stop','other') then
    raise exception 'invalid_category' using errcode = 'P0001';
  end if;

  select * into v_reply from public.customer_replies where id = p_reply_id for update;
  if not found then raise exception 'reply_not_found' using errcode = 'P0001'; end if;
  if v_reply.final_category is not null then
    raise exception 'reply_already_confirmed' using errcode = 'P0001';
  end if;

  select v.customer_id, v.id into v_customer_id, v_vehicle_id
  from public.reminders r
  join public.vehicles v on v.id = r.vehicle_id and v.workshop_id = r.workshop_id
  where r.id = v_reply.reminder_id and r.workshop_id = v_reply.workshop_id;

  -- Migration 1's check_reply_update refuses a final_category change without this flag. The third
  -- argument makes it local to this transaction.
  perform set_config('app.confirming_reply', 'on', true);
  update public.customer_replies
     set final_category = p_final_category, reviewed_by = auth.uid(), reviewed_at = now(),
         needs_callback = needs_callback or p_final_category = 'unhappy'
   where id = p_reply_id;

  if p_final_category = 'stop' then
    -- Appended rows only; earlier consent rows are never edited (Requirement 8.9).
    insert into public.consents (workshop_id, customer_id, channel, purpose, status, source)
    select distinct workshop_id, customer_id, channel, purpose, 'withdrawn', 'reply_stop'
    from public.current_consents
    where customer_id = v_customer_id and workshop_id = v_reply.workshop_id;

    update public.reminders set status = 'opted_out'
     where workshop_id = v_reply.workshop_id and outcome = 'pending'
       and vehicle_id in (select id from public.vehicles
                          where customer_id = v_customer_id and workshop_id = v_reply.workshop_id);
  end if;

  if p_mileage_km is not null then
    -- A refused reading must not undo the decision (Requirement 11.9), so it runs in its own block.
    begin
      insert into public.odometer_readings (workshop_id, vehicle_id, reading_km, read_at, source, confirmed_by)
      values (v_reply.workshop_id, v_vehicle_id, p_mileage_km, v_reply.created_at, 'customer_reply', auth.uid());
      update public.vehicles set current_mileage = p_mileage_km, mileage_updated_at = v_reply.created_at
       where id = v_vehicle_id and workshop_id = v_reply.workshop_id
         and (current_mileage is null or p_mileage_km > current_mileage);
      v_mileage := 'saved';
    exception
      when sqlstate 'P0001' then
        get stacked diagnostics v_detail = pg_exception_detail;
        v_mileage := 'refused:' || sqlerrm;
        if v_detail ~ '^[0-9]+$' then v_prev_km := v_detail::integer; end if;
      when check_violation  then v_mileage := 'refused:reading_out_of_range';
    end;
  end if;

  return jsonb_build_object('mileage', v_mileage, 'previous_reading_km', v_prev_km);
end;
$$;
revoke all on function public.confirm_reply(uuid, text, integer) from public;
grant execute on function public.confirm_reply(uuid, text, integer) to authenticated;
```

### Migration 5: `reset_demo_workshop_sample_replies.sql`

`create or replace function public.reset_demo_workshop()` with the same signature, owner, definer
setting, `search_path` and revokes as the latest version
(`20261215153507_reset_demo_workshop_recent_readings.sql`). The full replaced body is shown with
the migration for your approval. It is that file's body plus these three changes:

1. `delete from public.ai_usage where workshop_id = …` next to each existing `customer_replies`
   delete, for the Demo_Workshop and for any other workshop the Demo_User owns. Without it the
   foreign key would block deleting those workshops. The customer, consent, vehicle and reading
   deletes already cover `stop` withdrawals, replies and void columns.
2. Seven sample replies, inserted after the reminders. They use fixed ids (`d8…`) and the existing
   demo reminders:

| Reminder (existing) | Text (fictional) | AI category, confidence | Staff decision |
|---|---|---|---|
| `d7…10` (Contacted) | "Una don call me three times and nobody still tell me wetin cause the noise for my car. I no happy at all." | unhappy, 0.94, call-back flagged | not yet confirmed |
| `d7…10` | "Oga, I don see your message. Car dey 167k now. I fit come Saturday morning." | book, 0.91, mileage 167,000 | not yet confirmed |
| `d7…11` (Booked) | "Good morning. Please can we move my booking to next week? The car is at 289,400 km." | reschedule, 0.90, mileage 289,400 | not yet confirmed |
| `d7…12` (Lost) | "Please stop sending me these messages. Abeg remove my number from your list." | stop, 0.97 | not yet confirmed |
| `d7…04` (earlier cycle) | "Thank you. I will bring the car on Monday for the service." | book, 0.93 | book (agreed) |
| `d7…09` (earlier cycle) | "Thanks for the reminder." | other, 0.88 | other (agreed) |
| `d7…06` (earlier cycle) | "Ok noted. I go see." | book, 0.52 ("AI isn't sure") | other (staff changed it) |

   Stored AI fields use `ai_model = 'sample-seed'`, `ai_prompt_version = 'sample'`, no latency and
   `reviewed_by = 'system'` where confirmed. Showing them makes no model call and uses none of the cap.
   Three confirmed replies, two agreed, give "AI agreed with staff 67% — 2 of 3 replies". The Lost
   row for `d7…13` ("No response") deliberately gets no reply, so Spec 4a's demo spread is unchanged.
3. No change to `seed-demo-workshop.sql` itself beyond what the function already mirrors. The sample
   mileages (167,000 and 289,400) are above each car's last reading, so confirming them passes the
   plausibility check.

### Resulting `customer_replies` shape

| Column | Written by | Notes |
|---|---|---|
| `id`, `workshop_id`, `reminder_id` | staff insert | `reminder_id` is the Lead_Reminder, which ties the reply to its Due_Cycle |
| `reply_text`, `capture_method` | staff insert only | never updated |
| `created_at`, `captured_by` | database defaults | |
| `ai_category`, `ai_confidence`, `ai_key_words`, `ai_extracted_mileage`, `ai_model`, `ai_prompt_version`, `ai_latency_ms` | `record_ai_result` only | written once |
| `final_category`, `reviewed_by`, `reviewed_at` | `confirm_reply` | locked after the first write |
| `needs_callback` | `record_ai_result` (unhappy), `confirm_reply` (unhappy), staff "Call done" | |

## Error Handling

| Situation | What staff see | What the system does |
|---|---|---|
| Empty or over-long reply | "Paste or type the customer's reply first." or "This reply is too long. Keep the customer's main message, up to 1,000 characters." | No insert, no call |
| Offline | Controls disabled, "You're offline." | Nothing sent |
| Reply stored, `/api` unreachable | "We couldn't reach the AI. Please choose what the customer meant." and the Manual_Picker | Reply kept |
| `unavailable` (model error, timeout, bad answer) | "The AI couldn't read this reply. Please choose what the customer meant." | Call counted, no AI fields written |
| `cap_reached` | "Today's AI limit has been reached. Please choose what the customer meant." | Reply kept, no call |
| `ai_not_configured` | Same message as `unavailable` | Server logs a configuration error with no reply text |
| Decision cannot be saved | "We couldn't save your choice. Nothing has changed. Please try again." | Whole `confirm_reply` rolled back |
| Reading refused (`reading_lower_than_previous`, `reading_rate_implausible`, `reading_out_of_range`) | For example "This mileage is lower than the last reading of 52,400 km. Check the figure, or ask an owner or manager to correct the earlier reading." and "Your choice was saved. Only the mileage was not." | Decision and its other effects stay |
| Reply already confirmed (a second tap or another phone) | "This reply was already sorted." and the row reloads | `reply_already_confirmed` |
| Void with a bad reason | "Write a short reason, between 3 and 200 characters." | No update |
| Void by a non-manager (should never show) | "Only an owner or manager can void a reading." | Refused by RLS |

Raw error text, stack traces and model output never reach the screen or the logs.

## Testing Strategy

Property tests use `fast-check` (already a dev dependency) with at least 100 runs, one test per
property below, tagged `Feature: reply-capture-ai, Property N`. The rest are example, integration or
smoke tests, run on the Local_Stack first (`npm test`). Model calls in tests always go through a
fake `converse`. A real call happens only in task 1's one-off check and in the opt-in accuracy
command.

| Area | Test type |
|---|---|
| Pure rules (validation, masking, mileage forms, request shape, output validation, profile check, cap model, suggestion rule, agreement figure, plausibility, voided-reading exclusion, void reason) | Property tests, Properties 1 to 12 |
| `sortReply` flow: order of steps, one call, no retry, 10 second timeout, no log of reply text, cap and profile refusals | Example tests with fake clients |
| Database rules: grants, locked fields, `record_ai_result` once, `claim_ai_call` with parallel calls and agreement with `createCapModel`, `confirm_reply` effects and rollback, `stop` on several channel and purpose combinations, plausibility against `checkReading`, void by role, audit rows, reset with replies present | Integration tests on the Local_Stack |
| RLS: another workshop and a mechanic see and change nothing | Integration tests |
| Screens: Reply_Box, Why_Panel (preselect rule, "AI isn't sure", icons plus labels, 48px choices), Manual_Picker, chips, health figure, reading history and void sheet, offline, escaping of AI text | Render tests in the existing `pit-wall-render` style, plus a manual check in a browser at 360px, 200% zoom, Daylight and Night |
| Reply_Test_Set | Data checks (counts, no brands, no phone numbers) in the default run. Accuracy against the real model only through the opt-in command, never in `npm test`. |
| Share (last checkpoint) | Render test of the handler and screen, and a manual check on a real Android phone against the preview URL |
| Smoke after deploy | Integration shows only the pinned profile; one fictional reply sorts on preview; the landing line changes |

**Existing tests that must change, each only after you approve it** (Requirement 16.9). The list comes
from searching the tests for the affected tables, and the exact set is confirmed when the migrations
are applied locally:

- `tests/migration-0005.test.ts` and `tests/migration-0005.properties.test.ts` (`customer_replies` grants and policies change).
- `tests/migration-0007.test.ts`, if it holds an `AUDITED` table list (gains `customer_replies` and the void trigger on `odometer_readings`).
- `tests/reset-demo-workshop.test.ts`, `tests/seed-data.test.ts`, `tests/pit-wall-demo.test.ts` (sample replies, `ai_usage` delete).
- `tests/cross-workshop-references.properties.test.ts`, which inserts `staff` readings with generated kilometres as a signed-in user. The new plausibility trigger can refuse a lower or very large figure, so its generator needs limits, or its writes use `service_role`.
- `tests/cross-cutting.properties.test.ts` and `tests/migration-0003.test.ts`, which also insert `staff` readings as users. They use rising values, so they may pass unchanged.
- `tests/landing.test.ts` (final checkpoint only).

## Correctness Properties

*A property is a rule that must hold for all valid inputs. Each property below has one property test.*

### Property 1: Reply input validation

*For any* string, `validateReplyInput` accepts it exactly when it holds at least one non-space
character and is at most 1,000 characters long. When it accepts, the returned text equals the input.
When it refuses, the reason is `empty` or `too_long`, and no model call is made for it.

**Validates: Requirements 1.3, 1.4, 1.6, 2.6, 2.7, 6.6**

### Property 2: Model answer validation

*For any* raw answer string and any reply text, `parseModelAnswer` never throws. It either rejects,
or returns a result in which `category` is one of the five values, `confidence` is from 0 to 1,
`key_words` has at most 5 entries that each appear in the reply without regard to letter case, and
`mileage_km` is `null` or a whole number from 1 to 1,500,000 written in the reply. *For any* answer
built from valid parts, it is accepted and returns the same parts. *For any* answer with a wrong key
set, extra text or one invalid field, the whole answer is rejected.

**Validates: Requirements 4.1, 4.3, 5.8, 6.7, 6.8, 6.9, 6.10, 6.11, 6.12**

### Property 3: Mileage written forms round trip

*For any* whole figure from 1 to 1,500,000 written in plain, comma-grouped, space-grouped or "k" form
inside surrounding text, `figuresIn` returns that figure. *For any* figure not written in the text,
`acceptMileage` rejects it.

**Validates: Requirements 4.2, 4.3, 13.11**

### Property 4: Masking removes phone-like text and nothing else

*For any* text built from non-numeric words and mileage figures in any written form, `maskPhoneLike`
returns it unchanged. *For any* phone-like sequence under the rule (10 or more digits, or starting
with `+` or `0` with at least 7 digits, with the separator rules above) placed in any text, the
masked text holds none of its digits, and the text around it is unchanged.

**Validates: Requirements 5.6, 5.7, 5.15, 5.16, 13.13, 13.23, 13.24**

### Property 5: Request shape

*For any* reply text and any valid profile id, `buildConverseInput` returns a request whose `system`
text equals `INSTRUCTIONS` exactly, whose user message holds exactly one opening and one closing
`<customer_reply>` delimiter (even when the reply contains delimiter-like text in any case or
spacing), and which has no tool configuration, `maxTokens` equal to 200, and no field that holds
anything but the instructions and the reply.

**Validates: Requirements 5.5, 6.1, 6.2, 6.3, 6.4, 6.5, 13.12**

### Property 6: Model profile check

*For any* identifier string, `isEuNovaProfile` is true only for a system EU geo profile of an Amazon
Nova model (the `eu.amazon.nova-` prefix with a valid model name and version). It is false for every
`global.` id, every bare model id, every other Region prefix, every non-Nova model and every string
that merely contains that prefix.

**Validates: Requirements 5.2, 5.3, 13.10**

### Property 7: Daily cap

*For any* cap from 1 to 400 and *for any* sequence of attempts across workshops and instants, the
number of allowed calls for one workshop on one Lagos day equals the smaller of the cap and the
attempts made. It never exceeds the cap, every allowed attempt counts whether or not the call later
fails, one workshop's attempts never change another's count, and the first attempt after Lagos
midnight is allowed again.

**Validates: Requirements 10.1, 10.2, 10.4, 10.7, 10.12, 10.13, 13.8, 13.9**

### Property 8: Suggestion rule

*For any* confidence from 0 to 1 and any category, `suggestedCategory` returns that category exactly
when the confidence is at least 0.6, and returns nothing otherwise. The "AI isn't sure" state holds
exactly when it returns nothing.

**Validates: Requirements 7.3, 7.4, 13.20**

### Property 9: AI agreement figure

*For any* list of replies, `aiAgreement` counts only replies that have both an AI category and a
staff category, reports `agreed ÷ compared` rounded to a whole number, equals a straightforward
reference calculation, and reports `not_enough` whenever fewer than 3 replies are compared.

**Validates: Requirements 9.6, 9.7, 9.8, 9.11, 13.14**

### Property 10: Reading plausibility

*For any* new reading and any history of readings, some of them voided, `checkReading` refuses it
exactly when it is not a whole number from 0 to 1,500,000, or is lower than the latest active
reading, or implies more than 1,000 km a day from it (a gap under one day counts as one day).
Voided readings never influence the answer. The Local_Stack's trigger gives the same answer on a
generated sample.

**Validates: Requirements 11.5, 11.6, 11.7, 11.10, 13.15**

### Property 11: Voided readings change nothing downstream

*For any* reading history and any subset of it marked voided, the km/day result and the mileage
accuracy figure computed through `activeReadings` equal the results computed from the history
without those readings.

**Validates: Requirements 12.13, 12.14**

### Property 12: Void reason rule

*For any* string, `validateVoidReason` accepts it exactly when its trimmed length is from 3 to 200
characters.

**Validates: Requirements 12.3**

## Coverage of the requirements

| Requirement | Where it is met |
|---|---|
| 1 Paste | `ReplySheet`, `replyInput.ts`, Property 1 |
| 2 Share | Android Share checkpoint, Property 1 |
| 3 Storing | Migration 1, `captureReply`, integration tests |
| 4 Mileage in a reply | `mileageFromReply.ts`, `WhyPanel`, Properties 2 and 3 |
| 5 Sorting with Nova | `server/`, `modelProfile.ts`, `maskPhoneLike.ts`, Properties 4 and 6 |
| 6 Injection guard | `replyGuard.ts`, Properties 2 and 5 |
| 7 Why panel | `WhyPanel`, `replyUi.ts`, Property 8 |
| 8 Confirm and actions | Migration 4, `ReplySheet`, integration tests |
| 9 Logging and agreement | Migrations 1 and 2, `aiAgreement.ts`, Property 9 |
| 10 Caps | Migration 2, `aiCap.ts`, Property 7 |
| 11 Reply readings and plausibility | Migrations 3 and 4, `readings.ts`, Property 10 |
| 12 Voiding | Migration 3, `ReadingHistory`, Lambda filter, Properties 11 and 12 |
| 13 Test set and tests | `tests/reply-test-set.ts`, the opt-in accuracy command, all properties |
| 14 Demo samples | Migration 5 |
| 15 Roles, privacy, accessibility | RLS (unchanged), render tests, manual browser check |
| 16 Delivery rules | Task order, approvals, landing-line task at the end |

## Points for your review

1. **Packages and deploy path** (Build and deploy impact above): approve the four packages by name, and note that deploy moves from uploading `dist` to uploading the adapter's `.amplify` folder. Whether the Basic plan serves this compute is confirmed in task 2, before any deploy.
2. **Requirement 5.15 wording (approved and applied):** the masking rule joins digit groups across a space only when each group has 4 or fewer digits. Without that limit, "148000 08012345678" would be masked as one number and the mileage lost.
3. **Model choice:** Nova Lite by default, with a Micro comparison in the opt-in run.
4. **Known limit (accepted by the user on 16 Dec 2026, to be written in the decision log):** a reading's `error_pct` is written once and never changes. If an earlier reading is voided later, the `error_pct` of the next reading, which was measured against it, stays in the accuracy figure. Only the voided reading's own `error_pct` is excluded, as Requirement 12.14 says. Removing the other one would need a new link between the two readings.
5. **Existing tests:** the list above. The plausibility trigger is the one most likely to touch an existing test.
6. **Reply history on screen:** a row shows its newest reply only. Older replies stay stored.
7. **Scale:** the Pit Wall already reads all of a workshop's replies on load. That is fine at demo size, and a per-cycle query is the later fix.

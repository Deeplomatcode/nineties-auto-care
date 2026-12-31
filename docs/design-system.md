# Nineties Auto Care — Design System

Every screen follows this file. If a screen needs something not covered here, ask before inventing it.

## 1. Principles

- **Concept: "Pit Wall".** The home screen is a ranked work queue, like a race timing tower: the most urgent car is at the top, each row has one plain-English reason and one clear action.

- **Motorsport-inspired, never motorsport-branded.** Borrow the grammar (rank, delta, status colour, pit board), never the assets: no F1 or team logos, fonts, liveries, driver names or circuit shapes. Describe it as "motorsport-inspired", never "F1 for workshops".

- **Plain language first.** Clear Nigerian English. Every racing term is a small eyebrow label; the plain-English label beside it is at least as large and always visible.

- **Built for the workshop floor.** One hand, bright sunlight, a screen protector, a weak network. Big text, big targets, one obvious next action.

- **Quiet by default, loud when it matters.** Overdue takes the top of the list in red; everything else stays calm.

## 2. Vocabulary

| Racing term (eyebrow) | Plain-English label (always shown) | Where |
|---|---|---|
| Pit Wall | Today's reminders | Home screen title |
| Grid | All active vehicles | List header |
| P1, P2, P3 | Priority 1, 2, 3 | Row rank |
| Red flag | Overdue | Status chip, filter |
| Box, box | Bring customer in now | Primary action on an overdue row |
| Pit window | Due soon | Status chip, filter |
| Out lap | Contacted | Status after sending |
| In pit | Booked | Status after booking |
| Retired | No response / lost | Collapsed filter |
| Finish rate | Return rate | Workshop Health strip |
| Strategy accuracy | Mileage estimate accuracy | Workshop Health strip |
| Race control | Manager alerts | Top summary strip |
| Formation lap | Getting started | Empty state, onboarding |
| Pit board | Message preview | Send confirmation sheet |

Never use: DRS, ERS, undercut, overcut, scrub, marbles, parc fermé, or any team name.

## 3. Status → data mapping

| Status | Colour token | Icon | Comes from |
|---|---|---|---|
| Overdue | --status-overdue | flag | due date or estimated mileage passed, not yet contacted |
| Due now / due soon | --status-due | clock | reminder lead point 0 / 7–30 days |
| Contacted | --status-contacted | paper plane | reminders.status = sent |
| Booked | --status-booked | check | reminders.status = booked; show the day from reminders.booked_for (e.g. "Booked Thursday") |
| Lost | --status-lost | dash | calculated: no reply 7 days after the 0-day reminder, or "Mark lost" (sets reminders.outcome = not_returned) |
| Return rate | — | — | reminders.outcome |
| Mileage accuracy | — | — | odometer_readings.error_pct (median, last 30 days) |

Every status always shows icon + text label + position. Never colour alone.

## 4. Design tokens

```css
:root {
  --color-bg: #F3F1EB; --color-surface: #FFFFFF; --color-surface-alt: #E8E5DD;
  --color-ink: #12161C; --color-muted: #4F5866;
  --color-brand: #D71920; --color-on-brand: #FFFFFF;
  --color-volt: #C6F000; --color-on-volt: #12161C;
  --color-night-bg: #0B0E12; --color-night-surface: #151A21;
  --color-night-ink: #F5F7FA; --color-night-muted: #A7B0BE;
  --status-overdue: #C8102E; --status-due: #A34A00; --status-booked: #0B6E4F;
  --status-contacted: #1D4ED8; --status-lost: #5B6472; --status-on: #FFFFFF;
  --status-overdue-text: var(--status-overdue); --status-due-text: var(--status-due);
  --font-display: "Barlow Condensed", "Arial Narrow", sans-serif;
  --font-body: "Archivo", system-ui, sans-serif;
  --font-data: "JetBrains Mono", ui-monospace, monospace;
  --text-display: 2rem; --text-h1: 1.75rem; --text-h2: 1.375rem;
  --text-body: 1rem; --text-small: 0.875rem; --text-micro: 0.75rem;
  --space-1: 4px; --space-2: 8px; --space-3: 12px; --space-4: 16px;
  --space-5: 20px; --space-6: 24px; --space-8: 32px; --space-10: 40px;
  --radius-sm: 4px; --radius-md: 8px; --radius-lg: 12px; --radius-pill: 999px;
  --shadow-sheet: 0 -8px 24px rgb(18 22 28 / 0.16);
  --border-hairline: 1px solid #D8D3C7; --border-night: 1px solid #2A313B;
  --motion-tap: 120ms; --motion-enter: 180ms; --motion-count: 240ms; --motion-max: 300ms;
  --ease-race: cubic-bezier(0.2, 0.8, 0.2, 1);
}
[data-theme="night"] {
  --color-bg: var(--color-night-bg); --color-surface: var(--color-night-surface);
  --color-surface-alt: #1D242D; --color-ink: var(--color-night-ink);
  --color-muted: var(--color-night-muted); --border-hairline: var(--border-night);
  --status-overdue-text: #F14F69; --status-due-text: #E06600;
}
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { animation-duration: 0.01ms !important; animation-iteration-count: 1 !important;
    transition-duration: 0.01ms !important; scroll-behavior: auto !important; }
}
```

`--status-overdue-text` and `--status-due-text` are for status-coloured text only; they are the same colour as the status tokens in Daylight and a lighter value in Night so text keeps at least 4.5:1 on the Night backgrounds. Fills keep `--status-overdue` and `--status-due` with `--status-on` text in both themes.

- **Themes:** Daylight is the default. A visible Daylight/Night toggle in the header; don't rely only on the system setting.

- **Fonts** (all SIL Open Font License, self-hosted, only these weights): Barlow Condensed 700 (display and big numbers), Archivo 400/600 (UI and body), JetBrains Mono 500/700 (mileage, dates, deltas).

- **Type rules:** body 16px minimum; critical labels 18px; never Barlow Condensed below 16px.

- **Surfaces:** borders, not shadows, for cards. Shadow only on bottom sheets.

## 5. Components

- **Header (56px):** workshop name, date, Daylight/Night toggle, settings. A thin brand-red line under it is the only decoration.

- **Race Control strip:** "N cars need action today" as the hero number, plus filter chips: All, Overdue, Due soon, Contacted, Booked, Lost.

- **Reminder row (min 88px):** 4px status bar on the left, rank, customer name, vehicle and mileage, a plain-English reason, a signed delta ("−12 days", "+9 days"), and two 48px actions. Lead with customer and car, not the plate. Tap expands in place.

- **Send button:** a plain text button, "Send on WhatsApp", with our own neutral chat-bubble icon. **Never the WhatsApp logo or anything that looks like it** (no green phone bubble). It opens a bottom sheet with the message preview and a "Send on WhatsApp" button that opens a click-to-chat (wa.me) link.

- **Book action:** an outlined button that opens a date and time picker with 48px targets. Saves to reminders.booked_for and status = booked.

- **Mark lost:** a button, with a second tap to confirm. No swipe gestures, no snooze.

- **Workshop Health strip:** three labelled numbers: Return rate, Mileage estimate accuracy and AI agreed with staff. In this build all are all-time figures with no trend arrows, so the strip makes no claim about change over time, and the wording is "came back for a service", never "won back". Tap shows a one-line definition; for AI agreed with staff it reads "Of the replies the AI sorted, how often staff chose the same category." It shows as, for example, "67% — 2 of 3 replies", and as "Not enough replies yet" when fewer than 3 replies count. In the demo, a note reads "Figures from fictional demo data". No decorative gauges.

- **Add vehicle:** a full-width bottom button, not a floating button.

- **Offline:** an amber banner "Offline — showing last saved data". (A full offline queue is a later decision.)

- **Icons:** 24px stroke icons, 2px stroke (Lucide, ISC licence). No brand logos of any kind.

## 6. QR passport page (public)

- **Feel:** a race-car spec sheet meets a stamped service book.

- **Header:** the workshop's name and the Daylight/Night toggle. The page asks search engines not to index it and sends no referrer.

- **Hero:** "Next service due", with the due date, the due mileage, or both (labelled "By date" and "By mileage" when both show), and an interval bar labelled "N% of interval", or "Overdue by N days" once the interval has passed. The due state is a word with an icon, never colour alone: "On schedule", "Due soon" (from 80% of the interval) or "Overdue" (more than the whole interval).

- **Vehicle spec:** make, model, year, fuel type and masked plate only. The plate shows `*` for every character except the last three. Next to it sits one generic car drawing (saloon, SUV, pickup or hatchback, taken from the vehicle's body type; a saloon when none is set). The four drawings are made for this project, use design-system colour tokens only, carry no badge, logo or lettering, and weigh under 40 KB together.

- **History:** the heading is "Service history", with the line "Completed records are locked. Any correction is added as a new, dated entry." Completed services come newest first. Each entry shows the plain-English service type, the date and the mileage with a middle dot between them ("19 Nov 2026 · 95,200 km"), a record reference, and a "Recorded by [workshop]" stamp drawn in CSS/SVG. The stamp says only that the workshop recorded the entry, and makes no other claim about it. No technician name.

- **Record reference:** "Record" followed by eight upper-case hexadecimal characters, `upper(left(md5(id::text), 8))` of the service record's id. It is the same every time for one record, differs between records, and reveals nothing about the id. It lets a reader quote one entry when reporting a mistake.

- **"Corrected on [date]":** an entry that replaces an earlier record shows this line, with the date only. The reason, who corrected it and the kind of correction are never on the public page. A withdrawn record is not shown at all.

- **Stamp motion:** each stamp presses in once on load (scale 1.04 to 1 over the tap time of Section 7), each one 40ms after the one before it (the delay stops growing after the fifth stamp). Nothing loops. Under reduced motion the stamps do not animate.

- **"Contact workshop" button:** a click-to-chat link to the **workshop's** number only. Each entry also has a "Report an error" link that opens a ready-written message to the workshop quoting the record reference. When the workshop has no WhatsApp number, the page says so and shows no buttons.

- **Never shown:** owner name, phone, email, address, VIN, full plate, prices, technician, notes or internal codes.

- **Footer:** "This passport shows the workshop's own records only. No owner contact details or prices are published." and "Last updated [date]".

- **Invalid link:** a link that was re-issued, switched off or mistyped shows "This passport link is no longer valid" and "Please ask the workshop for the current QR code." No vehicle detail appears.

- **Image:** generic SVG vehicle drawings, never a real car photo or brand shape. The page's critical assets (HTML, CSS, one car drawing, fonts excluded) stay under 100KB.

- **QR sticker (staff side, vehicle screen):** the QR code is drawn as one SVG path in two fixed colours, `--color-on-brand` (paper) and `--color-on-volt` (ink), in Daylight and in Night, so it scans in both. The printed sticker holds only the QR code, "Scan for service history" and the masked plate. Owners, managers and service advisers see this panel; mechanics do not.

## 7. Motion

- One entrance on first load: rows snap in 40ms apart, under 300ms in total.

- Tap 120ms, row reorder 180ms, number count-up 240ms. Nothing loops.

- Under reduced motion: instant changes, opacity fades only.

## 8. Accessibility and performance

- WCAG 2.1 AA contrast (4.5:1 text; every token pair above passes). 48×48px targets.

- Visible focus ring: 3px --color-volt outline with a 2px dark offset.

- Semantic HTML (main, nav, ul, button, a). Announce reorders and status changes with aria-live="polite".

- Works at 200% text zoom without sideways scrolling.

- Target first meaningful paint under 2.5s on throttled 3G. Inline critical CSS. No heavy component library, no WebGL, no video.

## 9. Words to use

"Today's reminders", "Send on WhatsApp", "Bring customer in now", "Booked", "No response", "Mark lost", "Add mileage reading", "Set up your workshop". Calm, respectful wording about customers ("needs a call", never "lost cause").

## 10. Public landing page and demo

- **Route:** `/`. Public, no sign-in, built for a judge or a workshop owner seeing the product for the first time.

- **Problem line:** one sentence under the hero, stating the problem in plain Nigerian English (for example: "Customers forget their service and come back late. Nineties Auto Care helps your staff remind them on time."). No racing term here — the landing page opens in plain language before any vocabulary from Section 2 is introduced.

- **Hero preview card:** beside the headline and problem line, a mini, non-interactive Pit Wall card: 4 sample rows, ranked P1–P4, each with its status colour bar (Section 3) and a plain-English reason, exactly like a real reminder row (Section 5) but smaller and inert — no tap targets, no live data, nothing it links to. It is the first thing a visitor sees of the actual product, before they read a single word of vocabulary.

- **Two small previews:** directly under the two buttons, in the text column. (a) A mini service-passport card built from the real passport components (next service due, "Service history", one locked record "Recorded by Demo Workshop"). (b) A plain chat bubble with the reminder text, built by the same function the Pit Wall uses, and a "Send on WhatsApp" label styled as a button (not a control, hidden from assistive technology). Both are static and use fictional demo data: no network call, no WhatsApp or other third-party logo, no name, phone number or cost. The passport stamp's press-in motion is switched off here so the hero card stays the one motion.

- **Six-step loop:** a numbered strip of the six steps from the product's closed loop (Remind → Reply → AI understands → Action → Customer returns (or not) → Sharper dates, meaning each new mileage reading sharpens the next due date), each step a short label and one line of plain-English explanation. No step is a racing term.

- **Before/after table:** two columns, "Without Nineties Auto Care" and "With Nineties Auto Care", each row a plain-English contrast (for example: "Reminders depend on memory" vs. "Your staff get a list of who to remind, by date or mileage"). Same card border style as the rest of the app (`--border-hairline`), not a marketing-site gradient. No tilt or other motion on these cards — the hero preview card (above) is the landing page's one motion moment, not this table.

- **"Built on AWS" strip:** a plain text line, for example "Built on AWS Amplify, with Amazon Bedrock for AI reply sorting." **Text only, no AWS or partner logos**, consistent with Section 1's no-borrowed-assets rule.

- **Buttons:** two primary actions, same button styling as the rest of the app (no gradients, no shadow beyond `--shadow-sheet` where a sheet opens):
  - **"Try the live demo"** — opens the dashboard signed in as a demo account.
  - **"Scan a sample passport"** — opens a real passport page (Section 6) directly, no camera needed on desktop. It is loaded from the database like any other passport: the demo vehicle "Orbit Crossover Two" (made-up make and model), whose link never changes and cannot be re-issued. The Demo banner shows on it, and it is restored every night with the rest of the Demo Workshop.

- **Demo banner:** shown across every screen reached from "Try the live demo", including the sample passport: "Demo: fictional data, resets every night." A calm, neutral strip: `background: var(--color-ink); color: var(--color-bg);` — the two tokens swap together under `[data-theme="night"]`, so the banner stays dark-on-light in Daylight and light-on-dark in Night, always readable, never a fixed colour that could wash out in either theme. Never the amber of the offline banner in Section 5, so the two are never mistaken for each other: amber only ever means a connection problem, never means "this is a demo".

- **Footer:** a "Privacy notice" link, a "Source code (GitHub)" link, and the line "Made for Lagos workshops. Designed for any workshop. Made for the AWS Amplify Your Ideas Competition."

- **Motion:** the only motion on the landing page is on the hero preview card, applied once on hover/focus, not looping: a slight 3D tilt that straightens out on interaction, as if the card is being picked up and squared to the viewer.
  ```css
  .landing-hero-card {
    perspective: 800px;
  }
  .landing-hero-card__inner {
    transition: transform var(--motion-enter) var(--ease-race);
    transform: rotateY(-6deg) rotate(-1deg);
  }
  .landing-hero-card:hover .landing-hero-card__inner,
  .landing-hero-card:focus-within .landing-hero-card__inner {
    transform: rotateY(0deg) rotate(0deg);
  }
  @media (prefers-reduced-motion: reduce) {
    .landing-hero-card__inner {
      transform: none;
      transition: none;
    }
  }
  ```
  This sits alongside, and is covered by, the global reduced-motion block in Section 4: under reduced motion the card sits flat from the start, with no tilt and no straightening transition.

# Follow-ups

1. The vehicle's "Next due" badge does not refresh after a void until the page reloads. This is on the customer detail screen. Calling `load()` remounts the list and loses the announcement.
2. `src/db.types.ts` lacks the `odometer_readings` void columns (`voided_at`, `voided_by`, `void_reason`), so `src/readings.ts` casts rows. Regenerate or update the types.
3. Android Share (task 33, and task 34's phone test) is deferred until after the competition submission, owner decision 22 Dec 2026. Replies are pasted in today. The manifest, share screen and icons are not built. README "Honest limits" lists it as not built.

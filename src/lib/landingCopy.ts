// Landing page text, in one plain module (no React) so the build can put it in index.html
// (vite.config.ts) and Landing.tsx can render the same words. Wording follows the app: staff send
// the reminders, and the AI categories match src/lib/replyUi.ts.
export const HEADLINE = "Customers don't leave. They forget."
export const PROBLEM_LINE = 'Customers forget their service and come back late. Nineties Auto Care helps your staff remind them on time.'
/** One plain line under the problem line: why on-time servicing matters, for drivers and for the workshop. */
export const SAFETY_LINE = 'Regular servicing keeps cars safer on the road, and workshops keep the customers they already have.'
export const META_DESCRIPTION =
  'Customers forget their car service and come back late. Nineties Auto Care helps your staff send reminders on time and sorts the replies.'
export const STEPS: { label: string; text: string }[] = [
  { label: 'Remind', text: 'Your staff send a reminder before the service is due, by date or by mileage.' },
  { label: 'Reply', text: 'The customer answers in their own words.' },
  { label: 'AI understands', text: 'The reply is sorted: book, another day, not happy, stop, something else.' },
  { label: 'Action', text: 'Your team sees what to do next and does it.' },
  { label: 'Customer returns (or not)', text: 'You record whether the customer came back.' },
  { label: 'Sharper dates', text: 'Each new mileage reading sharpens the next due date.' },
]

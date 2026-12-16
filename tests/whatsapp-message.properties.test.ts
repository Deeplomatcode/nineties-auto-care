// Spec 4a task 5.1: Properties 6, 7 and 8, plus fixed examples, for src/lib/whatsappMessage.ts.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fc from 'fast-check'
import { buildReminderMessage, buildWaMeUrl, firstName, MILEAGE_SENTENCE, type MessageInput } from '../src/lib/whatsappMessage.ts'
import { formatDisplayDate, formatWholeNumber } from '../src/lib/display.ts'

const NUM_RUNS = Number(process.env.PBT_NUM_RUNS ?? 100)
const word = fc.stringMatching(/^[A-Z][a-z]{1,9}$/)
const inputArb = fc.record({
  customerName: fc.tuple(word, fc.option(word, { nil: null })).map(([a, b]) => (b ? `${a} ${b}` : a)),
  workshopName: fc.tuple(word, word).map(([a, b]) => `${a} ${b} Workshop`),
  vehicleLabel: fc.constantFrom('Saloon', 'SUV', 'Hatchback', 'Pickup', 'Bus'),
  plate: fc.stringMatching(/^DEM\d{3}[A-Z]{2}$/),
  serviceType: fc.constantFrom('Oil and filter change', 'Full service', 'Tyre rotation', 'Brake pads replacement'),
  trigger: fc.constantFrom<'date' | 'mileage'>('date', 'mileage'),
  dueDate: fc.date({ min: new Date('2025-01-01'), max: new Date('2028-12-31'), noInvalidDate: true }).map((d) => d.toISOString().slice(0, 10)),
  dueMileage: fc.integer({ min: 1000, max: 500_000 }),
  overdue: fc.boolean(),
}) as fc.Arbitrary<MessageInput>

test('Property 6: the message names the customer, workshop, vehicle, plate, service and due point, and ends with the mileage sentence', () => {
  fc.assert(
    fc.property(inputArb, (i) => {
      const m = buildReminderMessage(i)
      const service = i.serviceType[0].toLowerCase() + i.serviceType.slice(1)
      const date = formatDisplayDate(i.dueDate)
      const km = `${formatWholeNumber(i.dueMileage!)} km`
      return m.startsWith(`Hello ${firstName(i.customerName)}, this is ${i.workshopName}.`)
        && m.includes(`${i.vehicleLabel} (${i.plate})`)
        && m.includes(service)
        && (i.trigger === 'date' ? m.includes(date) && !m.includes(km) : m.includes(km) && !m.includes(date))
        && m.includes('overdue') === i.overdue
        && m.endsWith(MILEAGE_SENTENCE)
    }),
    { numRuns: NUM_RUNS },
  )
})

test('Property 7: extra fields (cost, note, technician, another customer) never reach the message', () => {
  fc.assert(
    // Costs from 1,000,001 up cannot collide with a due mileage (≤ 500,000 here) or a date's digits.
    fc.property(inputArb, fc.integer({ min: 1_000_001, max: 99_999_999 }), word, word, (i, cost, note, other) => {
      const tainted = { ...i, total_cost: cost, notes: `Secret ${note}`, technician: `Tech ${note}`, otherCustomer: `Zz${other}` }
      const m = buildReminderMessage(tainted as unknown as MessageInput)
      return !m.includes(String(cost)) && !m.includes(formatWholeNumber(cost)) && !m.includes(`Secret ${note}`) && !m.includes(`Tech ${note}`) && !m.includes(`Zz${other}`)
    }),
    { numRuns: NUM_RUNS },
  )
})

test('Property 8: the wa.me URL carries the digits without "+" and the exact message; a non-E.164 number throws', () => {
  fc.assert(
    fc.property(fc.stringMatching(/^\+[1-9]\d{7,14}$/), fc.string({ maxLength: 400 }), (num, msg) => {
      const url = buildWaMeUrl(num, msg)
      const u = new URL(url)
      return url.startsWith(`https://wa.me/${num.slice(1)}?text=`) && !url.includes('+')
        && u.searchParams.get('text') === msg
        && decodeURIComponent(url.split('?text=')[1]) === msg
    }),
    { numRuns: NUM_RUNS },
  )
  fc.assert(
    fc.property(fc.string({ maxLength: 20 }).filter((s) => !/^\+[1-9]\d{7,14}$/.test(s)), (bad) => {
      try { buildWaMeUrl(bad, 'hi'); return false } catch { return true }
    }),
    { numRuns: NUM_RUNS },
  )
})

const base: MessageInput = {
  customerName: 'Adeola Fagbenle', workshopName: 'Demo Workshop', vehicleLabel: 'Saloon', plate: 'DEM101AA',
  serviceType: 'Oil and filter change', trigger: 'date', dueDate: '2026-12-18', dueMileage: 61000, overdue: false,
}

test('examples: the four message cases in design.md', () => {
  assert.equal(buildReminderMessage(base),
    "Hello Adeola, this is Demo Workshop. Your Saloon (DEM101AA) is due for its oil and filter change on 18 Dec 2026. Reply to book a day and time that suits you. Reply with your current mileage and we'll keep your reminders accurate.")
  assert.equal(buildReminderMessage({ ...base, trigger: 'mileage' }),
    "Hello Adeola, this is Demo Workshop. Your Saloon (DEM101AA) is due for its oil and filter change at about 61,000 km. Reply to book a day and time that suits you. Reply with your current mileage and we'll keep your reminders accurate.")
  assert.match(buildReminderMessage({ ...base, overdue: true, dueDate: '2026-11-16' }),
    /Your Saloon \(DEM101AA\) was due for its oil and filter change on 16 Nov 2026 and is now overdue\./)
  assert.match(buildReminderMessage({ ...base, overdue: true, trigger: 'mileage' }),
    /was due for its oil and filter change at about 61,000 km and is now overdue\./)
})

test('examples: a one-word name, a missing model, and no due figure', () => {
  assert.match(buildReminderMessage({ ...base, customerName: 'Tunde' }), /^Hello Tunde, this is Demo Workshop\./)
  assert.match(buildReminderMessage({ ...base, vehicleLabel: '' }), /Your car \(DEM101AA\) is due for its/)
  assert.match(buildReminderMessage({ ...base, trigger: null }), /Your Saloon \(DEM101AA\) is due for its oil and filter change\. Reply/)
  assert.equal(buildWaMeUrl('+2348000000101', 'Hi'), 'https://wa.me/2348000000101?text=Hi')
})

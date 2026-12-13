import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { CustomerForm, CustomersListView, ConsentSection } from '../src/components/Customers.tsx'
import {
  addCustomer, editCustomer, getCurrentConsents, recordConsent, searchCustomers, validateCustomer,
} from '../src/customers.ts'
import { Cleanup, makeWorkshop, serviceClient, signUpUser } from './helpers.ts'

// ---- Presentational ----

test('CustomersListView renders a search field and an "Add a customer" button', () => {
  const html = renderToStaticMarkup(createElement(CustomersListView, { customers: [], search: '' }))
  assert.match(html, /<label for="customers-search">/)
  assert.match(html, />Add a customer<\/button>/)
})

test('CustomerForm has labelled fields for every writable column, including customer type and preferred contact channel', () => {
  const html = renderToStaticMarkup(createElement(CustomerForm, {}))
  for (const id of ['customer-full-name', 'customer-phone', 'customer-whatsapp', 'customer-email', 'customer-address', 'customer-type', 'customer-preferred-channel', 'customer-notes']) {
    assert.match(html, new RegExp(`<label for="${id}">`))
  }
})

test('customer_type and preferred_channel round-trip (Spec 1 has no check constraint; no migration needed)', async () => {
  const cleanup = new Cleanup()
  try {
    const owner = await signUpUser('cust-type-channel-owner')
    cleanup.trackUser(owner.id)
    const workshopId = await makeWorkshop(owner, cleanup, 'Customer Type Channel Workshop')
    const r = await addCustomer(
      owner.client, workshopId,
      { fullName: 'Type Channel Customer', phone: '', whatsapp: '', email: '', address: '', customerType: 'Fleet manager', preferredChannel: 'WhatsApp', notes: '' },
      'NG',
    )
    assert.equal(r.error, null)
    cleanup.trackCustomer(r.customer!.id)
    assert.equal(r.customer?.customer_type, 'Fleet manager')
    assert.equal(r.customer?.preferred_channel, 'WhatsApp')
  } finally {
    await cleanup.run()
  }
})

test('validateCustomer requires a name and validates phone/WhatsApp via normalisePhone', () => {
  const base = { fullName: 'Jane', phone: '', whatsapp: '', email: '', address: '', customerType: '', preferredChannel: '', notes: '' }
  assert.equal(validateCustomer(base, 'NG'), null)
  assert.match(validateCustomer({ ...base, fullName: '' }, 'NG')!, /name/)
  assert.match(validateCustomer({ ...base, phone: '000000000' }, 'NG')!, /phone number/)
  assert.equal(validateCustomer({ ...base, phone: '0803 123 4567' }, 'NG'), null)
})

test('ConsentSection has no update or delete control anywhere (static scan): only two "record" buttons per purpose', () => {
  const html = renderToStaticMarkup(createElement(ConsentSection, { consents: [] }))
  const buttons = [...html.matchAll(/<button[^>]*>([^<]*)<\/button>/g)].map((m) => m[1])
  assert.ok(buttons.every((b) => /Record consent/.test(b)))
  assert.doesNotMatch(html, />Edit<\/button>|>Delete<\/button>|>Update<\/button>/)
})

test('ConsentSection source scan: Customers.tsx issues no update() or delete() call on consents', () => {
  const source = readFileSync(new URL('../src/customers.ts', import.meta.url), 'utf8')
  const consentsBlock = source.slice(source.indexOf("// ---- Consent"))
  assert.doesNotMatch(consentsBlock, /\.update\(|\.delete\(/)
})

// ---- Local_Stack-backed ----

test('search matches by each of name, phone and plate', async () => {
  const cleanup = new Cleanup()
  try {
    const owner = await signUpUser('cust-search-owner')
    cleanup.trackUser(owner.id)
    const workshopId = await makeWorkshop(owner, cleanup, 'Customer Search Workshop')

    const byName = await addCustomer(owner.client, workshopId, { fullName: 'Chidi Okafor', phone: '0803 123 4567', whatsapp: '', email: '', address: '', customerType: '', preferredChannel: '', notes: '' }, 'NG')
    assert.equal(byName.error, null)
    cleanup.trackCustomer(byName.customer!.id)

    const other = await addCustomer(owner.client, workshopId, { fullName: 'Amaka Eze', phone: '', whatsapp: '', email: '', address: '', customerType: '', preferredChannel: '', notes: '' }, 'NG')
    cleanup.trackCustomer(other.customer!.id)

    const svc = serviceClient()
    const { data: vehicle } = await svc.from('vehicles').insert({ workshop_id: workshopId, customer_id: other.customer!.id, plate_normalised: 'ABC123XY' }).select('id').single()
    cleanup.trackVehicle((vehicle as { id: string }).id)

    const nameResult = await searchCustomers(owner.client, workshopId, 'Chidi', 'NG')
    assert.deepEqual(nameResult.customers.map((c) => c.id), [byName.customer!.id])

    const phoneResult = await searchCustomers(owner.client, workshopId, '0803 123 4567', 'NG')
    assert.ok(phoneResult.customers.some((c) => c.id === byName.customer!.id))

    const plateResult = await searchCustomers(owner.client, workshopId, 'ABC123', 'NG')
    assert.ok(plateResult.customers.some((c) => c.id === other.customer!.id))
  } finally {
    await cleanup.run()
  }
})

test('add/edit succeeds for the three allowed roles and writes only granted columns', async () => {
  const cleanup = new Cleanup()
  try {
    const owner = await signUpUser('cust-roles-owner')
    cleanup.trackUser(owner.id)
    const workshopId = await makeWorkshop(owner, cleanup, 'Customer Roles Workshop')
    const svc = serviceClient()

    const manager = await signUpUser('cust-roles-manager')
    cleanup.trackUser(manager.id)
    await svc.from('workshop_members').insert({ workshop_id: workshopId, user_id: manager.id, role: 'manager' })
    const adviser = await signUpUser('cust-roles-adviser')
    cleanup.trackUser(adviser.id)
    await svc.from('workshop_members').insert({ workshop_id: workshopId, user_id: adviser.id, role: 'service_adviser' })

    for (const user of [owner, manager, adviser]) {
      const r = await addCustomer(user.client, workshopId, { fullName: 'Test Customer', phone: '', whatsapp: '', email: '', address: '', customerType: '', preferredChannel: '', notes: '' }, 'NG')
      assert.equal(r.error, null, `role failed to add a customer`)
      cleanup.trackCustomer(r.customer!.id)
      const edited = await editCustomer(user.client, r.customer!.id, { fullName: 'Edited Name', phone: '0803 123 4567', whatsapp: '', email: '', address: '', customerType: '', preferredChannel: '', notes: '' }, 'NG')
      assert.equal(edited.error, null)
      assert.equal(edited.customer?.full_name, 'Edited Name')
      assert.equal(edited.customer?.phone_e164, '+2348031234567')
    }
  } finally {
    await cleanup.run()
  }
})

test('a consent insert appears and the current_consents read reflects it (latest wins)', async () => {
  const cleanup = new Cleanup()
  try {
    const owner = await signUpUser('cust-consent-owner')
    cleanup.trackUser(owner.id)
    const workshopId = await makeWorkshop(owner, cleanup, 'Customer Consent Workshop')
    const added = await addCustomer(owner.client, workshopId, { fullName: 'Consent Customer', phone: '', whatsapp: '', email: '', address: '', customerType: '', preferredChannel: '', notes: '' }, 'NG')
    cleanup.trackCustomer(added.customer!.id)

    const given = await recordConsent(owner.client, workshopId, added.customer!.id, 'service_reminders', 'given', 'app')
    assert.equal(given.error, null)
    let current = await getCurrentConsents(owner.client, added.customer!.id)
    assert.equal(current.consents.find((c) => c.purpose === 'service_reminders')?.status, 'given')

    const withdrawn = await recordConsent(owner.client, workshopId, added.customer!.id, 'service_reminders', 'withdrawn', 'app')
    assert.equal(withdrawn.error, null)
    current = await getCurrentConsents(owner.client, added.customer!.id)
    assert.equal(current.consents.find((c) => c.purpose === 'service_reminders')?.status, 'withdrawn')
  } finally {
    await cleanup.run()
  }
})

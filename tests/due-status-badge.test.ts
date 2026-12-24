import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { DueStatusBadge } from '../src/components/DueStatusBadge.tsx'
import { VehiclesListView } from '../src/components/Vehicles.tsx'
import { MechanicView } from '../src/components/MechanicView.tsx'

const TODAY = new Date('2026-12-13')

test('DueStatusBadge shows icon + text label + reason (never colour alone), using the design-system status tokens', () => {
  const overdue = renderToStaticMarkup(
    createElement(DueStatusBadge, { due: { nextDueDate: '2026-12-01', nextDueMileage: null, currentMileage: null }, today: TODAY }),
  )
  assert.match(overdue, /<svg/) // icon
  assert.match(overdue, />Overdue</) // text label
  assert.match(overdue, />Overdue by 12 days</) // reason
  assert.match(overdue, /color:var\(--status-overdue-text\)|color: var\(--status-overdue-text\)/)

  const dueSoon = renderToStaticMarkup(
    createElement(DueStatusBadge, { due: { nextDueDate: '2026-12-20', nextDueMileage: null, currentMileage: null }, today: TODAY }),
  )
  assert.match(dueSoon, />Due soon</)
  assert.match(dueSoon, /color:var\(--status-due-text\)|color: var\(--status-due-text\)/)

  const ok = renderToStaticMarkup(
    createElement(DueStatusBadge, { due: { nextDueDate: '2027-06-01', nextDueMileage: null, currentMileage: null }, today: TODAY }),
  )
  assert.match(ok, />OK</)
  assert.match(ok, /color:var\(--status-booked\)|color: var\(--status-booked\)/)
  assert.doesNotMatch(ok, /class="due-status-badge__reason"/) // OK has no reason text
})

test('the Bola case: DEM103BB-shaped data (date ~60 days out, current_mileage == next_due_mileage) renders "Due now by mileage"', () => {
  const html = renderToStaticMarkup(
    createElement(DueStatusBadge, { due: { nextDueDate: '2027-02-11', nextDueMileage: 149500, currentMileage: 149500 }, today: TODAY }),
  )
  assert.match(html, />Overdue</)
  assert.match(html, />Due now by mileage</)
})

test('the Bola case renders on the customer page (VehiclesListView -> ServiceHistory -> DueStatusBadge)', () => {
  const vehicles = [{ id: 'bola', customer_id: 'c1', make: 'Demo', model: 'Saloon', plate_normalised: 'DEM103BB', vehicle_use: 'ride_hailing', current_mileage: 149500 }]
  const historyByVehicle = {
    bola: [{ id: 'r1', service_type: 'Tyre rotation', last_service_date: '2026-11-13', last_service_mileage: 146500, next_due_date: '2027-02-11', next_due_mileage: 149500, status: 'completed' }],
  }
  const html = renderToStaticMarkup(createElement(VehiclesListView, { vehicles, historyByVehicle }))
  assert.match(html, /DEM103BB/)
  assert.match(html, />Due now by mileage</)
})

test('the Bola case renders in Mechanic_View once the vehicle is selected', () => {
  const vehicles = [{ id: 'bola', make: 'Demo', model: 'Saloon', year: 2015, plate_normalised: 'DEM103BB', current_mileage: 149500, vehicle_use: 'ride_hailing' }]
  const records = [{ id: 'r1', vehicle_id: 'bola', last_service_date: '2026-11-13', next_due_date: '2027-02-11', next_due_mileage: 149500, status: 'completed', service_type: 'Tyre rotation' }]
  const html = renderToStaticMarkup(createElement(MechanicView, { vehicles, selectedVehicleId: 'bola', records }))
  assert.match(html, />Due now by mileage</)
})

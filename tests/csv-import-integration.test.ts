// Task 19.1: imports the Sample_CSV end to end against the Local_Stack as a real signed-in
// service_adviser; asserts the expected imported/skipped/error counts, that the deliberate
// duplicate is flagged (not merged) and only on its later occurrence, and that "Skip" leaves no
// new row while "Add to row N's customer" leaves the existing record unchanged. Cleans up every
// row and user created, by key, pass or fail.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parseCsv, rowsToRecords } from '../src/lib/parseCsv.ts'
import { validateRow, type NormalisedRow } from '../src/lib/validateRow.ts'
import { findDuplicate, type InFileRow, type Match } from '../src/lib/findDuplicate.ts'
import { fetchExistingRecords, importOneRow, summariseOutcomes, type ImportRowOutcome, type RowResolution } from '../src/importRows.ts'
import { Cleanup, makeWorkshop, serviceClient, signUpUser } from './helpers.ts'

const FIXED_TODAY = new Date('2025-12-01T00:00:00Z')

test('importing the Sample_CSV: counts, duplicate flagged only on its later row and not merged, Skip and Add to row N\u2019s customer behave correctly', async () => {
  const cleanup = new Cleanup()
  const svc = serviceClient()
  try {
    const adviser = await signUpUser('csv-import-adviser')
    cleanup.trackUser(adviser.id)
    const workshopId = await makeWorkshop(adviser, cleanup, 'CSV Import Workshop')

    const text = readFileSync(new URL('../docs/samples/sample-import.csv', import.meta.url), 'utf8')
    const parsed = parseCsv(text)
    assert.equal(parsed.rows.length, 30, 'Sample_CSV must have exactly 30 data rows')

    const records = rowsToRecords(parsed)
    const results = records.map((r) => validateRow(r, FIXED_TODAY))

    const errorCount = results.filter((r) => !r.ok).length
    assert.ok(errorCount >= 1, 'Sample_CSV must include at least one deliberate validation error')

    const { existing, error: fetchError } = await fetchExistingRecords(adviser.client, workshopId)
    assert.equal(fetchError, null)

    // Walk the file top to bottom, exactly as ImportScreen does: each row is checked only
    // against earlier rows already seen, so the first occurrence of a shared phone/plate/VIN is
    // never itself flagged.
    const seen: InFileRow[] = []
    const matches = new Map<number, Match | null>()
    results.forEach((result, i) => {
      if (!result.ok) return
      matches.set(i, findDuplicate(result.row, existing, seen, 'NG'))
      seen.push({ rowNumber: i + 1, row: result.row })
    })

    const flaggedRows = [...matches.entries()].filter(([, m]) => m !== null)
    assert.ok(flaggedRows.length >= 1, 'Sample_CSV must include at least one deliberate duplicate')
    assert.ok(flaggedRows.every(([, m]) => m!.side === 'file'), 'the in-file duplicate must be flagged against the earlier file row, not auto-merged')
    assert.ok(flaggedRows.every(([, m]) => m!.fileRowNumber !== null && m!.fileRowNumber < 22), 'the flagged row must name an earlier row number')

    // The earlier occurrence of every flagged pair must itself be unflagged (Checkpoint G
    // Chrome-check fix): it is never the later side of its own match.
    const earlierRowNumbers = new Set(flaggedRows.map(([, m]) => m!.fileRowNumber))
    for (const rowNumber of earlierRowNumbers) {
      assert.equal(matches.get(rowNumber - 1), null, `row ${rowNumber} (the earlier occurrence) must not itself be flagged`)
    }

    // Resolve: every flagged (later) row is skipped; every earlier/unflagged row imports normally.
    const skippedIndices = new Set(flaggedRows.map(([i]) => i))
    const outcomes: ImportRowOutcome[] = []
    const createdByRow = new Map<number, { customerId: string; vehicleId: string }>()

    for (const [i, result] of results.entries()) {
      if (!result.ok) {
        outcomes.push({ kind: 'failed', reason: result.errors.map((e) => e.message).join(' ') })
        continue
      }
      const resolution: RowResolution = skippedIndices.has(i) ? 'skip' : 'none'
      const outcome = await importOneRow(adviser.client, workshopId, result.row, resolution, null, null)
      outcomes.push(outcome)
      if (outcome.kind === 'imported' || outcome.kind === 'imported-service-error') {
        createdByRow.set(i + 1, { customerId: outcome.customerId, vehicleId: outcome.vehicleId })
        cleanup.trackCustomer(outcome.customerId)
        cleanup.trackVehicle(outcome.vehicleId)
      }
    }
    // record_service writes its own service_records rows, which Cleanup must remove before the
    // vehicles they reference (service_records_vehicle_fk).
    const createdVehicleIds = [...createdByRow.values()].map((c) => c.vehicleId)
    if (createdVehicleIds.length > 0) {
      const { data: createdRecords } = await svc.from('service_records').select('id').in('vehicle_id', createdVehicleIds)
      for (const r of createdRecords ?? []) cleanup.trackServiceRecord((r as { id: string }).id)
    }

    const counts = summariseOutcomes(outcomes)
    assert.equal(counts.failed, errorCount, 'every row with a validation error is reported as failed')
    assert.equal(counts.skipped, skippedIndices.size, 'the later occurrence of the flagged duplicate was resolved as Skip')
    assert.equal(counts.imported + counts.importedServiceError, 30 - errorCount - skippedIndices.size)

    // Skip leaves no new row for that CSV_Row: Ngozi Eze's second (duplicate) row has plate
    // DEM 021 AU, which must not exist, even though her first row's own vehicle was imported.
    const { data: skippedVehicle } = await svc.from('vehicles').select('id').eq('workshop_id', workshopId).eq('plate_normalised', 'DEM021AU').maybeSingle()
    assert.equal(skippedVehicle, null, 'a Skipped duplicate row must not create a new vehicle')

    // "Add to row N's customer": re-run the flagged (later) row with resolution "link" against
    // the id its earlier row's own import already produced, the same lookup ImportScreen makes
    // from createdByRow; the existing customer row must be unchanged (full_name/phone identical)
    // and no second customer created.
    const [dupIndex, dupMatch] = flaggedRows[0]
    assert.equal(dupMatch!.side, 'file')
    const dupRow = (results[dupIndex] as { ok: true; row: NormalisedRow }).row
    const earlier = createdByRow.get(dupMatch!.fileRowNumber!)
    assert.ok(earlier, "the earlier row's own import must have produced a customer id to link to")

    const { data: beforeLink } = await svc.from('customers').select('id, full_name, phone_e164').eq('id', earlier!.customerId).single()

    const linkOutcome = await importOneRow(adviser.client, workshopId, dupRow, 'link', earlier!.customerId, null)
    assert.equal(linkOutcome.kind === 'imported' || linkOutcome.kind === 'imported-service-error', true)
    if (linkOutcome.kind === 'imported' || linkOutcome.kind === 'imported-service-error') {
      cleanup.trackVehicle(linkOutcome.vehicleId)
      const { data: linkedRecords } = await svc.from('service_records').select('id').eq('vehicle_id', linkOutcome.vehicleId)
      for (const r of linkedRecords ?? []) cleanup.trackServiceRecord((r as { id: string }).id)
    }

    const { data: afterLink, error: afterLinkError } = await svc.from('customers').select('id, full_name, phone_e164').eq('id', earlier!.customerId).single()
    assert.equal(afterLinkError, null)
    assert.deepEqual(afterLink, beforeLink, "Add to row N's customer must leave the existing customer row unchanged")

    const { data: allWithPhone } = await svc.from('customers').select('id').eq('workshop_id', workshopId).eq('phone_e164', dupRow.phone)
    assert.equal((allWithPhone ?? []).length, 1, "Add to row N's customer must not create a second customer for the same phone")
  } finally {
    await cleanup.run()
  }
})

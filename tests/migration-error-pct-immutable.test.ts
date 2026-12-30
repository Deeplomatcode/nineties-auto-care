// Spec 3 task 2.2: catalog facts for the error_pct immutability trigger. Also pins the rest of
// odometer_readings' catalog shape so any accidental change by this migration shows up.
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { localQuery } from './helpers.ts'
describe('error_pct immutability trigger: catalog', () => {
  it('trigger function exists in private with search_path = ""', () => {
    const rows = localQuery(
      `select p.proconfig::text as config from pg_proc p
       where p.pronamespace = 'private'::regnamespace and p.proname = 'block_error_pct_change'`,
    )
    assert.equal(rows.length, 1)
    assert.match(rows[0].config ?? '', /search_path=\\?"\\?"/)
  })
  it('trigger is BEFORE UPDATE, FOR EACH ROW, on odometer_readings', () => {
    const rows = localQuery(
      `select pg_get_triggerdef(oid) as def from pg_trigger
       where tgrelid = 'public.odometer_readings'::regclass and tgname = 'odometer_readings_block_error_pct_change'`,
    )
    assert.equal(rows.length, 1)
    assert.match(rows[0].def ?? '', /BEFORE UPDATE ON public\.odometer_readings FOR EACH ROW EXECUTE FUNCTION private\.block_error_pct_change\(\)/)
  })
  it('odometer_readings has exactly the expected non-internal triggers (Spec 4b migration 3 adds four)', () => {
    const rows = localQuery(
      `select tgname from pg_trigger where tgrelid = 'public.odometer_readings'::regclass and not tgisinternal order by 1`,
    )
    assert.deepEqual(rows.map((r) => r.tgname), [
      'odometer_readings_after_void', 'odometer_readings_block_error_pct_change', 'odometer_readings_block_workshop_id_change',
      'odometer_readings_check_plausible', 'odometer_readings_check_void', 'odometer_readings_void_audit',
    ])
  })
  it('columns, policies, indexes and grants on odometer_readings are unchanged', () => {
    const cols = localQuery(
      `select column_name, data_type, is_nullable from information_schema.columns
       where table_schema = 'public' and table_name = 'odometer_readings' order by ordinal_position`,
    )
    assert.deepEqual(
      cols.map((c) => `${c.column_name}:${c.data_type}:${c.is_nullable}`),
      [
        'id:uuid:NO', 'workshop_id:uuid:NO', 'vehicle_id:uuid:NO', 'reading_km:integer:NO',
        'read_at:timestamp with time zone:NO', 'source:text:YES', 'confirmed_by:text:NO',
        'estimate_at_time:numeric:YES', 'error_pct:numeric:YES',
        'voided_at:timestamp with time zone:YES', 'voided_by:text:YES', 'void_reason:text:YES',
      ],
    )
    const pol = localQuery(`select policyname, cmd from pg_policies where tablename = 'odometer_readings' order by 1`)
    assert.deepEqual(pol.map((p) => `${p.policyname}:${p.cmd}`), [
      'odometer_insert_all_roles:INSERT', 'odometer_select_all_roles:SELECT', 'odometer_void_management:UPDATE',
    ])
    const idx = localQuery(`select indexname from pg_indexes where schemaname = 'public' and tablename = 'odometer_readings' order by 1`)
    assert.deepEqual(idx.map((i) => i.indexname), ['odometer_readings_pkey', 'odometer_readings_workshop_vehicle_idx'])
    const grants = localQuery(
      `select grantee, privilege_type from information_schema.role_table_grants
       where table_schema = 'public' and table_name = 'odometer_readings' and grantee in ('authenticated', 'anon') order by 1, 2`,
    )
    assert.deepEqual(grants.map((g) => `${g.grantee}:${g.privilege_type}`), ['authenticated:INSERT', 'authenticated:SELECT'])
  })
})

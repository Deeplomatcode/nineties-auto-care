// Spec 3 task 2.1: catalog facts for the reset_demo_workshop() migration.
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { localQuery } from './helpers.ts'
describe('reset_demo_workshop(): catalog', () => {
  it('exists in public, is SECURITY DEFINER, and has search_path = ""', () => {
    const rows = localQuery(
      `select p.prosecdef::text as secdef, p.proconfig::text as config
       from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'reset_demo_workshop'`,
    )
    assert.equal(rows.length, 1, 'exactly one reset_demo_workshop() should exist')
    assert.equal(rows[0].secdef, 'true')
    assert.match(rows[0].config ?? '', /search_path=\\?"\\?"/)
  })
  it('no EXECUTE for public, authenticated or anon', () => {
    const rows = localQuery(
      `select grantee from information_schema.routine_privileges
       where routine_schema = 'public' and routine_name = 'reset_demo_workshop' and privilege_type = 'EXECUTE'`,
    )
    const grantees = rows.map((r) => r.grantee as string)
    for (const role of ['PUBLIC', 'public', 'authenticated', 'anon']) {
      assert.equal(grantees.includes(role), false, `${role} must not have EXECUTE`)
    }
    const direct = localQuery(
      `select has_function_privilege('authenticated', 'public.reset_demo_workshop()', 'EXECUTE')::text as a,
              has_function_privilege('anon', 'public.reset_demo_workshop()', 'EXECUTE')::text as n`,
    )
    assert.equal(direct[0].a, 'false')
    assert.equal(direct[0].n, 'false')
  })
  it('only the owner and service_role (which bypasses grants) can execute it', () => {
    const rows = localQuery(
      `select distinct grantee from information_schema.routine_privileges
       where routine_schema = 'public' and routine_name = 'reset_demo_workshop' and privilege_type = 'EXECUTE'
         and grantee <> pg_get_userbyid((select proowner from pg_proc where proname = 'reset_demo_workshop' and pronamespace = 'public'::regnamespace))`,
    )
    const others = rows.map((r) => r.grantee as string).filter((g) => g !== 'service_role')
    assert.deepEqual(others, [])
  })
})

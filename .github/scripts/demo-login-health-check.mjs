// Demo-login health check (Spec 3, Requirement 11): signs in as the demo user, then signs out.
// Never logs the password, or any full error object (some SDK error shapes echo request details);
// only an error's code or status.
import { createClient } from '@aws-amplifygen3/backend-client-js'
const client = createClient(process.env.BACKEND_URL, process.env.PUBLISHABLE_KEY)
const { error: signInError } = await client.auth.signIn.email({
  email: 'demo@example.com',
  password: process.env.DEMO_PASSWORD,
})
if (signInError) {
  console.error('❌ Demo sign-in failed:', signInError.code ?? signInError.status ?? 'unknown error')
  process.exit(1)
}
console.log('✅ Demo sign-in works')
const { error: signOutError } = await client.auth.signOut()
if (signOutError) {
  // The sign-in already succeeded (the real check this step exists for); a sign-out failure is
  // logged but does not fail the workflow — it would otherwise alert on a session cleanup
  // problem as if the demo itself were broken, which it is not.
  console.warn('⚠ Sign-out after the successful check did not complete cleanly:', signOutError.code ?? 'unknown error')
}

// Sign-in, sign-out and session reading. Pure functions over a client so they can be tested
// against the local stack without a browser. The client itself is created in ./backend.ts.
import type { createClient } from '@aws-amplifygen3/backend-client-js'

export type AuthClient = Pick<ReturnType<typeof createClient>, 'auth'>

/** How long sign-in waits before giving up (Checkpoint I's Chrome-check fix: a deployed build
 * pointed at an unreachable backend hung "Starting the demo..."/"Signing in..." forever, with
 * no feedback at all). Both the demo button and a normal sign-in go through signInWithEmail, so
 * one timeout here covers both. */
export const SIGN_IN_TIMEOUT_MS = 15_000

/** Races `promise` against a timeout, clearing the timer either way so it never fires after the
 * promise already settled (a dangling timer would otherwise outlive this call). */
function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('TIMEOUT')), ms)
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

export interface SessionUser {
  id: string
  email?: string
  name?: string
}

interface AuthErrorLike {
  code?: string
  status?: number
  message?: string
}

/** Turns an SDK error into a plain, specific sentence. Never shows raw codes or stack traces. */
export function friendlyAuthError(error: AuthErrorLike | null | undefined): string {
  if (!error) return ''
  if (error.status === 0) return "We can't reach the server. Check your network and try again."
  switch (error.code) {
    case 'INVALID_EMAIL_OR_PASSWORD':
      return 'That email or password is not correct. Check both and try again.'
    case 'EMAIL_NOT_VERIFIED':
      return 'Please verify your email first. Open the link we sent you, then sign in.'
  }
  if (error.status === 429) return 'Too many tries. Please wait a minute and try again.'
  if (error.status && error.status >= 500) return 'Something went wrong on our side. Please try again in a moment.'
  return 'We could not sign you in. Please try again.'
}

/** Returns a message if the form values are not usable, otherwise null. Runs before any network call. */
export function validateSignIn(email: string, password: string): string | null {
  if (!email.trim()) return 'Enter your email address.'
  if (!/^\S+@\S+\.\S+$/.test(email.trim())) return 'Enter a valid email address, like name@example.com.'
  if (!password) return 'Enter your password.'
  return null
}

export async function signInWithEmail(
  client: AuthClient,
  email: string,
  password: string,
): Promise<{ user: SessionUser | null; error: string | null }> {
  const invalid = validateSignIn(email, password)
  if (invalid) return { user: null, error: invalid }
  let data: Awaited<ReturnType<AuthClient['auth']['signIn']['email']>>['data']
  let error: Awaited<ReturnType<AuthClient['auth']['signIn']['email']>>['error']
  try {
    ;({ data, error } = await withTimeout(
      client.auth.signIn.email({ email: email.trim(), password }),
      SIGN_IN_TIMEOUT_MS,
    ))
  } catch {
    return { user: null, error: "We couldn't reach the server. Check your connection and try again." }
  }
  if (error) return { user: null, error: friendlyAuthError(error as AuthErrorLike) }
  const u = data?.user
  if (!u) return { user: null, error: 'We could not sign you in. Please try again.' }
  return { user: { id: u.id, email: u.email, name: u.name }, error: null }
}

export async function signOutUser(client: AuthClient): Promise<{ error: string | null }> {
  const { error } = await client.auth.signOut()
  if (error) return { error: "We couldn't sign you out. Please try again." }
  return { error: null }
}

/** Reads the current session (null when signed out or the server can't be reached). */
export async function getCurrentUser(client: AuthClient): Promise<SessionUser | null> {
  const { data } = await client.auth.getSession()
  const u = data?.session?.user
  return u ? { id: u.id, email: u.email, name: u.name } : null
}

// ---- Account settings: change password and change email ----

export const MIN_PASSWORD_LENGTH = 8

/** Specific, plain messages for the settings forms. Never shows raw codes or stack traces. */
export function friendlySettingsError(error: AuthErrorLike | null | undefined, what: 'password' | 'email'): string {
  if (!error) return ''
  if (error.status === 0) return "We can't reach the server. Check your network and try again."
  if (error.status === 429) return 'Too many tries. Please wait a minute and try again.'
  if (error.status && error.status >= 500) return 'Something went wrong on our side. Please try again in a moment.'
  if (error.status === 401) return 'Your sign-in has expired. Please sign in again.'
  switch (error.code) {
    case 'INVALID_PASSWORD':
      return 'Your current password is not correct. Check it and try again.'
    case 'PASSWORD_TOO_SHORT':
      return `Your new password is too short. Use at least ${MIN_PASSWORD_LENGTH} characters.`
    case 'PASSWORD_TOO_LONG':
      return 'Your new password is too long. Use a shorter one.'
    case 'USER_ALREADY_EXISTS':
    case 'USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL':
    case 'EMAIL_ALREADY_EXISTS':
      return 'That email address is already used by another account. Try a different one.'
    case 'INVALID_EMAIL':
      return 'Enter a valid email address, like name@example.com.'
  }
  return what === 'password'
    ? 'We could not change your password. Please try again.'
    : 'We could not start the email change. Please try again.'
}

export function validateChangePassword(current: string, next: string, confirm: string): string | null {
  if (!current) return 'Enter your current password.'
  if (!next) return 'Enter a new password.'
  if (next.length < MIN_PASSWORD_LENGTH) return `Your new password must be at least ${MIN_PASSWORD_LENGTH} characters.`
  if (next === current) return 'Your new password must be different from your current one.'
  if (next !== confirm) return 'The two new passwords do not match.'
  return null
}

export async function changePasswordForUser(
  client: AuthClient,
  current: string,
  next: string,
  confirm: string,
): Promise<{ error: string | null }> {
  const invalid = validateChangePassword(current, next, confirm)
  if (invalid) return { error: invalid }
  const { error } = await client.auth.changePassword({ currentPassword: current, newPassword: next })
  return { error: error ? friendlySettingsError(error as AuthErrorLike, 'password') : null }
}

export function validateChangeEmail(newEmail: string, currentEmail?: string): string | null {
  const e = newEmail.trim()
  if (!e) return 'Enter your new email address.'
  if (!/^\S+@\S+\.\S+$/.test(e)) return 'Enter a valid email address, like name@example.com.'
  if (currentEmail && e.toLowerCase() === currentEmail.toLowerCase()) return 'That is already your email address.'
  return null
}

/** Starts the change-email flow. The backend sends a confirmation link; the email changes only after it is used. */
export async function requestEmailChange(
  client: AuthClient,
  newEmail: string,
  currentEmail?: string,
): Promise<{ error: string | null }> {
  const invalid = validateChangeEmail(newEmail, currentEmail)
  if (invalid) return { error: invalid }
  const { error } = await client.auth.changeEmail({ newEmail: newEmail.trim() })
  return { error: error ? friendlySettingsError(error as AuthErrorLike, 'email') : null }
}

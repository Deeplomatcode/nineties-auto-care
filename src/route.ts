// Minimal hash router: the app is a static bundle, so "#/path" needs no server rewrite rules.
export type RouteName =
  | 'landing'
  | 'passport-sample'
  | 'privacy'
  | 'sign-in'
  | 'settings'
  | 'app'
  | 'customers'
  | 'customer-detail'
  | 'mechanic'
  | 'import'
  | 'not-found'

/** Extracts the :id from "/customers/:id" style paths; null if the path has no second segment. */
function secondSegment(path: string): string | null {
  const parts = path.split('/').filter(Boolean)
  return parts.length >= 2 && parts[0] === 'customers' ? parts[1] : null
}

export function resolveRoute(hash: string): RouteName {
  const path = hash.replace(/^#/, '').split('?')[0].replace(/\/+$/, '') || '/'
  switch (path) {
    case '/':
      return 'landing'
    case '/passport-sample':
      return 'passport-sample'
    case '/privacy':
      return 'privacy'
    case '/sign-in':
      return 'sign-in'
    case '/settings':
      return 'settings'
    case '/app':
      return 'app'
    case '/customers':
      return 'customers'
    case '/mechanic':
      return 'mechanic'
    case '/import':
      return 'import'
    default:
      return secondSegment(path) ? 'customer-detail' : 'not-found'
  }
}

/** The :id in "#/customers/:id"; null for every other route. */
export function customerIdFromHash(hash: string): string | null {
  const path = hash.replace(/^#/, '').split('?')[0].replace(/\/+$/, '') || '/'
  return secondSegment(path)
}

/**
 * Routes a signed-out visitor must not see: the signed-in home (#/app), settings (its workshop
 * section is owner/manager only, but the screen itself — change password/email — is already
 * signed-in-only), and every customer/vehicle/service/mechanic screen from Checkpoint E.
 * Public routes (landing, privacy, the sample passport, sign-in itself, not-found) are never
 * guarded.
 */
export function isSignedInOnlyRoute(route: RouteName): boolean {
  return (
    route === 'app' ||
    route === 'settings' ||
    route === 'customers' ||
    route === 'customer-detail' ||
    route === 'mechanic' ||
    route === 'import'
  )
}

/**
 * Spec 4a Requirement 14.1: a mechanic who opens the signed-in home (#/app) is sent to their own
 * screen, so the Pit Wall (customer contact data) is never rendered for them. Null when no
 * redirect applies.
 */
export function roleRedirect(route: RouteName, role: string | null): string | null {
  return route === 'app' && role === 'mechanic' ? '#/mechanic' : null
}

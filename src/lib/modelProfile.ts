// The AI model must be an EU geo inference profile for an Amazon Nova model, never a global one.
// Accepted shape: eu.amazon.nova-<name>-v<n>:<n>, for example eu.amazon.nova-lite-v1:0.

const EU_NOVA_PROFILE = /^eu\.amazon\.nova-[a-z0-9]+(?:-[a-z0-9]+)*-v\d+:\d+$/

export function isEuNovaProfile(id: unknown): boolean {
  return typeof id === 'string' && EU_NOVA_PROFILE.test(id)
}

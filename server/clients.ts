// Builds the two backend clients the sorting flow needs.
//  - userClient: acts as the signed-in user, from the token the browser sent. Row-level security decides
//    what it can read, so it also proves the caller is staff in the reply's workshop.
//  - adminClient: acts as service_role (signed with the server's own credentials, never a key). It is
//    used only for claim_ai_call and record_ai_result.

import { createClient } from '@aws-amplifygen3/backend-client-js'
import { fromNodeProviderChain } from '@aws-sdk/credential-providers'
import type { DbClient } from './sortReply'

export function createUserClientFactory(backendUrl: string, publishableKey: string): (token: string) => DbClient {
  return (token) => createClient(backendUrl, publishableKey, { webTokenProvider: () => token }) as unknown as DbClient
}

export function createAdminClient(backendUrl: string): DbClient {
  return createClient(backendUrl, { awsCredentialsProvider: fromNodeProviderChain() }) as unknown as DbClient
}

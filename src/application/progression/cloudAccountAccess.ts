import type { AccountKind } from './accountKind'
import type { SeasonRehearsal } from './cloudRehearsal'

/** Endpoint clients can check account eligibility without depending on the cloud client itself. */
export interface CloudAccountIdentity {
  readonly userId: string
  readonly accountKind?: AccountKind
  readonly rehearsal?: SeasonRehearsal
  readonly ownerPremium?: true
}

/** Endpoint clients share one authenticated account boundary, never their own token or retry state. */
export type CloudAccountRequest = <T>(path: string, init: RequestInit,
  decode: (response: Response, userId: string) => Promise<T>, signal?: AbortSignal) => Promise<T>

export interface CloudAccountAccess {
  readonly request: CloudAccountRequest
  readonly owner: () => string | undefined
  readonly epoch: () => number
}

export const HTTP_OK = 200
export const HTTP_NO_CONTENT = 204

/** Moderation endpoints in both the marketplace and Cup use the same acknowledgement contract. */
export async function sendCommunityAction(request: CloudAccountRequest, path: string, method: 'POST' | 'DELETE', body?: object): Promise<void> {
  await request(path, { method, ...(body ? {
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  } : {}) }, async response => {
    if (response.status !== HTTP_NO_CONTENT) throw new Error('Invalid community action acknowledgement.')
  })
}

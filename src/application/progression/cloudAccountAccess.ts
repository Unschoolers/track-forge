/** Endpoint clients share one authenticated account boundary, never their own token or retry state. */
export type CloudAccountRequest = <T>(path: string, init: RequestInit,
  decode: (response: Response, userId: string) => Promise<T>, signal?: AbortSignal) => Promise<T>

export interface CloudAccountAccess {
  readonly request: CloudAccountRequest
  readonly owner: () => string | undefined
  readonly epoch: () => number
}

/** Moderation endpoints in both the marketplace and Cup use the same acknowledgement contract. */
export async function sendCommunityAction(request: CloudAccountRequest, path: string, method: 'POST' | 'DELETE', body?: object): Promise<void> {
  await request(path, { method, ...(body ? {
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  } : {}) }, async response => {
    if (response.status !== 204) throw new Error('Invalid community action acknowledgement.')
  })
}

import { object, type PlayerAuthenticationPort } from './cloudProgressWire'

export function emailAuthentication(identity: PlayerAuthenticationPort) {
  const request = identity.requestEmailCode?.bind(identity)
  const verify = identity.verifyEmailCodeCredential?.bind(identity)
  return request && verify ? { request, verify } : undefined
}

// Unverified JWT metadata is only a scheduling hint; the API still verifies the token.
export function credentialExpiry(token: string): number | null {
  try {
    const payload = token.split('.')[1]
    if (!payload) return null
    const value: unknown = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/')))
    if (!object(value) || typeof value.exp !== 'number' || !Number.isSafeInteger(value.exp) || value.exp <= 0 ||
        !Number.isSafeInteger(value.exp * 1000)) return null
    return value.exp * 1000
  } catch {
    // Opaque or malformed credential metadata cannot be used to predict expiry.
    return null
  }
}

/** Credential Manager itself may outlive the boot budget. Ignore late results. */
export function abortableCredential<T>(pending: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return pending
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
    if (signal.aborted) abort()
    void pending.then(value => {
      signal.removeEventListener('abort', abort)
      resolve(value)
    }, error => {
      signal.removeEventListener('abort', abort)
      reject(error)
    })
  })
}


import { isChallengeRoute, readChallengeRejection } from './challengeDeliveryError'
import { readCareerFinishRejection } from './careerFinishRecovery'
import type { CloudHttpError } from './cloudHttp'
import { readRankedProofFailure } from './rankedProofFailure'

const HTTP_FORBIDDEN = 403

export function accountRequestInit(body: unknown) {
  return body === undefined ? { method: 'GET' } :
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
}

export function accountReadRoute(path: string): 'session' | 'inventory' | undefined {
  return path === 'session' || path === 'inventory' ? path : undefined
}

export function requireCloudHttps(baseUrl: string): void {
  const url = new URL(baseUrl)
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname))) {
    throw new Error('Cloud progression requires HTTPS.')
  }
}

/** Opt in to background rewards so older clients never receive unknown season slots. */
export function backgroundCapablePath(path: string): string {
  return `${path}${path.includes('?') ? '&' : '?'}backgrounds=1`
}

export function isLiveEventRoute(path: string): boolean {
  return path === 'events' || path.startsWith('events/')
}

function isRaceProofRoute(path: string): boolean {
  return path === 'ranked/sessions' || path.startsWith('ranked/sessions/') ||
    path === 'ghost-verification/sessions' || path.startsWith('ghost-verification/sessions/')
}

export function preserveProtocolError(path: string): boolean {
  return isRaceProofRoute(path) || path.startsWith('shop/') ||
    ['arcade', 'profile/name/ensure', 'profile/name', 'driver-drift-start', 'driver-drift-finish', 'driver-start', 'driver-finish', 'driver-receipt'].includes(path.split('?')[0] ?? '')
}

async function readLegacyImportRejection(response: Response): Promise<Error | undefined> {
  if (response.status !== HTTP_FORBIDDEN) return undefined
  const failure: unknown = await response.json().catch(() => undefined)
  if (!failure || typeof failure !== 'object' || !('error' in failure) || failure.error !== 'Legacy import is not authorized for this account.') return undefined
  return new Error('Legacy import is not authorized for this account. Refresh after authorization.')
}

export function accountErrorReader(path: string) {
  if (isRaceProofRoute(path)) return readRankedProofFailure
  if (isChallengeRoute(path)) return readChallengeRejection
  if (path === 'driver-finish' || path === 'driver-drift-finish') return readCareerFinishRejection
  return path === 'initialize' ? readLegacyImportRejection : undefined
}

export function accountFailureDetail(error: CloudHttpError): string {
  return error.status !== null ? `HTTP ${error.status}` : error.category === 'timeout' ? 'timeout' : 'network error'
}

export function exposesDomainError(path: string, error: CloudHttpError): boolean {
  return (error.category === 'invalid-payload' || (path === 'initialize' && error.category === 'denied')) && error.cause instanceof Error
}

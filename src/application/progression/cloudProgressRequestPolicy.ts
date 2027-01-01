import type { CloudHttpError } from './cloudHttp'

/** Opt in to background rewards so older clients never receive unknown season slots. */
export function backgroundCapablePath(path: string): string {
  return `${path}${path.includes('?') ? '&' : '?'}backgrounds=1`
}

export function isLiveEventRoute(path: string): boolean {
  return path === 'events' || path.startsWith('events/')
}

export function preserveProtocolError(path: string): boolean {
  return path === 'ranked/sessions' || path.startsWith('ranked/sessions/') || path.startsWith('shop/') ||
    ['arcade', 'profile/name/ensure', 'profile/name', 'driver-drift-start', 'driver-drift-finish', 'driver-start', 'driver-finish', 'driver-receipt'].includes(path.split('?')[0] ?? '')
}

export function accountFailureDetail(error: CloudHttpError): string {
  return error.status !== null ? `HTTP ${error.status}` : error.category === 'timeout' ? 'timeout' : 'network error'
}

export function exposesDomainError(path: string, error: CloudHttpError): boolean {
  return (error.category === 'invalid-payload' || (path === 'initialize' && error.category === 'denied')) && error.cause instanceof Error
}

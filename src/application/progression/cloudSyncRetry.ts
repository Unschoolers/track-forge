import { CloudHttpError } from './cloudHttp'
import { SessionUnavailable } from './deviceSession'

function isRetryableHttpError(error: CloudHttpError, library: boolean): boolean {
  return ['network', 'timeout', 'throttled', 'server'].includes(error.category) ||
    (library && ['conflict', 'not-found'].includes(error.category))
}

function parseRetryAfter(hint: string | null | undefined, now: number): number {
  if (!hint) return NaN
  return /^\d+(?:\.\d+)?$/.test(hint.trim()) ? now + Number(hint) * 1000 : Date.parse(hint)
}

function sessionRetryAt(error: SessionUnavailable, now: number, earliest: number): number | null {
  if (error.status !== null && error.status !== 429 && error.status < 500) return null
  const retry = parseRetryAfter(error.retryAfter, now)
  return Math.max(earliest, Number.isFinite(retry) ? retry : 0)
}

/** A separate sync pass may safely read back before sending durable work again.
 * This policy never retries an arbitrary economy mutation. */
export function syncRetryAt(error: unknown, now: number, attempts: number, library: boolean): number | null {
  if (attempts >= 4) return null
  const earliest = now + 1000 * 2 ** attempts
  let cause: unknown = error
  for (let depth = 0; depth < 5; depth++) {
    if (cause instanceof CloudHttpError) {
      return isRetryableHttpError(cause, library) ? Math.max(earliest, cause.retryAt ?? 0) : null
    }
    if (cause instanceof SessionUnavailable) return sessionRetryAt(cause, now, earliest)
    if (!(cause instanceof Error)) return null
    cause = cause.cause
  }
  return null
}

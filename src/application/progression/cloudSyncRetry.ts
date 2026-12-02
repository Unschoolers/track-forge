import { CloudHttpError } from './cloudHttp'
import { SessionUnavailable } from './deviceSession'

/** A separate sync pass may safely read back before sending durable work again.
 * This policy never retries an arbitrary economy mutation. */
export function syncRetryAt(error: unknown, now: number, attempts: number, library: boolean): number | null {
  if (attempts >= 4) return null
  let cause: unknown = error
  for (let depth = 0; depth < 5; depth++) {
    if (cause instanceof CloudHttpError) {
      if (['network', 'timeout', 'throttled', 'server'].includes(cause.category) ||
          (library && ['conflict', 'not-found'].includes(cause.category))) {
        return Math.max(now + 1000 * 2 ** attempts, cause.retryAt ?? 0)
      }
      return null
    }
    if (cause instanceof SessionUnavailable) {
      if (cause.status !== null && cause.status !== 429 && cause.status < 500) return null
      const hint = cause.retryAfter
      const retry = hint ? (/^\d+(?:\.\d+)?$/.test(hint.trim()) ? now + Number(hint) * 1000 : Date.parse(hint)) : NaN
      return Math.max(now + 1000 * 2 ** attempts, Number.isFinite(retry) ? retry : 0)
    }
    if (!(cause instanceof Error)) return null
    cause = cause.cause
  }
  return null
}

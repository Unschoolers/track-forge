import { recordCosmosRetry } from './cosmosMetrics.js'
import { HTTP_STATUS } from '../http/httpStatus.js'

function status(error: unknown): unknown {
  if (typeof error !== 'object' || error === null) return undefined
  const value = error as { code?: unknown; statusCode?: unknown }
  return value.statusCode ?? value.code
}
function hasStatus(error: unknown, code: number, label: string): boolean {
  const value = status(error)
  return value === code || value === String(code) || value === label
}
export function isNotFoundError(error: unknown): boolean { return hasStatus(error, HTTP_STATUS.notFound, 'NotFound') }
export function isConflictError(error: unknown): boolean { return hasStatus(error, HTTP_STATUS.conflict, 'Conflict') }
export function isPreconditionFailedError(error: unknown): boolean { return hasStatus(error, HTTP_STATUS.preconditionFailed, 'PreconditionFailed') }
const COSMOS_RETRY_ATTEMPTS = 3
const COSMOS_RETRY_BUDGET_MS = 5_000
const COSMOS_RETRY_WITH = 449
const COSMOS_INITIAL_BACKOFF_MS = 200
const COSMOS_BACKOFF_MULTIPLIER = 2
const TRANSIENT_COSMOS_STATUS: readonly number[] = [HTTP_STATUS.requestTimeout, HTTP_STATUS.tooManyRequests, COSMOS_RETRY_WITH, HTTP_STATUS.internalServerError, HTTP_STATUS.serviceUnavailable]

export async function withCosmosRetry<T>(operation: () => Promise<T>): Promise<T> {
  let waited = 0
  for (let attempt = 0; ; attempt++) {
    try { return await operation() } catch (error) {
      if (attempt >= COSMOS_RETRY_ATTEMPTS - 1 || !TRANSIENT_COSMOS_STATUS.includes(Number(status(error)))) throw error
      const retryAfter = (error as { retryAfterInMs?: number }).retryAfterInMs
      const delay = typeof retryAfter === 'number' && Number.isFinite(retryAfter) && retryAfter >= 0 ? retryAfter : COSMOS_INITIAL_BACKOFF_MS * COSMOS_BACKOFF_MULTIPLIER ** attempt
      if (delay > COSMOS_RETRY_BUDGET_MS - waited) throw error
      recordCosmosRetry()
      waited += delay
      await new Promise(resolve => setTimeout(resolve, delay))
    }
  }
}

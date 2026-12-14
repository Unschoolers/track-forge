function status(error: unknown): unknown {
  if (typeof error !== 'object' || error === null) return undefined
  const value = error as { code?: unknown; statusCode?: unknown }
  return value.statusCode ?? value.code
}
export function isNotFoundError(error: unknown): boolean { return [404, '404', 'NotFound'].includes(status(error) as string | number) }
export function isConflictError(error: unknown): boolean { return [409, '409', 'Conflict'].includes(status(error) as string | number) }
export function isPreconditionFailedError(error: unknown): boolean { return [412, '412', 'PreconditionFailed'].includes(status(error) as string | number) }
const COSMOS_RETRY_ATTEMPTS = 3
const COSMOS_RETRY_BUDGET_MS = 5_000
const TRANSIENT_COSMOS_STATUS = [408, 429, 449, 500, 503]

export async function withCosmosRetry<T>(operation: () => Promise<T>): Promise<T> {
  let waited = 0
  for (let attempt = 0; ; attempt++) {
    try { return await operation() } catch (error) {
      if (attempt >= COSMOS_RETRY_ATTEMPTS - 1 || !TRANSIENT_COSMOS_STATUS.includes(Number(status(error)))) throw error
      const retryAfter = (error as { retryAfterInMs?: number }).retryAfterInMs
      const delay = typeof retryAfter === 'number' && Number.isFinite(retryAfter) && retryAfter >= 0 ? retryAfter : 200 * 2 ** attempt
      if (delay > COSMOS_RETRY_BUDGET_MS - waited) throw error
      waited += delay
      await new Promise(resolve => setTimeout(resolve, delay))
    }
  }
}

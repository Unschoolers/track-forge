function status(error: unknown): unknown {
  if (typeof error !== 'object' || error === null) return undefined
  const value = error as { code?: unknown; statusCode?: unknown }
  return value.statusCode ?? value.code
}
export function isNotFoundError(error: unknown): boolean { return [404, '404', 'NotFound'].includes(status(error) as string | number) }
export function isConflictError(error: unknown): boolean { return [409, '409', 'Conflict'].includes(status(error) as string | number) }
export function isPreconditionFailedError(error: unknown): boolean { return [412, '412', 'PreconditionFailed'].includes(status(error) as string | number) }
export async function withCosmosRetry<T>(operation: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try { return await operation() } catch (error) {
      if (attempt >= 2 || ![408, 429, 449, 500, 503].includes(Number(status(error)))) throw error
      const retryAfter = (error as { retryAfterInMs?: number }).retryAfterInMs
      await new Promise(resolve => setTimeout(resolve, typeof retryAfter === 'number' && Number.isFinite(retryAfter) && retryAfter >= 0 ? retryAfter : 200 * 2 ** attempt))
    }
  }
}

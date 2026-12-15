const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
function numeric(value: unknown): number | undefined {
  const n = typeof value === 'string' && /^\d{1,5}$/.test(value) ? Number(value) : value
  return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 && n <= 99999 ? n : undefined
}
export function serviceErrorDetails(error: unknown) {
  const value = error && typeof error === 'object' ? error as Record<string, unknown> : {}
  const activityId = typeof value.activityId === 'string' && uuid.test(value.activityId) ? value.activityId : undefined
  const errorType = ['Error', 'TypeError', 'RangeError', 'SyntaxError', 'ReferenceError', 'ErrorResponse', 'RestError', 'TimeoutError', 'AbortError'].find(name => name === value.name) ?? 'UnknownError'
  return {
    errorType,
    status: numeric(value.statusCode ?? value.code ?? value.status),
    substatus: numeric(value.substatus ?? value.subStatusCode ?? value.subStatus),
    ...(activityId ? { activityId } : {}),
  }
}

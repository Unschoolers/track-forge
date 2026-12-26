const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
function numeric(value: unknown): number | undefined {
  const n = typeof value === 'string' && /^\d{1,5}$/.test(value) ? Number(value) : value
  return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 && n <= 99999 ? n : undefined
}
export function serviceErrorDetails(error: unknown) {
  const value = error && typeof error === 'object' ? error as Record<string, unknown> : {}
  const rawActivityId = value.activityId
  const activityId = typeof rawActivityId === 'string' && uuid.test(rawActivityId) ? rawActivityId : undefined
  const errorType = ['Error', 'TypeError', 'RangeError', 'SyntaxError', 'ReferenceError', 'ErrorResponse', 'RestError', 'TimeoutError', 'AbortError'].find(name => name === value.name) ?? 'UnknownError'
  return {
    errorType,
    status: numeric(value.statusCode) ?? numeric(value.code) ?? numeric(value.status),
    substatus: numeric(value.substatus) ?? numeric(value.subStatusCode) ?? numeric(value.subStatus),
    ...(activityId ? { activityId } : {}),
  }
}

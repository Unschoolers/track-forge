// Diagnostics are returned to the authenticated operator and may appear in
// public CI logs. Never serialize an exception, request, cursor or document.
const safeReasons = new Set([
  'Method not allowed.', 'Browser invocation is not allowed.', 'Invalid migration request.',
  'Invalid migration ID.', 'Migration completed and retired.', 'Unknown database migration.',
  'Request too large.', 'Invalid JSON.', 'Expected an object.', 'Track Forge cloud storage is not configured.',
  'Migration scope changed; rerun the dry run.', 'Account deletion started; rerun the dry run.',
  'Migration plan changed; rerun the dry run.', 'Invalid migration account in discovery.',
  'Invalid migration account.', 'Account deletion is pending; migration refused.',
  'Account exceeds bounded migration scan; use a reviewed large-account migration.',
  'Account changed during dry run.', 'Private migration snapshot changed.',
  'Invalid private sync item.', 'Invalid current sync item.', 'Invalid legacy sync item.',
  'Invalid current sync document.', 'Invalid sync key.', 'Corrupted private migration snapshot.',
  'Migration source changed.', 'Migration destination changed.', 'Cannot generate a verified migration destination.',
  'Migration destination verification failed.', 'Private snapshots changed; synchronize before migration.',
  'Track already retired to another destination.', 'Tracks are not proven duplicates.',
  'Missing private migration ETag.', 'Private migration changed; retry synchronization.',
  'Retired track archive not found.', 'Invalid retired track archive.', 'Retirement archive verification failed.',
  'Invalid track retirement journal.', 'Incompatible track retirement chain.', 'Track retirement cycle.',
  'Invalid cloud scores.', 'Invalid cloud ghost.', 'Could not merge cloud scores.', 'Could not merge cloud ghost.',
  'Received replay changed; migration stopped.', 'Invalid received replay.', 'Invalid received replay key.',
  'Invalid historical duplicate.', 'Archived history changed; source retained.',
  'Historical snapshot changed; source retained.', 'Historical duplicate still exists after deletion.',
])
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
function numeric(value: unknown): number | undefined {
  const n = typeof value === 'string' && /^\d{1,5}$/.test(value) ? Number(value) : value
  return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 && n <= 99999 ? n : undefined
}
function reasonFor(message: string): string {
  if (safeReasons.has(message)) return message
  if (/resources is not iterable|undefined is not iterable|cannot read properties of undefined \(reading 'length'\)/i.test(message)) return 'Unexpected empty or non-iterable SDK result.'
  if (/order.by.*index|index.*order.by|composite index/i.test(message)) return 'Cosmos query requires a compatible index.'
  if (/cross.partition.*(not supported|unsupported)|not supported.*cross.partition/i.test(message)) return 'Cosmos rejected a cross-partition query.'
  if (/query.*(syntax|unsupported|not supported)|syntax error/i.test(message)) return 'Cosmos rejected the query syntax or operation.'
  if (/cannot find (module|package)|ERR_MODULE_NOT_FOUND/i.test(message)) return 'Migration validator module could not be loaded.'
  return 'Unexpected migration error. Inspect the Function App invocation.'
}
export function migrationFailure(error: unknown, phase: string, invocationId: string, elapsedMs: number) {
  const value = error && typeof error === 'object' ? error as Record<string, unknown> : {}
  const message = typeof value.message === 'string' ? value.message : ''
  const activityId = typeof value.activityId === 'string' && uuid.test(value.activityId) ? value.activityId : undefined
  const errorType = ['Error', 'TypeError', 'RangeError', 'SyntaxError', 'ReferenceError', 'ErrorResponse', 'RestError', 'TimeoutError', 'AbortError'].find(name => name === value.name) ?? 'UnknownError'
  return {
    phase, invocationId, elapsedMs, errorType, reason: reasonFor(message),
    status: numeric(value.statusCode ?? value.code ?? value.status),
    substatus: numeric(value.substatus ?? value.subStatusCode ?? value.subStatus),
    ...(activityId ? { activityId } : {}),
  }
}

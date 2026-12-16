import { playerRecord } from '../playerData'

const MAX_FRAMES = 12
const MAX_CAUSES = 3
const MAX_MESSAGE = 500
const FRAME = /^(?:(?:apps\/api\/src|src\/domain|src\/application)\/[a-zA-Z0-9_/-]{1,180}\.[jt]s:\d{1,7}:\d{1,7}|apps\/api\/track-validator\.mjs:\d{1,7}:\d{1,7})$/
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const TYPES = ['Error', 'TypeError', 'RangeError', 'SyntaxError', 'ReferenceError', 'ErrorResponse', 'RestError', 'TimeoutError', 'AbortError', 'UnknownError']

function status(value: unknown) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 99999 ? value : undefined
}

function diagnostic(value: unknown) {
  const row = playerRecord(value)
  if (!row || typeof row.message !== 'string' || row.message.length > MAX_MESSAGE || !Array.isArray(row.stack)) return undefined
  const stack = row.stack.slice(0, MAX_FRAMES).filter((frame): frame is string => typeof frame === 'string' && FRAME.test(frame))
  return { errorType: TYPES.find(type => type === row.errorType) ?? 'UnknownError',
    message: row.message, stack, source: stack[0], status: status(row.status), substatus: status(row.substatus),
    activityId: typeof row.activityId === 'string' && UUID.test(row.activityId) ? row.activityId : undefined }
}

/** Server has already normalized message text; decode the bounded response shape before rendering or copying. */
export function incidentException(value: unknown) {
  const details = diagnostic(value)
  const row = playerRecord(value)
  if (!row || !details) return undefined
  const causes = Array.isArray(row.causes) ? row.causes.slice(0, MAX_CAUSES).map(diagnostic).filter(cause => cause !== undefined) : []
  return { ...details, ...(causes.length ? { causes } : {}),
    commit: typeof row.commit === 'string' && /^[0-9a-f]{40}$/.test(row.commit) ? row.commit : undefined,
    fingerprint: typeof row.fingerprint === 'string' && /^[0-9a-f]{64}$/.test(row.fingerprint) ? row.fingerprint : undefined }
}

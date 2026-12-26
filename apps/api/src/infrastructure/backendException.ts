import { registeredTimerNames } from './httpRouteRegistry.js'
import { BUILD_COMMIT, validatedCommit } from './buildIdentity.js'
import { exceptionFingerprint } from './exceptionFingerprint.js'
import type { InvocationContext } from '@azure/functions'
import { serviceErrorDetails } from './serviceErrorDetails.js'

export const BACKEND_EXCEPTION_MARKER = 'TF_BACKEND_EXCEPTION_V1 '
const MAX_STACK_CHARS = 24_000
const MAX_FRAMES = 12
const COMPACT_FRAMES = 3
const MAX_CAUSES = 3
const MAX_MESSAGE_CHARS = 500
export const MAX_DIAGNOSTIC_CHARS = 3000

// Only reviewed, constant messages may be emitted verbatim. SDK messages can contain
// credentials, request URLs, account IDs, document contents, or arbitrary input.
const safeMessages = new Set([
  'Race verification temporarily unavailable.', 'Verifier configuration invalid.',
  'Verifier request exceeds size limit.', 'Verifier transport timed out.', 'Verifier transport failed.',
  'Verifier upstream HTTP failure.', 'Verifier response malformed.', 'Verifier response validation failed.',
  'Verifier circuit open.', 'Local replay worker failed.', 'Local replay worker timed out.',
  'One or more admitted Cup proof recoveries failed.', 'Game event observation failed.',
  'Cup recovery reservation identity changed.', 'Pending Cup proof requires its original verifier build.',
  'Admitted Cup course unavailable or changed.', 'Admitted Cup round identity changed.',
  'Cup leaderboard avatar unavailable.', 'Friend profile details unavailable.', 'Invalid friend presence.',
  'Invalid season background ownership.', 'Invalid profile avatar selection.', 'Invalid gifted avatar collection.',
  'Invalid Forge Pass progress.', 'Invalid season progress.', 'Duplicate season Cup credit.',
  'Invalid paint ledger sequence.', 'Invalid live event progress.', 'Invalid shop wallet.',
  'Challenge notification enqueue failed.', 'Friend notification enqueue failed.', 'FCM authorization unavailable.',
  'Invalid stored notification rule.', 'Invalid notification job.', 'Notification checkpoint unavailable.',
  'Unexpected Track Forge players container configuration.', 'Exception details unavailable.',
  'Invalid Cup result.', 'Invalid Cup standings counts.', 'Invalid podium candidate.',
  'Invalid Cup placement.', 'Invalid collectible outfit ID.', 'Invalid racer card collection.',
  'Invalid vehicle skin state.', 'Invalid reward entitlement.', 'Invalid Track Forge progress document.',
  'Invalid driver progression.', 'Invalid Cup XP receipts.', 'Invalid race authorization time.',
  'Driver race authorization not stored.', 'Driver XP receipt not stored.', 'Driver reward receipt unavailable.',
  'Invalid Cosmos moderation page.', 'Moderation case has no members.',
  'Marketplace review metadata is unavailable.', 'Community report transaction failed.',
  'Invalid monitoring response.', 'Incomplete monitoring response.', 'Unexpected monitoring table.',
  'Monitoring request failed.', 'Monitoring response too large.', 'Invalid incident row.',
  'Invalid incident evidence.', 'Invalid incident response.', 'Invalid service metric.',
  'Invalid service evidence.', 'Inconsistent service evidence.',
  'Invalid opening paint inventory.', 'Opening balance not available after commit.',
  'Progress initialization returned no resource.', 'Invalid materialized paint balance.',
  'Cannot read properties of undefined (reading \'resources\')',
  'Cannot read properties of undefined (reading \'length\')',
  'Cannot read properties of undefined (reading \'map\')',
  'Cannot read properties of null (reading \'length\')',
  'page.resources is not iterable', 'undefined is not iterable', 'object is not iterable',
  'Unexpected non-iterable value or non-callable function.',
  'Unexpected access to an undefined or null value.', 'Required module or package could not be loaded.',
  'Module runtime or format mismatch.', 'Unrecognized exception message omitted.', 'Non-Error rejection; value omitted.',
])

function safeMessage(value: string): string {
  const message = value.slice(0, MAX_MESSAGE_CHARS)
  if (safeMessages.has(value)) return value
  if (/is not iterable|is not a function/i.test(message)) return 'Unexpected non-iterable value or non-callable function.'
  if (/Cannot read properties of (?:undefined|null)/i.test(message)) return 'Unexpected access to an undefined or null value.'
  if (/Cannot find (?:module|package)|ERR_MODULE_NOT_FOUND/i.test(message)) return 'Required module or package could not be loaded.'
  if (/import\.meta|ERR_REQUIRE_ESM/i.test(message)) return 'Module runtime or format mismatch.'
  return 'Unrecognized exception message omitted.'
}

// Strip the complete message header before inspecting V8 frames. Never emit raw
// stack lines, function names, arbitrary paths, query strings, or absolute paths.
const SOURCE_FRAME = /^(?:(?:apps\/api\/src|src\/domain|src\/application)\/[a-zA-Z0-9_/-]{1,180}\.[jt]s:\d{1,7}:\d{1,7}|apps\/api\/track-validator\.mjs:\d{1,7}:\d{1,7})$/

function stackFrames(error: Error): string[] {
  const header = error.message ? `${error.name}: ${error.message}` : error.name
  const stack = error.stack
  if (!stack?.startsWith(`${header}\n`)) return []
  const frames = stack.slice(header.length, header.length + MAX_STACK_CHARS).replaceAll('\\', '/').split('\n')
  const result: string[] = []
  for (const line of frames) {
    if (result.length >= MAX_FRAMES) break
    const match = line.match(/^\s+at\s+.*?\/((?:apps\/api\/src|src\/domain|src\/application)\/[a-zA-Z0-9_/-]{1,180}\.[jt]s:\d{1,7}:\d{1,7}|apps\/api\/track-validator\.mjs:\d{1,7}:\d{1,7})\)?$/)
    if (match?.[1] && SOURCE_FRAME.test(match[1])) result.push(match[1])
  }
  return result
}

function oneException(error: unknown) {
  const details = serviceErrorDetails(error)
  if (!(error instanceof Error)) return { ...details, message: 'Non-Error rejection; value omitted.', stack: [] as string[] }
  const stack = stackFrames(error)
  return { ...details, message: safeMessage(error.message), stack, source: stack[0] }
}

// Never traverse an unbounded provider error collection. Inspect siblings
// before deeper causes so a single wrapped failure cannot hide the next one.
function inspectException(error: unknown) {
  try {
    const details = oneException(error)
    const children: unknown[] = []
    if (error instanceof Error && error.cause !== undefined) children.push(error.cause)
    if (error instanceof AggregateError && Array.isArray(error.errors))
      children.push(...error.errors.slice(0, MAX_CAUSES))
    return { details, children }
  } catch {
    // A malformed error or throwing SDK accessor must not replace the original failure.
    const stack: string[] = []
    const details = { ...serviceErrorDetails(undefined), message: 'Exception details unavailable.', stack }
    return { details, children: [] }
  }
}

/** Bounded, allowlisted telemetry only; never serialize the exception or request. */
export function backendExceptionDetails(error: unknown) {
  const { details, children } = inspectException(error)
  const causes: ReturnType<typeof oneException>[] = []
  const seen = new Set<unknown>([error])
  for (const child of children) {
    if (causes.length >= MAX_CAUSES) break
    if (seen.has(child)) continue
    seen.add(child)
    const nested = inspectException(child)
    causes.push(nested.details)
    children.push(...nested.children)
  }
  return { ...details, ...(causes.length ? { causes } : {}) }
}

function readRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}

function decodeDiagnostic(value: unknown) {
  const row = readRecord(value)
  if (!row || typeof row.message !== 'string' || !Array.isArray(row.stack)) return undefined
  const details = serviceErrorDetails({ name: row.errorType, status: row.status, substatus: row.substatus, activityId: row.activityId })
  const stack: string[] = row.stack.slice(0, MAX_FRAMES).filter((frame): frame is string => typeof frame === 'string' && SOURCE_FRAME.test(frame))
  return { ...details, message: safeMessage(row.message), stack, source: stack[0] }
}

/** Telemetry is untrusted input: re-project only normalized fields, not the original log. */
export function decodeBackendExceptionEvidence(value: unknown) {
  if (typeof value !== 'string' || !value || value.length > MAX_DIAGNOSTIC_CHARS) return undefined
  let parsed: unknown
  try { parsed = JSON.parse(value) } catch { return undefined }
  const row = readRecord(parsed)
  const details = decodeDiagnostic(row)
  if (!row || !details) return undefined
  const causes = Array.isArray(row.causes) ? row.causes.slice(0, MAX_CAUSES).map(decodeDiagnostic).filter(cause => cause !== undefined) : []
  return { ...details, ...(causes.length ? { causes } : {}), commit: validatedCommit(row.commit), fingerprint: exceptionFingerprint(causes.find(cause => cause.stack.length > 0) ?? details) }
}

export function backendExceptionRecord<T extends ReturnType<typeof backendExceptionDetails>>(details: T): string {
  const fingerprint = exceptionFingerprint(details.causes?.find(cause => cause.stack.length > 0) ?? details)
  const evidence = { ...details, commit: BUILD_COMMIT, fingerprint }
  const payload = JSON.stringify(evidence)
  if (payload.length <= MAX_DIAGNOSTIC_CHARS) return BACKEND_EXCEPTION_MARKER + payload
  // Retain the top frames and nested causes rather than discard large incidents.
  // The decoder derives source from the first frame. Avoid duplicating long paths.
  const compact = { ...evidence, source: undefined, stack: evidence.stack.slice(0, COMPACT_FRAMES),
    causes: evidence.causes?.map(cause => ({ ...cause, source: undefined, stack: cause.stack.slice(0, 1) })) }
  const reduced = JSON.stringify(compact)
  if (reduced.length <= MAX_DIAGNOSTIC_CHARS) return BACKEND_EXCEPTION_MARKER + reduced
  const minimal = { errorType: evidence.errorType, message: evidence.message, stack: evidence.stack.slice(0, 1) }
  return BACKEND_EXCEPTION_MARKER + JSON.stringify({ ...minimal, commit: BUILD_COMMIT, fingerprint: exceptionFingerprint(minimal) })
}

export function logBackendException(context: InvocationContext, operation: string, error: unknown, action?: string): void {
  const timer = registeredTimerNames().includes(context.functionName) ? context.functionName : undefined
  context.error(operation, backendExceptionRecord({ ...backendExceptionDetails(error), ...(action ? { action } : {}), timer }))
}

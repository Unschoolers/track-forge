import { decodeBackendExceptionEvidence, MAX_DIAGNOSTIC_CHARS, BACKEND_EXCEPTION_MARKER } from '../../infrastructure/backendException.js'
import { HttpError } from '../../http/http.js'
import { HTTP_STATUS } from '../../http/httpStatus.js'

export const INCIDENT_WINDOWS = { '24h': 24, '7d': 168, '30d': 720 } as const
export const INCIDENT_OPERATIONS = {
  '/api/trackforge/rewards/reconcile': 'Reward reconciliation',
  '/api/trackforge/rewards': 'Reward acceptance',
  '/api/trackforge/driver-start': 'Career authorization',
  '/api/trackforge/driver-finish': 'Career finish',
  '/api/trackforge/driver-receipt': 'Career receipt',
  '/api/trackforge/session': 'Authentication',
  '/api/trackforge/auth/exchange': 'Authentication exchange',
  '/api/trackforge/auth/refresh': 'Authentication refresh',
  '/api/internal/replay/verify': 'Replay verification',
} as const
export type IncidentWindow = keyof typeof INCIDENT_WINDOWS
export type IncidentOperation = keyof typeof INCIDENT_OPERATIONS
export const PAGE_LIMIT = 25
export const SNAPSHOT_LIMIT = 250
export const DETAIL_LIMIT = 50
const HOUR_MS = 3_600_000
const HTTP_SERVER_ERROR_MIN = 500
const HTTP_SERVER_ERROR_MAX = 599
const HTTP_THROTTLED = 429
export const STAGES = ['unknown', 'request', 'podium', 'standings', 'inventory', 'settlement', 'entitlements', 'authorization', 'finish', 'receipt'] as const
export const REASONS = ['unknown', 'upstream-throttled', 'timeout', 'service-error'] as const
export type Stage = typeof STAGES[number]
export type Reason = typeof REASONS[number]

export function readIncidentWindow(body: Record<string, unknown>): IncidentWindow {
  const window = body.window
  if (Object.keys(body).length !== 1 || (window !== '24h' && window !== '7d' && window !== '30d')) {
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid incident window.')
  }
  return window
}

export function incidentScope(window: IncidentWindow, now: number) {
  return { from: new Date(now - INCIDENT_WINDOWS[window] * HOUR_MS).toISOString(), to: new Date(now).toISOString() }
}

export type IncidentScope = ReturnType<typeof incidentScope>

function literals(values: readonly string[]) { return values.map(value => `'${value}'`).join(', ') }

/** Application Insights component-scoped queries use the app schema, not workspace tables.
 * Normalize only the fields consumed by the incident and metrics projections. */
export function applicationInsightsRequests(scope: IncidentScope) {
  return `requests
| where timestamp >= datetime(${scope.from}) and timestamp < datetime(${scope.to})
| project TimeGenerated = timestamp, Url = url, ResultCode = resultCode, Id = id,
    OperationId = operation_Id, ItemCount = itemCount, DurationMs = todouble(duration), AppVersion = application_Version
| extend route = tolower(tostring(parse_url(Url).Path)), code = toint(ResultCode)`
}

/** Fixed source projection; only an exact request-parent correlation is accepted.
 * Multiple or missing markers remain unknown; no message text leaves Azure. */
function requests(scope: IncidentScope) {
  return `let markers = traces
| where timestamp >= datetime(${scope.from}) and timestamp < datetime(${scope.to})
| where message startswith "TF_OPERATION_FAILURE_V1 "
| extend stage = extract(@"^TF_OPERATION_FAILURE_V1 ([a-z-]+) [a-z-]+$", 1, message),
    reason = extract(@"^TF_OPERATION_FAILURE_V1 [a-z-]+ ([a-z-]+)$", 1, message)
| where stage in (${literals(STAGES)}) and reason in (${literals(REASONS)})
| project OperationId = operation_Id, ParentId = operation_ParentId, stage, reason
| where isnotempty(OperationId) and isnotempty(ParentId)
| summarize stages = make_set(stage, 2), reasons = make_set(reason, 2) by OperationId, ParentId
| project OperationId, requestId = ParentId, stage = iff(array_length(stages) == 1, tostring(stages[0]), "unknown"),
    reason = iff(array_length(reasons) == 1, tostring(reasons[0]), "unknown");
${applicationInsightsRequests(scope)}
| where route in (${literals(Object.keys(INCIDENT_OPERATIONS))})
| where code == ${HTTP_THROTTLED} or code between (${HTTP_SERVER_ERROR_MIN} .. ${HTTP_SERVER_ERROR_MAX})
| extend requestId = Id
| join kind=leftouter markers on OperationId, requestId
| extend stage = iff(isempty(stage), "unknown", stage), reason = iff(isempty(reason), "unknown", reason)`
}

export function incidentQuery(scope: IncidentScope) {
  return `${requests(scope)}
| summarize observed = count(), estimated = sum(coalesce(ItemCount, 1)), firstSeen = min(TimeGenerated), lastSeen = max(TimeGenerated) by route, code, stage, reason
| order by lastSeen desc, route asc, code asc, stage asc, reason asc
| take ${SNAPSHOT_LIMIT + 1}
| project route, code, observed, estimated, firstSeen, lastSeen, stage, reason`
}

function validCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}

export function validTime(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value))
}

function incidentOperation(value: unknown): value is IncidentOperation {
  return typeof value === 'string' && Object.hasOwn(INCIDENT_OPERATIONS, value)
}

function validCode(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) &&
    (value === HTTP_THROTTLED || (value >= HTTP_SERVER_ERROR_MIN && value <= HTTP_SERVER_ERROR_MAX))
}

function stageOf(value: unknown): Stage {
  return STAGES.find(stage => stage === value) ?? 'unknown'
}

function reasonOf(value: unknown): Reason {
  return REASONS.find(reason => reason === value) ?? 'unknown'
}

export function decodeIncidentRow(value: unknown) {
  if (!Array.isArray(value) || (value.length !== 6 && value.length !== 8)) throw new Error('Invalid incident row.')
  const [route, code, observed, estimated, firstSeen, lastSeen, stage, reason]: unknown[] = value
  if (!incidentOperation(route) || !validCode(code) || !validCount(observed) || !validCount(estimated) ||
    estimated < observed || !validTime(firstSeen) || !validTime(lastSeen) || Date.parse(firstSeen) > Date.parse(lastSeen)) {
    throw new Error('Invalid incident evidence.')
  }
  return { route, operation: INCIDENT_OPERATIONS[route], code, observed, estimated, firstSeen, lastSeen,
    stage: stageOf(stage), reason: reasonOf(reason), severity: 'attention' as const }
}

export type IncidentGroup = ReturnType<typeof decodeIncidentRow>

export function decodeIncidentRows(rows: unknown) {
  if (!Array.isArray(rows) || rows.length > SNAPSHOT_LIMIT + 1) throw new Error('Invalid incident response.')
  return { groups: rows.slice(0, SNAPSHOT_LIMIT).map(decodeIncidentRow), truncated: rows.length > SNAPSHOT_LIMIT }
}

export function incidentDetailQuery(scope: IncidentScope, group: IncidentGroup) {
  if (!incidentOperation(group.route) || !validCode(group.code)) throw new Error('Invalid group reference.')
  return `let diagnostics = traces
| where timestamp >= datetime(${scope.from}) and timestamp < datetime(${scope.to})
| where message contains "${BACKEND_EXCEPTION_MARKER}"
| extend diagnostic = extract(@"${BACKEND_EXCEPTION_MARKER}(.+)$", 1, message)
| where isnotempty(diagnostic) and strlen(diagnostic) <= ${MAX_DIAGNOSTIC_CHARS}
| where isnotempty(operation_Id) and isnotempty(operation_ParentId)
| summarize arg_max(timestamp, diagnostic) by operation_Id, operation_ParentId
| project OperationId = operation_Id, requestId = operation_ParentId, diagnostic;
${requests(scope)}
| where route == '${group.route}' and code == ${group.code} and stage == '${stageOf(group.stage)}' and reason == '${reasonOf(group.reason)}'
| order by TimeGenerated desc
| take ${DETAIL_LIMIT + 1}
| join kind=leftouter diagnostics on OperationId, requestId
| order by TimeGenerated desc
| project TimeGenerated, OperationId, coalesce(ItemCount, 1), DurationMs, AppVersion, diagnostic`
}

const OPERATION_ID = /^[0-9a-f]{16,32}$/i

export function decodeOccurrence(value: unknown) {
  if (!Array.isArray(value) || (value.length !== 5 && value.length !== 6)) throw new Error('Invalid occurrence.')
  const [time, operationId, samples, duration, version, diagnostic]: unknown[] = value
  if (!validTime(time) || !validCount(samples)) throw new Error('Invalid occurrence evidence.')
  const exception = decodeBackendExceptionEvidence(diagnostic)
  return { time, samples, ...(exception ? { exception } : {}),
    operationId: typeof operationId === 'string' && OPERATION_ID.test(operationId) ? operationId : undefined,
    version: typeof version === 'string' && /^[0-9]{1,8}(?:\.[0-9]{1,8}){0,3}(?:-[a-zA-Z0-9.-]{1,24})?$/.test(version) ? version : undefined,
    durationMs: typeof duration === 'number' && Number.isFinite(duration) && duration >= 0 ? duration : undefined }
}

export function decodeOccurrences(rows: unknown) {
  if (!Array.isArray(rows) || rows.length > DETAIL_LIMIT + 1) throw new Error('Invalid occurrences.')
  return { occurrences: rows.slice(0, DETAIL_LIMIT).map(decodeOccurrence), truncated: rows.length > DETAIL_LIMIT }
}

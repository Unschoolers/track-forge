import { BACKEND_EXCEPTION_MARKER, decodeBackendExceptionEvidence, MAX_DIAGNOSTIC_CHARS } from '../../infrastructure/backendException.js'
import { registeredTimerNames } from '../../infrastructure/httpRouteRegistry.js'
import { applicationInsightsRequests, incidentOperationLabel, incidentOperations, type IncidentScope, validTime } from './incidentQuery.js'

const LIMIT = 30
const OPERATION_ID = /^[0-9a-f]{16,32}$/i
const HOST_TYPES = ['System.InvalidOperationException', 'System.TimeoutException', 'System.NullReferenceException',
  'System.OperationCanceledException', 'Microsoft.Azure.WebJobs.Host.FunctionInvocationException',
  'Microsoft.Azure.WebJobs.Script.Workers.Rpc.RpcException', 'Grpc.Core.RpcException', 'Other exception'] as const
const CATEGORIES = ['timer', 'successful-http', 'unmatched', 'platform'] as const
function literals(values: readonly string[]) { return values.map(value => `'${value}'`).join(', ') }

export function runtimeEvidenceQuery(scope: IncidentScope) {
  const timers = literals([...registeredTimerNames(), ''])
  return `let http = ${applicationInsightsRequests(scope)}
| where route in (${literals(Object.keys(incidentOperations()))})
| where isnotempty(OperationId) and isnotempty(Id)
| project OperationId, requestId = Id, route, code;
let applicationErrors = traces
| where timestamp >= datetime(${scope.from}) and timestamp < datetime(${scope.to})
| where message contains "${BACKEND_EXCEPTION_MARKER}"
| extend diagnostic = extract(@"${BACKEND_EXCEPTION_MARKER}(.+)$", 1, message)
| where isnotempty(diagnostic) and strlen(diagnostic) <= ${MAX_DIAGNOSTIC_CHARS}
| extend timer = tostring(parse_json(diagnostic).timer)
| extend timer = iff(timer in (${timers}), timer, "")
| project timestamp, OperationId = operation_Id, requestId = operation_ParentId, diagnostic, timer, samples = tolong(coalesce(itemCount, 1))
| join kind=leftouter http on OperationId, requestId
| where isnull(code) or (code != 429 and code !between (500 .. 599))
| extend category = case(isnotempty(timer), "timer", code between (200 .. 299), "successful-http", "unmatched")
| project timestamp, category, route, timer, code, operationId = OperationId, samples, diagnostic, hostType = "";
let platformErrors = exceptions
| where timestamp >= datetime(${scope.from}) and timestamp < datetime(${scope.to})
| extend hostType = iff(type in (${literals(HOST_TYPES)}), type, "Other exception")
| project timestamp, category = "platform", route = "", timer = "", code = int(null), operationId = operation_Id,
    samples = tolong(coalesce(itemCount, 1)), diagnostic = "", hostType;
union applicationErrors, platformErrors
| project timestamp, category, route, timer, code, operationId, samples, diagnostic, hostType
| order by timestamp desc
| take ${LIMIT + 1}`
}

function decodeRow(row: unknown) {
  if (!Array.isArray(row) || row.length !== 9) throw new Error('Invalid runtime evidence.')
  const [time, kind, route, timer, code, operationId, samples, diagnostic, hostType]: unknown[] = row
  const category = CATEGORIES.find(value => value === kind)
  if (!category || !validTime(time) || typeof samples !== 'number' || !Number.isSafeInteger(samples) || samples <= 0) {
    throw new Error('Invalid runtime evidence.')
  }
  const exception = category === 'platform' ? undefined : decodeBackendExceptionEvidence(diagnostic)
  const operation = category === 'timer' && typeof timer === 'string' && registeredTimerNames().includes(timer)
    ? timer : incidentOperationLabel(route)
  return { time, category, operation, samples, exception,
    operationId: typeof operationId === 'string' && OPERATION_ID.test(operationId) ? operationId : undefined,
    httpStatus: typeof code === 'number' && Number.isInteger(code) && code >= 100 && code <= 599 ? code : undefined,
    hostType: category === 'platform' ? HOST_TYPES.find(value => value === hostType) ?? 'Other exception' : undefined }
}

export function decodeRuntimeEvidence(rows: unknown) {
  if (!Array.isArray(rows) || rows.length > LIMIT + 1) throw new Error('Invalid runtime evidence.')
  return { rows: rows.slice(0, LIMIT).map(decodeRow), truncated: rows.length > LIMIT }
}

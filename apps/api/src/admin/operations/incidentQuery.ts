import { HttpError } from '../../http/http.js'
import { HTTP_STATUS } from '../../http/httpStatus.js'

export const INCIDENT_WINDOWS = { '24h': 24, '7d': 168, '30d': 720 } as const
export const INCIDENT_OPERATIONS = {
  '/api/trackforge/rewards/reconcile': 'Reward reconciliation',
  '/api/trackforge/rewards': 'Reward acceptance',
  '/api/trackforge/driver-start': 'Career authorization',
  '/api/trackforge/driver-finish': 'Career finish',
} as const
export type IncidentWindow = keyof typeof INCIDENT_WINDOWS
export type IncidentOperation = keyof typeof INCIDENT_OPERATIONS
export const PAGE_LIMIT = 25
const QUERY_LIMIT = PAGE_LIMIT + 1
const HOUR_MS = 3_600_000
const HTTP_SERVER_ERROR_MIN = 500
const HTTP_SERVER_ERROR_MAX = 599
const HTTP_THROTTLED = 429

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

/** All query text comes from this module; neither URLs nor raw messages leave Azure. */
export function incidentQuery(scope: IncidentScope) {
  const paths = Object.keys(INCIDENT_OPERATIONS).map(path => `'${path}'`).join(', ')
  return `AppRequests
| where TimeGenerated >= datetime(${scope.from}) and TimeGenerated < datetime(${scope.to})
| extend route = tolower(tostring(parse_url(Url).Path)), code = toint(ResultCode)
| where route in (${paths})
| where code == ${HTTP_THROTTLED} or code between (${HTTP_SERVER_ERROR_MIN} .. ${HTTP_SERVER_ERROR_MAX})
| summarize observed = count(), estimated = sum(coalesce(ItemCount, 1)), firstSeen = min(TimeGenerated), lastSeen = max(TimeGenerated) by route, code
| order by lastSeen desc, route asc, code asc
| take ${QUERY_LIMIT}
| project route, code, observed, estimated, firstSeen, lastSeen`
}

function validCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}

function validTime(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value))
}

function incidentOperation(value: unknown): value is IncidentOperation {
  return typeof value === 'string' && Object.hasOwn(INCIDENT_OPERATIONS, value)
}

function validCode(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) &&
    (value === HTTP_THROTTLED || (value >= HTTP_SERVER_ERROR_MIN && value <= HTTP_SERVER_ERROR_MAX))
}

export function decodeIncidentRow(value: unknown) {
  if (!Array.isArray(value) || value.length !== 6) throw new Error('Invalid incident row.')
  const [route, code, observed, estimated, firstSeen, lastSeen]: unknown[] = value
  if (!incidentOperation(route) || !validCode(code) || !validCount(observed) || !validCount(estimated) ||
    estimated < observed || !validTime(firstSeen) || !validTime(lastSeen) || Date.parse(firstSeen) > Date.parse(lastSeen)) {
    throw new Error('Invalid incident evidence.')
  }
  return { route, operation: INCIDENT_OPERATIONS[route], code, observed, estimated, firstSeen, lastSeen,
    severity: 'attention' as const }
}

export function decodeIncidentRows(rows: unknown) {
  if (!Array.isArray(rows) || rows.length > QUERY_LIMIT) throw new Error('Invalid incident response.')
  return { groups: rows.slice(0, PAGE_LIMIT).map(decodeIncidentRow), truncated: rows.length > PAGE_LIMIT }
}

import { INCIDENT_OPERATIONS, type IncidentScope } from './incidentQuery.js'

export function serviceMetricsQuery(scope: IncidentScope) {
  const routes = Object.keys(INCIDENT_OPERATIONS).map(route => `'${route}'`).join(', ')
  return `AppRequests
| where TimeGenerated >= datetime(${scope.from}) and TimeGenerated < datetime(${scope.to})
| extend route = tolower(tostring(parse_url(Url).Path)), code = toint(ResultCode)
| where route in (${routes}) and isnotnull(code)
| summarize observed = count(), estimated = sum(coalesce(ItemCount, 1)),
    failures = countif(code == 429 or code between (500 .. 599)),
    estimatedFailures = sumif(coalesce(ItemCount, 1), code == 429 or code between (500 .. 599)),
    latencySamples = countif(isnotnull(DurationMs)), p50 = percentile(DurationMs, 50), p95 = percentile(DurationMs, 95),
    lastSeen = max(TimeGenerated) by route
| project route, observed, estimated, failures, estimatedFailures, latencySamples, p50, p95, lastSeen`
}

function integer(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

function duration(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined
}

function decodeMetric(row: unknown) {
  if (!Array.isArray(row) || row.length !== 9) throw new Error('Invalid service metric.')
  const [route, observed, estimated, failures, estimatedFailures, latencySamples, p50, p95, lastSeen]: unknown[] = row
  if (typeof route !== 'string' || !Object.hasOwn(INCIDENT_OPERATIONS, route) ||
    !integer(observed) || !integer(estimated) || !integer(failures) || !integer(estimatedFailures) ||
    !integer(latencySamples) || typeof lastSeen !== 'string' || !Number.isFinite(Date.parse(lastSeen))) {
    throw new Error('Invalid service evidence.')
  }
  if (!observed || estimated < observed || failures > observed || estimatedFailures > estimated ||
    estimatedFailures < failures || latencySamples > observed) throw new Error('Inconsistent service evidence.')
  return { operation: INCIDENT_OPERATIONS[route as keyof typeof INCIDENT_OPERATIONS], observed, estimated, failures, estimatedFailures,
    latencySamples, p50: duration(p50), p95: duration(p95), lastSeen }
}

export function decodeServiceMetrics(rows: unknown) {
  if (!Array.isArray(rows) || rows.length > Object.keys(INCIDENT_OPERATIONS).length) throw new Error('Invalid metrics response.')
  return rows.map(decodeMetric)
}

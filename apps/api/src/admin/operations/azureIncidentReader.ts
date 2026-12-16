import { decodeRuntimeEvidence, runtimeEvidenceQuery } from './runtimeEvidence.js'
import type { InvocationContext } from '@azure/functions'
import { logBackendException } from '../../infrastructure/backendException.js'
import { ManagedIdentityCredential } from '@azure/identity'
import { decodeIncidentRows, decodeOccurrences, incidentDetailQuery, incidentQuery, type IncidentGroup, type IncidentScope } from './incidentQuery.js'
import { decodeServiceMetrics, serviceMetricsQuery } from './serviceMetrics.js'

const RESOURCE_ID = /^\/subscriptions\/[0-9a-f-]{36}\/resourceGroups\/[a-z0-9_.()-]+\/providers\/Microsoft\.Insights\/components\/[a-z0-9_.()-]+$/i
const QUERY_DEADLINE_MS = 10_000
const LOGS_SCOPE = 'https://api.loganalytics.io/.default'
const LOGS_ENDPOINT = 'https://api.loganalytics.azure.com/v1'
const MAX_RESPONSE_CHARS = 200_000
const credential = new ManagedIdentityCredential()

export type MonitoringResult<T> =
  | { readonly status: 'available'; readonly evidence: T }
  | { readonly status: 'unavailable'; readonly reason: 'monitoring-not-configured' | 'monitoring-busy' | 'monitoring-read-failed' }

export type IncidentReadResult = MonitoringResult<ReturnType<typeof decodeIncidentRows>>
export type DetailReadResult = MonitoringResult<ReturnType<typeof decodeOccurrences>>
export type MetricsReadResult = MonitoringResult<ReturnType<typeof decodeServiceMetrics>>

export interface IncidentReader {
  runtime?(scope: IncidentScope, context?: InvocationContext): Promise<MonitoringResult<ReturnType<typeof decodeRuntimeEvidence>>>
  read(scope: IncidentScope, context?: InvocationContext): Promise<IncidentReadResult>
  detail?(scope: IncidentScope, group: IncidentGroup, context?: InvocationContext): Promise<DetailReadResult>
  metrics?(scope: IncidentScope, context?: InvocationContext): Promise<MetricsReadResult>
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid monitoring response.')
  return value as Record<string, unknown>
}

function decodeRows(value: unknown) {
  const result = record(value)
  if (result.error !== undefined || !Array.isArray(result.tables) || result.tables.length !== 1) throw new Error('Incomplete monitoring response.')
  const table = record(result.tables[0])
  if (table.name !== 'PrimaryResult') throw new Error('Unexpected monitoring table.')
  return table.rows
}

export function decodeAzureIncidentResponse(value: unknown) {
  return decodeIncidentRows(decodeRows(value))
}

async function queryResource(resourceId: string, query: string, signal: AbortSignal): Promise<unknown> {
  const token = await credential.getToken(LOGS_SCOPE, { abortSignal: signal })
  const reply = await fetch(`${LOGS_ENDPOINT}${resourceId}/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query }),
    signal, redirect: 'error',
  })
  if (!reply.ok) throw Object.assign(new Error('Monitoring request failed.'), { statusCode: reply.status })
  const raw = await reply.text()
  if (raw.length > MAX_RESPONSE_CHARS) throw new Error('Monitoring response too large.')
  const parsed: unknown = JSON.parse(raw)
  return decodeRows(parsed)
}

/** Each bounded reader allows one in-flight operation; no retries or raw logs. */
function createQueryReader(operation: string) {
  let pending = false
  return async <T>(query: string, decode: (rows: unknown) => T, context?: InvocationContext): Promise<MonitoringResult<T>> => {
    const resourceId = process.env.TRACKFORGE_MONITOR_RESOURCE_ID?.trim()
    if (!resourceId || !RESOURCE_ID.test(resourceId)) return { status: 'unavailable', reason: 'monitoring-not-configured' }
    if (pending) return { status: 'unavailable', reason: 'monitoring-busy' }
    pending = true
    try {
      const rows = await queryResource(resourceId, query, AbortSignal.timeout(QUERY_DEADLINE_MS))
      return { status: 'available', evidence: decode(rows) }
    } catch (error) {
      if (context) logBackendException(context, operation, error)
      return { status: 'unavailable', reason: 'monitoring-read-failed' }
    } finally {
      pending = false
    }
  }
}

export function configuredAzureView(): string | undefined {
  const resourceId = process.env.TRACKFORGE_MONITOR_RESOURCE_ID?.trim()
  return resourceId && RESOURCE_ID.test(resourceId) ? `https://portal.azure.com/#resource${resourceId}/overview` : undefined
}

export function createAzureIncidentReader(): IncidentReader {
  const read = createQueryReader('Admin incident query failed')
  const detail = createQueryReader('Admin incident detail query failed')
  const metrics = createQueryReader('Admin service metrics query failed')
  const runtime = createQueryReader('Admin runtime evidence query failed')
  return {
    runtime: (scope, context) => runtime(runtimeEvidenceQuery(scope), decodeRuntimeEvidence, context),
    read: (scope, context) => read(incidentQuery(scope), decodeIncidentRows, context),
    detail: (scope, group, context) => detail(incidentDetailQuery(scope, group), decodeOccurrences, context),
    metrics: (scope, context) => metrics(serviceMetricsQuery(scope), decodeServiceMetrics, context),
  }
}

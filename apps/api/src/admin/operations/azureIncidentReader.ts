import { ManagedIdentityCredential } from '@azure/identity'
import { decodeIncidentRows, incidentQuery, type IncidentScope } from './incidentQuery.js'

const RESOURCE_ID = /^\/subscriptions\/[0-9a-f-]{36}\/resourceGroups\/[a-z0-9_.()-]+\/providers\/Microsoft\.Insights\/components\/[a-z0-9_.()-]+$/i
const QUERY_DEADLINE_MS = 10_000
const LOGS_SCOPE = 'https://api.loganalytics.io/.default'
const LOGS_ENDPOINT = 'https://api.loganalytics.azure.com/v1'
const MAX_RESPONSE_CHARS = 100_000
const credential = new ManagedIdentityCredential()

export type IncidentReadResult =
  | { readonly status: 'available'; readonly evidence: ReturnType<typeof decodeIncidentRows> }
  | { readonly status: 'unavailable'; readonly reason: 'monitoring-not-configured' | 'monitoring-busy' | 'monitoring-read-failed' }

export interface IncidentReader {
  read(scope: IncidentScope): Promise<IncidentReadResult>
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid monitoring response.')
  return value as Record<string, unknown>
}

export function decodeAzureIncidentResponse(value: unknown) {
  const result = record(value)
  if (result.error !== undefined || !Array.isArray(result.tables) || result.tables.length !== 1) throw new Error('Incomplete monitoring response.')
  const table = record(result.tables[0])
  if (table.name !== 'PrimaryResult') throw new Error('Unexpected monitoring table.')
  return decodeIncidentRows(table.rows)
}

async function queryResource(resourceId: string, scope: IncidentScope, signal: AbortSignal) {
  const token = await credential.getToken(LOGS_SCOPE, { abortSignal: signal })
  const reply = await fetch(`${LOGS_ENDPOINT}${resourceId}/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: incidentQuery(scope) }),
    signal, redirect: 'error',
  })
  if (!reply.ok) throw new Error('Monitoring request failed.')
  const raw = await reply.text()
  if (raw.length > MAX_RESPONSE_CHARS) throw new Error('Monitoring response too large.')
  const parsed: unknown = JSON.parse(raw)
  return decodeAzureIncidentResponse(parsed)
}

/** One in-flight query per worker; no retries, caller input, or raw log payloads. */
export function createAzureIncidentReader(): IncidentReader {
  let pending = false
  return {
    async read(scope) {
      const resourceId = process.env.TRACKFORGE_MONITOR_RESOURCE_ID?.trim()
      if (!resourceId || !RESOURCE_ID.test(resourceId)) return { status: 'unavailable', reason: 'monitoring-not-configured' }
      if (pending) return { status: 'unavailable', reason: 'monitoring-busy' }
      pending = true
      try {
        const evidence = await queryResource(resourceId, scope, AbortSignal.timeout(QUERY_DEADLINE_MS))
        return { status: 'available', evidence }
      } catch {
        return { status: 'unavailable', reason: 'monitoring-read-failed' }
      } finally {
        pending = false
      }
    },
  }
}

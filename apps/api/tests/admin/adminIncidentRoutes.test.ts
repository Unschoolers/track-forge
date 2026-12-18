import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { createIncidentHandlers, createIncidentListHandler } from '../../src/admin/operations/incidentRoutes.js'
import { incidentTrackingId, type IncidentTracking } from '../../src/admin/operations/incidentTracking.js'
import { decodeIncidentRow, decodeOccurrences, incidentDetailQuery, incidentQuery, incidentScope } from '../../src/admin/operations/incidentQuery.js'
import { decodeAzureIncidentResponse } from '../../src/admin/operations/azureIncidentReader.js'
import { ADMIN_ORIGIN } from '../../src/admin/adminIdentity.js'
import { decodeServiceMetrics, serviceMetricsQuery } from '../../src/admin/operations/serviceMetrics.js'
import { operationFailureMarker } from '../../src/infrastructure/operationFailureTelemetry.js'
import { verifyGoogleUser } from '../../src/auth/auth.js'

vi.mock('@azure/functions', () => ({ app: { http: vi.fn() } }))
vi.mock('../../src/auth/auth.js', () => ({ verifyGoogleUser: vi.fn() }))
beforeEach(() => {
  vi.stubEnv('TRACKFORGE_ADMIN_GOOGLE_CLIENT_ID', 'admin-audience')
  vi.stubEnv('TRACKFORGE_ADMIN_GOOGLE_SUB', '123')
  vi.mocked(verifyGoogleUser).mockResolvedValue('123')
})
afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks() })
const context = { error: vi.fn(), warn: vi.fn() } as unknown as InvocationContext
const request = (body: unknown, origin = ADMIN_ORIGIN, authorization = 'Bearer valid') => ({
  method: 'POST', headers: new Headers({ origin, authorization }),
  text: async () => JSON.stringify(body),
}) as HttpRequest

it('rejects non-owner, wrong origin, invalid window and arbitrary query before reading', async () => {
  const read = vi.fn().mockResolvedValue({ status: 'unavailable', reason: 'monitoring-not-configured' })
  const handler = createIncidentListHandler({ read })
  expect(await handler(request({ window: '24h' }, 'https://other.example'), context)).toMatchObject({ status: 403 })
  vi.mocked(verifyGoogleUser).mockResolvedValue('456')
  expect(await handler(request({ window: '24h' }), context)).toMatchObject({ status: 403 })
  vi.mocked(verifyGoogleUser).mockResolvedValue('123')
  expect(await handler(request({ window: '24h', query: 'AppTraces' }), context)).toMatchObject({ status: 400 })
  expect(await handler(request({ window: '99d' }), context)).toMatchObject({ status: 400 })
  expect(read).not.toHaveBeenCalled()
  expect(await handler(request({ window: '24h' }), context)).toMatchObject({
    status: 200, jsonBody: { window: '24h', status: 'unavailable', reason: 'monitoring-not-configured' },
  })
})

it('uses fixed path filters and a server-owned time range, excludes normal validation responses', () => {
  const scope = incidentScope('24h', Date.parse('2026-12-15T20:00:00Z'))
  expect(scope).toEqual({ from: '2026-12-14T20:00:00.000Z', to: '2026-12-15T20:00:00.000Z' })
  const query = incidentQuery(scope)
  expect(query).toContain('/api/trackforge/rewards/reconcile')
  expect(query).toContain('code == 429 or code between (500 .. 599)')
  expect(query).toContain('take 251')
})

it('uses the Application Insights component schema for every monitoring query', () => {
  const scope = incidentScope('24h', Date.parse('2026-12-15T20:00:00Z'))
  const queries = [incidentQuery(scope), incidentDetailQuery(scope, group(503)), serviceMetricsQuery(scope)]
  for (const query of queries) {
    expect(query).toMatch(/(?:^|\n)requests\n/)
    expect(query).toContain('where timestamp >=')
    expect(query).toContain('ResultCode = resultCode')
    expect(query).toContain('DurationMs = todouble(duration)')
    expect(query).toContain('ItemCount = itemCount')
    expect(query).not.toMatch(/\bAppRequests\b|\bAppTraces\b/)
  }
  expect(queries[0]).toContain('let markers = traces')
  expect(queries[0]).toContain('ParentId = operation_ParentId')
  expect(queries[0]).toContain('OperationId = operation_Id')
  expect(queries[1]).toContain('AppVersion = application_Version')
})

it('keeps samples and estimates distinct and rejects private or invalid projection fields', () => {
  const row = ['/api/trackforge/rewards/reconcile', 503, 2, 5, '2026-12-14T21:00:00Z', '2026-12-15T19:00:00Z']
  expect(decodeIncidentRow(row)).toMatchObject({ operation: 'Reward reconciliation', code: 503, observed: 2, estimated: 5 })
  expect(() => decodeIncidentRow(['private raw value', ...row.slice(1)])).toThrow()
  expect(() => decodeIncidentRow([row[0], 400, ...row.slice(2)])).toThrow()
  expect(() => decodeAzureIncidentResponse({ error: { code: 'PartialError' }, tables: [{ name: 'PrimaryResult', rows: [row] }] })).toThrow()
})

const first = '2026-12-14T21:00:00Z'
const last = '2026-12-15T19:00:00Z'
const group = (code: number, stage = 'entitlements') => decodeIncidentRow([
  '/api/trackforge/rewards/reconcile', code, 2, 5, first, last, stage, 'service-error',
])

it('pages one bounded session snapshot, reuses it for filters and retains global totals', async () => {
  const groups = Array.from({ length: 26 }, (_, i) => group(500 + i))
  const read = vi.fn().mockResolvedValue({ status: 'available', evidence: { groups, truncated: false } })
  const { list } = createIncidentHandlers({ read })
  const response = await list(request({ window: '24h' }), context)
  expect(response.status).toBe(200)
  const evidence = (response.jsonBody as { evidence: { groups: unknown[]; nextCursor: string; summary: unknown } }).evidence
  expect(evidence.groups).toHaveLength(25)
  expect(evidence.summary).toEqual({ groups: 26, estimated: 130, uncheckedGroups: 26, checkedGroups: 0,
    uncheckedDegradedGroups: 26, uncheckedRewardReconciliationGroups: 26 })
  const next = await list(request({ window: '24h', cursor: evidence.nextCursor }), context)
  expect(next.jsonBody).toMatchObject({ evidence: { groups: [expect.objectContaining({ code: 525 })], summary: evidence.summary } })
  const filtered = await list(request({ window: '24h', service: 'career' }), context)
  expect(filtered.jsonBody).toMatchObject({ evidence: { groups: [], matchingGroups: 0, summary: evidence.summary } })
  expect(read).toHaveBeenCalledTimes(1)
  expect((await list(request({ window: '24h', service: 'career', cursor: evidence.nextCursor }), context)).status).toBe(409)
  expect((await list(request({ window: '24h', cursor: evidence.nextCursor }, ADMIN_ORIGIN, 'Bearer other'), context)).status).toBe(409)
})

it('requires an authorized scoped group reference for detail and sanitizes occurrence projection', async () => {
  const read = vi.fn().mockResolvedValue({ status: 'available', evidence: { groups: [group(503)], truncated: false } })
  const operationId = 'ab'.repeat(16)
  const detail = vi.fn().mockResolvedValue({ status: 'available',
    evidence: decodeOccurrences([[last, operationId, 2, 42, '2.1.0'], [first, 'private player id', 1, 10, 'private build']]) })
  const handlers = createIncidentHandlers({ read, detail })
  const response = await handlers.list(request({ window: '24h' }), context)
  const { reference } = (response.jsonBody as { evidence: { groups: { reference: string }[] } }).evidence.groups[0]
  expect((await handlers.detail(request({ reference, query: 'AppTraces' }), context)).status).toBe(400)
  expect((await handlers.detail(request({ reference }, ADMIN_ORIGIN, 'Bearer other'), context)).status).toBe(409)
  expect(detail).not.toHaveBeenCalled()
  const result = await handlers.detail(request({ reference }), context)
  expect(result.status).toBe(200)
  expect(result.jsonBody).toMatchObject({ evidence: { occurrences: [{ operationId, version: '2.1.0' }, { samples: 1 }] } })
  expect(JSON.stringify(result.jsonBody)).not.toContain('private')
  expect(detail).toHaveBeenCalledWith(expect.any(Object), expect.objectContaining({ stage: 'entitlements', reason: 'service-error' }), context)
})

it('groups distinct normalized stages without returning raw traces and bounds detail queries', () => {
  const scope = incidentScope('24h', Date.parse(last))
  expect(group(503, 'podium').stage).toBe('podium')
  expect(group(503, 'entitlements').stage).toBe('entitlements')
  expect(group(503, 'private message').stage).toBe('unknown')
  expect(incidentQuery(scope)).toContain('join kind=leftouter markers on OperationId, requestId')
  expect(incidentQuery(scope)).toContain('by route, code, stage, reason, fingerprint')
  const query = incidentDetailQuery(scope, group(503))
  expect(query).toContain("stage == 'entitlements'")
  expect(query).toContain('take 51')
  expect(query).not.toContain('project Message')
  expect(query).toContain('join kind=leftouter diagnostics on OperationId, requestId')
  expect(query).toContain('TF_BACKEND_EXCEPTION_V1 ')
})

it('keeps service metrics independent, cached per authorization context and counts sampled requests explicitly', async () => {
  const evidence = decodeServiceMetrics([['/api/trackforge/rewards/reconcile', 4, 8, 1, 2, 4, 12, 40, last]])
  const metrics = vi.fn().mockResolvedValue({ status: 'available', evidence })
  const read = vi.fn().mockResolvedValue({ status: 'unavailable', reason: 'monitoring-read-failed' })
  const handlers = createIncidentHandlers({ read, metrics })
  expect((await handlers.list(request({ window: '24h' }), context)).jsonBody).toMatchObject({ status: 'unavailable' })
  expect((await handlers.metrics(request({}), context)).jsonBody).toMatchObject({ status: 'available',
    evidence: [{ observed: 4, estimated: 8, failures: 1, estimatedFailures: 2, latencySamples: 4, p95: 40 }] })
  await handlers.metrics(request({}), context)
  expect(metrics).toHaveBeenCalledTimes(1)
  await handlers.metrics(request({}, ADMIN_ORIGIN, 'Bearer other'), context)
  expect(metrics).toHaveBeenCalledTimes(2)
  expect((await handlers.metrics(request({ query: 'AppRequests' }), context)).status).toBe(400)
})

it('only emits fixed failure markers, never arbitrary error messages', () => {
  const error = Object.assign(new Error('private player and token'), { statusCode: 429 })
  expect(operationFailureMarker('entitlements', error)).toBe('TF_OPERATION_FAILURE_V1 entitlements upstream-throttled')
  expect(operationFailureMarker('finish', new Error('private data'))).toBe('TF_OPERATION_FAILURE_V1 finish service-error')
})

it('returns only revalidated diagnostic evidence correlated to a request', () => {
  const diagnostic = JSON.stringify({ errorType: 'TypeError', message: 'page.resources is not iterable',
    stack: ['apps/api/src/moderation/publicContentSafety.js:44:7', 'https://secret.example/private:5:6'],
    requestBody: 'private player data', causes: [{ errorType: 'Error', message: 'private token', stack: [] }] })
  const evidence = decodeOccurrences([[last, 'ab'.repeat(16), 1, 42, '2.1.0', diagnostic],
    [first, 'cd'.repeat(16), 1, 12, '2.1.0', 'not-json']])
  expect(evidence.occurrences[0]).toMatchObject({ exception: { errorType: 'TypeError', message: 'page.resources is not iterable',
    stack: ['apps/api/src/moderation/publicContentSafety.js:44:7'], causes: [{ message: 'Unrecognized exception message omitted.' }] } })
  expect(evidence.occurrences[1]).not.toHaveProperty('exception')
  expect(JSON.stringify(evidence)).not.toContain('private')
})

it('includes production moderation, storage, Cup and community routes without exposing parameter values', () => {
  const query = incidentQuery(incidentScope('24h', Date.parse(last)))
  expect(query).toContain('/api/trackforge/admin/review')
  expect(query).toContain('/api/trackforge/personal-sync')
  expect(query).toContain('/api/trackforge/weekly-cup')
  expect(query).toContain('/api/trackforge/inbox')
  expect(query).toContain('^/api/trackforge/ranked/sessions/[^/]+/proof$')
  const row = ['/api/trackforge/ranked/sessions/{id}/proof', 500, 1, 1, first, last]
  expect(decodeIncidentRow(row).operation).toBe('Ranked race submission')
  expect(() => decodeIncidentRow(['/api/trackforge/ranked/sessions/private-player-id/proof', ...row.slice(1)])).toThrow()
})

it('separates stack fingerprints within an HTTP failure group and scopes detail to the selected fingerprint', () => {
  const fingerprint = 'ab'.repeat(32)
  const row = ['/api/trackforge/rewards/reconcile', 503, 1, 1, first, last, 'entitlements', 'service-error']
  const selected = decodeIncidentRow([...row, fingerprint])
  expect(selected.fingerprint).toBe(fingerprint)
  expect(decodeIncidentRow([...row, 'private data']).fingerprint).toBeUndefined()
  expect(incidentDetailQuery(incidentScope('24h', Date.parse(last)), selected)).toContain(`coalesce(fingerprint, "") == '${fingerprint}'`)
})

it('filters checked groups before pagination and keeps unfiltered review totals fresh on cached telemetry', async () => {
  const groups = Array.from({ length: 60 }, (_, index) => group(500 + index))
  const records = new Map<string, IncidentTracking>()
  const checked: IncidentTracking = { state: 'investigating', note: '', revision: 'revision',
    updatedAt: last, checkedThrough: last }
  for (const row of groups.slice(0, 30)) records.set(incidentTrackingId(row), checked)
  const readMany = vi.fn(async () => records)
  const store = { readMany, read: vi.fn(), save: vi.fn() }
  const read = vi.fn().mockResolvedValue({ status: 'available', evidence: { groups, truncated: true } })
  const { list } = createIncidentHandlers({ read }, store)
  const response = await list(request({ window: '24h', review: 'unchecked' }), context)
  const evidence = (response.jsonBody as { evidence: { groups: { code: number; checked: boolean }[]; nextCursor: string; summary: unknown } }).evidence
  expect(evidence.groups).toHaveLength(25)
  expect(evidence.groups[0]).toMatchObject({ code: 530, checked: false })
  expect(evidence.summary).toEqual({ groups: 60, estimated: 300, uncheckedGroups: 30, checkedGroups: 30,
    uncheckedDegradedGroups: 30, uncheckedRewardReconciliationGroups: 30 })
  const remaining = [555, 556, 557, 558, 559].map(code => ({ code, checked: false }))
  const next = await list(request({ window: '24h', review: 'unchecked', cursor: evidence.nextCursor }), context)
  expect(next.jsonBody).toMatchObject({ evidence: { groups: remaining, summary: evidence.summary } })
  expect((await list(request({ window: '24h', review: 'checked', cursor: evidence.nextCursor }), context)).status).toBe(409)
  const filtered = await list(request({ window: '24h', service: 'career', review: 'checked' }), context)
  expect(filtered.jsonBody).toMatchObject({ evidence: { groups: [], summary: evidence.summary } })
  records.set(incidentTrackingId(group(530)), checked)
  const resumed = await list(request({ window: '24h', review: 'unchecked', cursor: evidence.nextCursor }), context)
  expect(resumed.jsonBody).toMatchObject({ evidence: { groups: remaining } })
  const refreshed = await list(request({ window: '24h', review: 'checked' }), context)
  expect(refreshed.jsonBody).toMatchObject({ evidence: { matchingGroups: 31, summary: { checkedGroups: 31, uncheckedGroups: 29 } } })
  expect(read).toHaveBeenCalledTimes(1)
  expect(readMany).toHaveBeenCalledTimes(5)
})

it('reopens a matching observation after its checked watermark and validates review filters', async () => {
  const row = group(429)
  const tracking: IncidentTracking = { state: 'investigating', note: '', revision: 'revision',
    updatedAt: last, checkedThrough: first }
  const store = { readMany: vi.fn(async () => new Map([[incidentTrackingId(row), tracking]])), read: vi.fn(), save: vi.fn() }
  const read = vi.fn().mockResolvedValue({ status: 'available', evidence: { groups: [row], truncated: false } })
  const { list } = createIncidentHandlers({ read }, store)
  expect((await list(request({ window: '24h', review: 'invalid' }), context)).status).toBe(400)
  const result = await list(request({ window: '24h', review: 'unchecked' }), context)
  expect(result.jsonBody).toMatchObject({ evidence: { groups: [{ checked: false }], summary: { uncheckedDegradedGroups: 1 } } })
  tracking.checkedThrough = last
  const checked = await list(request({ window: '24h', review: 'checked' }), context)
  expect(checked.jsonBody).toMatchObject({ evidence: { groups: [{ checked: true }], summary: { checkedGroups: 1 } } })
  expect(read).toHaveBeenCalledTimes(1)
})

it('keeps raw evidence and explicitly reports review storage unavailable without checking any incidents', async () => {
  const store = { readMany: vi.fn().mockRejectedValue(new Error('storage unavailable')), read: vi.fn(), save: vi.fn() }
  const read = vi.fn().mockResolvedValue({ status: 'available', evidence: { groups: [group(503)], truncated: false } })
  const { list } = createIncidentHandlers({ read }, store)
  const result = await list(request({ window: '24h' }), context)
  expect(result.status).toBe(200)
  expect(result.jsonBody).toMatchObject({ evidence: { reviewStatus: 'unavailable', groups: [{ checked: false }],
    summary: { groups: 1, checkedGroups: 0, uncheckedGroups: 1 } } })
  expect(JSON.stringify(result.jsonBody)).not.toContain('storage unavailable')
})

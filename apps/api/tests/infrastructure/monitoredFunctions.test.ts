import { expect, it, vi } from 'vitest'
import { app, type HttpRequest, type InvocationContext, type Timer } from '@azure/functions'
import { registerHttp, registerTimer } from '../../src/infrastructure/monitoredFunctions.js'
import { canonicalHttpRoute, registeredHttpRoutes } from '../../src/infrastructure/httpRouteRegistry.js'
import { decodeIncidentRow, incidentDetailQuery, incidentOperations, incidentQuery, incidentScope } from '../../src/admin/operations/incidentQuery.js'
import { decodeServiceMetrics, serviceMetricsQuery } from '../../src/admin/operations/serviceMetrics.js'
import '../../src/index.js'
import '../../src/verifierServiceEntry.js'

vi.mock('@azure/functions', () => ({ app: { http: vi.fn(), timer: vi.fn() } }))
const timestamp = '2026-12-15T20:00:00Z'
const scope = incidentScope('24h', Date.parse(timestamp))
// Registrations occur during module evaluation, before the runner resets mocks.
const initialHttpRoutes = vi.mocked(app.http).mock.calls.map(([name, options]) => canonicalHttpRoute(name, options.route))
const initialTimers = vi.mocked(app.timer).mock.calls.map(([name]) => name)

it('covers every actual HTTP registration from both entrypoints without a second route list', () => {
  const registered = initialHttpRoutes
  expect(registered.length).toBeGreaterThan(68)
  expect(registeredHttpRoutes()).toEqual([...new Set(registered)].sort())
  const incidents = incidentQuery(scope)
  const metrics = serviceMetricsQuery(scope)
  const operations = incidentOperations()
  for (const route of registered) {
    expect(operations[route]).toBeTruthy()
    expect(incidents).toContain(`'${route}'`)
    expect(metrics).toContain(`'${route}'`)
  }
  expect(registered).toContain('/api/trackforge/admin/health')
  expect(registered).toContain('/api/trackforge/admin/gifts')
  expect(registered).toContain('/api/trackforge/admin/gift-catalog')
  expect(registered).toContain('/api/trackforge/gifts')
  expect(registered).toContain('/api/internal/replay/verify')
  expect(initialTimers).toContain('trackForgeAutomaticCupSchedule')
  expect(initialTimers).toContain('trackForgeVerifiedCupFallback')
})

it('automatically monitors a new parameterized route and never exports its concrete identifiers', () => {
  registerHttp('newFeature', { route: 'trackforge/new-feature/{playerId}/item/{itemId}', methods: ['GET'], handler: () => ({ status: 200 }) })
  const route = '/api/trackforge/new-feature/{id}/item/{id}'
  const group = decodeIncidentRow([route, 503, 1, 1, timestamp, timestamp])
  expect(group.operation).toBe(route)
  expect(incidentQuery(scope)).toContain('^/api/trackforge/new-feature/[^/]+/item/[^/]+$')
  expect(incidentDetailQuery(scope, group)).toContain(`route == '${route}'`)
  expect(decodeServiceMetrics([[route, 2, 2, 1, 1, 2, 10, 12, timestamp]])[0]?.operation).toBe(route)
  expect(() => decodeIncidentRow(['/api/trackforge/new-feature/private-player/item/private-item', 503, 1, 1, timestamp, timestamp])).toThrow()
  expect(() => canonicalHttpRoute('invalid', "bad/'query")).toThrow('Unsupported monitored HTTP route template.')
})

it('preserves HTTP options, successful and error responses, and escaping exception identity', async () => {
  const failure = new TypeError('page.resources is not iterable')
  failure.stack = 'TypeError: page.resources is not iterable\n    at run (/private/dist/apps/api/src/tracks/trackRoutes.js:12:3)'
  const handler = vi.fn()
  const context = { error: vi.fn() } as unknown as InvocationContext
  const request = {} as HttpRequest
  const success = { status: 201, jsonBody: { ok: true } }
  const unavailable = { status: 503, jsonBody: { error: 'Unavailable.' } }
  handler.mockResolvedValueOnce(success).mockResolvedValueOnce(unavailable).mockRejectedValueOnce(failure)
  registerHttp('boundaryTest', { route: 'trackforge/boundary-test', authLevel: 'function', methods: ['POST'], handler })
  const options = vi.mocked(app.http).mock.calls.at(-1)?.[1]
  if (!options) throw new Error('Missing registered handler.')
  expect(options).toMatchObject({ authLevel: 'function', methods: ['POST'], route: 'trackforge/boundary-test' })
  expect(await options.handler(request, context)).toBe(success)
  expect(await options.handler(request, context)).toBe(unavailable)
  expect(context.error).not.toHaveBeenCalled()
  await expect(options.handler(request, context)).rejects.toBe(failure)
  expect(handler).toHaveBeenLastCalledWith(request, context)
  expect(context.error).toHaveBeenCalledExactlyOnceWith('Unhandled Azure HTTP function exception',
    expect.stringContaining('apps/api/src/tracks/trackRoutes.js:12:3'))
  expect(JSON.stringify(vi.mocked(context.error).mock.calls)).not.toContain('/private/')
})

it('keeps timer schedules and rethrows unexpected failures after safe logging', async () => {
  const failure = new Error('private account contents')
  const context = { error: vi.fn() } as unknown as InvocationContext
  const timer = {} as Timer
  const handler = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(failure)
  registerTimer('timerBoundaryTest', { schedule: '0 0 0 * * *', handler })
  const options = vi.mocked(app.timer).mock.calls.at(-1)?.[1]
  if (!options) throw new Error('Missing registered timer.')
  expect(options.schedule).toBe('0 0 0 * * *')
  await options.handler(timer, context)
  expect(context.error).not.toHaveBeenCalled()
  await expect(options.handler(timer, context)).rejects.toBe(failure)
  expect(context.error).toHaveBeenCalledExactlyOnceWith('Unhandled Azure timer function exception', expect.stringContaining('TF_BACKEND_EXCEPTION_V1'))
  expect(JSON.stringify(vi.mocked(context.error).mock.calls)).not.toContain('private account contents')
})

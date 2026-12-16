import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { createIncidentListHandler } from '../../src/admin/operations/incidentRoutes.js'
import { decodeIncidentRow, incidentQuery, incidentScope } from '../../src/admin/operations/incidentQuery.js'
import { decodeAzureIncidentResponse } from '../../src/admin/operations/azureIncidentReader.js'
import { ADMIN_ORIGIN } from '../../src/admin/adminIdentity.js'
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
const request = (body: unknown, origin = ADMIN_ORIGIN) => ({
  method: 'POST', headers: new Headers({ origin, authorization: 'Bearer valid' }),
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
  expect(query).toContain('take 26')
})

it('keeps samples and estimates distinct and rejects private or invalid projection fields', () => {
  const row = ['/api/trackforge/rewards/reconcile', 503, 2, 5, '2026-12-14T21:00:00Z', '2026-12-15T19:00:00Z']
  expect(decodeIncidentRow(row)).toMatchObject({ operation: 'Reward reconciliation', code: 503, observed: 2, estimated: 5 })
  expect(() => decodeIncidentRow(['private raw value', ...row.slice(1)])).toThrow()
  expect(() => decodeIncidentRow([row[0], 400, ...row.slice(2)])).toThrow()
  expect(() => decodeAzureIncidentResponse({ error: { code: 'PartialError' }, tables: [{ name: 'PrimaryResult', rows: [row] }] })).toThrow()
})

import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { adminHealthHandler, adminOperationsHealthHandler } from '../../src/admin/adminHealthRoutes.js'
import { ADMIN_ORIGIN } from '../../src/admin/adminIdentity.js'
import { verifyGoogleUser } from '../../src/auth/auth.js'

import { checkPlayersConnectivity } from '../../src/progression/repository.js'
vi.mock('../../src/progression/repository.js', () => ({ checkPlayersConnectivity: vi.fn() }))
vi.mock('../../src/infrastructure/config.js', () => ({ getConfig: vi.fn() }))
vi.mock('@azure/functions', () => ({ app: { http: vi.fn() } }))
vi.mock('../../src/auth/auth.js', () => ({ verifyGoogleUser: vi.fn() }))
beforeEach(() => {
  vi.stubEnv('TRACKFORGE_ADMIN_GOOGLE_CLIENT_ID', 'admin-audience')
  vi.stubEnv('TRACKFORGE_ADMIN_GOOGLE_SUB', '123')
  vi.mocked(verifyGoogleUser).mockResolvedValue('123')
  vi.mocked(checkPlayersConnectivity).mockResolvedValue(undefined)
})
afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks() })
const context = { error: vi.fn(), warn: vi.fn() } as unknown as InvocationContext
const request = (method = 'GET', origin = ADMIN_ORIGIN) => ({ method, headers: new Headers({ origin, authorization: 'Bearer valid' }) }) as HttpRequest

it('returns an authenticated liveness timestamp and rejects other origins, methods, and owners', async () => {
  expect(await adminHealthHandler(request(), context)).toMatchObject({ status: 200, jsonBody: { status: 'ok' } })
  expect(typeof (await adminHealthHandler(request(), context)).jsonBody?.checkedAt).toBe('number')
  expect(await adminHealthHandler(request('POST'), context)).toMatchObject({ status: 405 })
  expect(await adminHealthHandler(request('GET', 'https://other.example'), context)).toMatchObject({ status: 403 })
  vi.mocked(verifyGoogleUser).mockResolvedValue('456')
  expect(await adminHealthHandler(request(), context)).toMatchObject({ status: 403 })
})

it('keeps authenticated API reachability separate from failed storage and unavailable telemetry', async () => {
  const activityId = '4a23b871-b552-4bda-9b54-010604f03ef2'
  vi.mocked(checkPlayersConnectivity).mockRejectedValue(Object.assign(new Error('private storage details'), { code: 503, activityId }))
  const result = await adminOperationsHealthHandler(request('POST'), context)
  expect(result).toMatchObject({
    status: 200,
    jsonBody: {
      schemaVersion: 1,
      api: { status: 'reachable' },
      cosmos: { status: 'unavailable', reason: 'probe-failed' },
      telemetry: { status: 'unavailable' },
    },
  })
  expect(JSON.stringify(result)).not.toContain('private storage details')
  expect(JSON.stringify(result)).not.toContain(activityId)
  expect(context.error).toHaveBeenCalledExactlyOnceWith('Admin Cosmos metadata probe failed',
    expect.stringContaining(`"activityId":"${activityId}"`))
  expect(JSON.stringify(vi.mocked(context.error).mock.calls)).not.toContain('private storage details')
})

it('reports only metadata success and never probes for unauthorized requests', async () => {
  expect(await adminOperationsHealthHandler(request('POST', 'https://other.example'), context)).toMatchObject({ status: 403 })
  vi.mocked(verifyGoogleUser).mockResolvedValue('456')
  expect(await adminOperationsHealthHandler(request('POST'), context)).toMatchObject({ status: 403 })
  expect(checkPlayersConnectivity).not.toHaveBeenCalled()
  vi.mocked(verifyGoogleUser).mockResolvedValue('123')
  expect(await adminOperationsHealthHandler(request('POST'), context)).toMatchObject({
    status: 200, jsonBody: { cosmos: { status: 'healthy', source: 'players-container-metadata' } },
  })
})

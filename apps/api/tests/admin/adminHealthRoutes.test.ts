import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { adminHealthHandler } from '../../src/admin/adminHealthRoutes.js'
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
const context = { error: vi.fn() } as unknown as InvocationContext
const request = (method = 'GET', origin = ADMIN_ORIGIN) => ({ method, headers: new Headers({ origin, authorization: 'Bearer valid' }) }) as HttpRequest

it('returns an authenticated liveness timestamp and rejects other origins, methods, and owners', async () => {
  expect(await adminHealthHandler(request(), context)).toMatchObject({ status: 200, jsonBody: { status: 'ok' } })
  expect(typeof (await adminHealthHandler(request(), context)).jsonBody?.checkedAt).toBe('number')
  expect(await adminHealthHandler(request('POST'), context)).toMatchObject({ status: 405 })
  expect(await adminHealthHandler(request('GET', 'https://other.example'), context)).toMatchObject({ status: 403 })
  vi.mocked(verifyGoogleUser).mockResolvedValue('456')
  expect(await adminHealthHandler(request(), context)).toMatchObject({ status: 403 })
})

import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { adminFeatureLabHandler } from '../../src/admin/adminFeatureLabRoutes.js'
import { ADMIN_ORIGIN, isFeatureLabOwner } from '../../src/admin/adminIdentity.js'
import { verifyGoogleUser } from '../../src/auth/auth.js'
vi.mock('@azure/functions', () => ({ app: { http: vi.fn() } }))
vi.mock('../../src/auth/auth.js', () => ({ verifyGoogleUser: vi.fn() }))
beforeEach(() => {
  vi.stubEnv('TRACKFORGE_ADMIN_GOOGLE_CLIENT_ID', 'admin-audience')
  vi.stubEnv('TRACKFORGE_ADMIN_GOOGLE_SUB', '123')
  vi.stubEnv('TRACKFORGE_EVENT_CATALOG', '[]')
  vi.mocked(verifyGoogleUser).mockResolvedValue('123')
})
afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks() })
const context = { error: vi.fn() } as unknown as InvocationContext
const request = (method = 'GET', origin = ADMIN_ORIGIN) => ({ method, headers: new Headers({ origin }) }) as HttpRequest
it('only returns read-only preview data to the configured owner', async () => {
  expect(isFeatureLabOwner('123')).toBe(true)
  expect(isFeatureLabOwner('456')).toBe(false)
  expect(await adminFeatureLabHandler(request(), context)).toMatchObject({ status: 200, jsonBody: { seasonalEvents: [] } })
  expect(await adminFeatureLabHandler(request('POST'), context)).toMatchObject({ status: 405 })
  expect(await adminFeatureLabHandler(request('GET', 'https://other.example'), context)).toMatchObject({ status: 403 })
  vi.mocked(verifyGoogleUser).mockResolvedValue('456')
  expect(await adminFeatureLabHandler(request(), context)).toMatchObject({ status: 403 })
  vi.stubEnv('TRACKFORGE_ADMIN_GOOGLE_SUB', '')
  expect(isFeatureLabOwner('123')).toBe(false)
  expect(await adminFeatureLabHandler(request(), context)).toMatchObject({ status: 503 })
})

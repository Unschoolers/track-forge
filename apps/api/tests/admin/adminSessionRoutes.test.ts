import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { InvocationContext } from '@azure/functions'
import { testRequest } from '../httpScenario.js'
import { adminSessionHandler } from '../../src/admin/adminSessionRoutes.js'
import { ADMIN_ORIGIN, authorizeModerator } from '../../src/admin/adminIdentity.js'
import { verifyGoogleUser } from '../../src/auth/auth.js'
import { createAdminSession, authorizeAdminSession, useAdminProof } from '../../src/admin/adminSessions.js'

vi.mock('@azure/functions', () => ({ app: { http: vi.fn() } }))
vi.mock('../../src/auth/auth.js', () => ({ verifyGoogleUser: vi.fn() }))
vi.mock('../../src/infrastructure/config.js', () => ({ getConfig: () => ({}) }))
vi.mock('../../src/admin/adminSessions.js', () => ({
  adminSessionStore: vi.fn(() => ({})), createAdminSession: vi.fn(), authorizeAdminSession: vi.fn(), useAdminProof: vi.fn(),
}))
const context = { error: vi.fn() } as unknown as InvocationContext
function request(origin = ADMIN_ORIGIN, token = 'google.jwt.token', method = 'POST') {
  return testRequest(method, { headers: { origin, authorization: `Bearer ${token}` }, json: {} })
}
beforeEach(() => {
  vi.stubEnv('TRACKFORGE_ADMIN_GOOGLE_CLIENT_ID', 'admin-client')
  vi.stubEnv('TRACKFORGE_ADMIN_GOOGLE_SUB', '123')
  vi.mocked(verifyGoogleUser).mockResolvedValue('123')
})
afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks() })
it('only enrolls a Google-verified owner from the admin origin', async () => {
  const handler = adminSessionHandler('exchange')
  expect(await handler(request('https://other.example'), context)).toMatchObject({ status: 403 })
  vi.mocked(verifyGoogleUser).mockResolvedValueOnce('456')
  expect(await handler(request(), context)).toMatchObject({ status: 403 })
  expect(createAdminSession).not.toHaveBeenCalled()
  expect(await handler(request(), context)).toMatchObject({ status: 200 })
  expect(verifyGoogleUser).toHaveBeenLastCalledWith(expect.anything(), 'admin-client')
  expect(createAdminSession).toHaveBeenCalledWith(expect.anything(), { subject: '123', audience: 'admin-client' }, undefined)
})
it('passes only admin-session bearer tokens to the isolated store and checks owner configuration on every call', async () => {
  const token = `tfa1.admin-${'a'.repeat(32)}.${'b'.repeat(43)}`
  await authorizeModerator(request(ADMIN_ORIGIN, token))
  expect(authorizeAdminSession).toHaveBeenCalledWith(expect.anything(), { subject: '123', audience: 'admin-client' }, token)
  expect(verifyGoogleUser).not.toHaveBeenCalled()
  vi.stubEnv('TRACKFORGE_ADMIN_GOOGLE_SUB', '')
  await expect(authorizeModerator(request(ADMIN_ORIGIN, token))).rejects.toMatchObject({ status: 503 })
})
it('requires the admin origin before processing signed refresh or logout', async () => {
  expect(await adminSessionHandler('refresh')(request('https://other.example'), context)).toMatchObject({ status: 403 })
  expect(useAdminProof).not.toHaveBeenCalled()
  expect(await adminSessionHandler('logout')(request(), context)).toMatchObject({ status: 204 })
  expect(useAdminProof).toHaveBeenCalledWith(expect.anything(), { subject: '123', audience: 'admin-client' }, 'logout', {})
})

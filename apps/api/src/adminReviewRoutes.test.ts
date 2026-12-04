import { afterEach, expect, it, vi } from 'vitest'
import type { HttpRequest } from '@azure/functions'
import { authorizeModerator } from './adminReviewRoutes.js'
import { verifyGoogleUser } from './auth.js'
vi.mock('@azure/functions', () => ({ app: { http: vi.fn() } }))
vi.mock('./auth.js', () => ({ verifyGoogleUser: vi.fn(), gameUser: vi.fn() }))
vi.mock('./trackMarketplaceRoutes.js', () => ({ reviewCommunityReport: vi.fn() }))
afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks() })
it('fails closed without owner configuration and rejects a valid non-owner identity', async () => {
  const request = {} as HttpRequest
  vi.stubEnv('TRACKFORGE_ADMIN_GOOGLE_CLIENT_ID', '')
  vi.stubEnv('TRACKFORGE_ADMIN_GOOGLE_SUB', '')
  await expect(authorizeModerator(request)).rejects.toMatchObject({ status: 503 })
  vi.stubEnv('TRACKFORGE_ADMIN_GOOGLE_CLIENT_ID', 'admin-audience')
  vi.stubEnv('TRACKFORGE_ADMIN_GOOGLE_SUB', '123')
  vi.mocked(verifyGoogleUser).mockResolvedValueOnce('456').mockResolvedValueOnce('123')
  await expect(authorizeModerator(request)).rejects.toMatchObject({ status: 403 })
  await expect(authorizeModerator(request)).resolves.toBeUndefined()
  expect(verifyGoogleUser).toHaveBeenLastCalledWith(request, 'admin-audience')
})

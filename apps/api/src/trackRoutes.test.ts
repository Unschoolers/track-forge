import { afterEach, expect, it, vi } from 'vitest'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { trackBackupHandler } from './trackRoutes.js'
import { getConfig } from './config.js'
import { gameUser } from './auth.js'
import { cosmosTrackMetadata, privateTrackBlobs } from './trackStorage.js'
vi.mock('@azure/functions', () => ({ app: { http: vi.fn() } }))
vi.mock('./config.js', () => ({ getConfig: vi.fn() }))
vi.mock('./auth.js', () => ({ gameUser: vi.fn() }))
vi.mock('./trackStorage.js', () => ({ cosmosTrackMetadata: vi.fn(), privateTrackBlobs: vi.fn() }))
afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks() })
it.each([undefined, 'false', 'TRUE'])('fails closed before auth or storage for %s', async flag => {
  vi.stubEnv('TRACKFORGE_TRACKS_ENABLED', flag)
  for (const method of ['GET', 'POST', 'OPTIONS']) {
    const result = await trackBackupHandler({ method } as HttpRequest, {} as InvocationContext)
    expect(result).toMatchObject({ status: 404, jsonBody: { error: 'Not found.' } })
  }
  expect(getConfig).not.toHaveBeenCalled()
  expect(gameUser).not.toHaveBeenCalled()
  expect(cosmosTrackMetadata).not.toHaveBeenCalled()
  expect(privateTrackBlobs).not.toHaveBeenCalled()
})
it('requires an explicitly allowlisted verified subject before storage access', async () => {
  vi.stubEnv('TRACKFORGE_TRACKS_ENABLED', 'true')
  vi.stubEnv('TRACKFORGE_TRACK_PREVIEW_USERS', '222')
  vi.mocked(getConfig).mockReturnValue({ cosmosEndpoint: 'https://example.com/', databaseId: 'trackforge-prod', googleClientId: 'test' })
  vi.mocked(gameUser).mockResolvedValue('111')
  const result = await trackBackupHandler({ method: 'POST', headers: new Headers() } as HttpRequest, {} as InvocationContext)
  expect(result.status).toBe(403)
  expect(cosmosTrackMetadata).not.toHaveBeenCalled()
})

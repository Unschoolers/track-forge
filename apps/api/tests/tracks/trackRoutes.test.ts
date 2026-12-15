import { afterEach, expect, it, vi } from 'vitest'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { HttpError } from '../../src/http/http.js'
import { trackBackupHandler, trackHandler } from '../../src/tracks/trackRoutes.js'
import { getConfig } from '../../src/infrastructure/config.js'
import { gameUser } from '../../src/auth/auth.js'
import { cosmosTrackMetadata } from '../../src/tracks/trackStorage.js'
vi.mock('@azure/functions', () => ({ app: { http: vi.fn() } }))
vi.mock('../../src/infrastructure/config.js', () => ({ getConfig: vi.fn() }))
vi.mock('../../src/auth/auth.js', () => ({ gameUser: vi.fn() }))
vi.mock('../../src/tracks/trackStorage.js', () => ({ cosmosTrackMetadata: vi.fn() }))
afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks() })
it.each([undefined, 'false', 'TRUE'])('fails closed before auth or storage for %s', async flag => {
  vi.stubEnv('TRACKFORGE_ENABLED', flag)
  for (const method of ['GET', 'POST', 'OPTIONS']) {
    const result = await trackBackupHandler({ method, headers: new Headers() } as HttpRequest, {} as InvocationContext)
    expect(result.status).toBe(method === 'OPTIONS' ? 204 : 503)
    if (method !== 'OPTIONS') expect(result.jsonBody).toEqual({ error: 'Cloud service temporarily unavailable.' })
  }
  expect(getConfig).not.toHaveBeenCalled()
  expect(gameUser).not.toHaveBeenCalled()
  expect(cosmosTrackMetadata).not.toHaveBeenCalled()
})
it('requires authentication before storage access', async () => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.mocked(getConfig).mockReturnValue({ cosmosEndpoint: 'https://example.com/', databaseId: 'trackforge-prod', googleClientId: 'test' })
  vi.mocked(gameUser).mockRejectedValueOnce(new HttpError(401, 'Google sign-in required.'))
  const result = await trackBackupHandler({ method: 'POST', headers: new Headers() } as HttpRequest, {} as InvocationContext)
  expect(result.status).toBe(401)
  expect(cosmosTrackMetadata).not.toHaveBeenCalled()
})
it('allows every authenticated subject to list their own tracks', async () => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.mocked(getConfig).mockReturnValue({ cosmosEndpoint: 'https://example.com/', databaseId: 'trackforge-prod', googleClientId: 'test' })
  const list = vi.fn(async (_owner: string) => ({ items: [] }))
  vi.mocked(cosmosTrackMetadata).mockReturnValue({ list } as unknown as ReturnType<typeof cosmosTrackMetadata>)
  for (const subject of ['111', '222']) {
    vi.mocked(gameUser).mockResolvedValue(subject)
    const result = await trackHandler('library')({ method: 'GET', headers: new Headers(), query: new URLSearchParams() } as unknown as HttpRequest, {} as InvocationContext)
    expect(result.status).toBe(200)
    expect(list).toHaveBeenLastCalledWith(subject, undefined)
  }
})

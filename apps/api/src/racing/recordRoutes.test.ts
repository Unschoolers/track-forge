import { afterEach, expect, it, vi } from 'vitest'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { HttpError } from '../http/http.js'
import { recordHandler } from './recordRoutes.js'
import { getConfig } from '../infrastructure/config.js'
import { gameUser } from '../auth/auth.js'
import { commitVerifiedRaceRecord } from './raceRecordStorage.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import type { VerifiedRace } from './raceRecords.js'

vi.mock('@azure/functions', () => ({ app: { http: vi.fn() } }))
vi.mock('../infrastructure/config.js', () => ({ getConfig: vi.fn() }))
vi.mock('../auth/auth.js', () => ({ gameUser: vi.fn() }))
vi.mock('../infrastructure/cloudCosmos.js', () => ({ cosmosContainer: vi.fn() }))
afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks() })
const config = { cosmosEndpoint: 'https://example.com/', databaseId: 'trackforge-prod', googleClientId: 'test' }
const context = { error: vi.fn() } as unknown as InvocationContext

it.each([undefined, 'false', 'TRUE'])('requires the operational switch before auth or storage: %s', async flag => {
  vi.stubEnv('TRACKFORGE_ENABLED', flag)
  for (const action of ['leaderboard', 'ghost'] as const) {
    expect(await recordHandler(action)({ method: 'GET', headers: new Headers() } as HttpRequest, context)).toMatchObject({ status: 503 })
  }
  await expect(commitVerifiedRaceRecord(config, {} as VerifiedRace, 0)).rejects.toMatchObject({ status: 404 })
  expect(getConfig).not.toHaveBeenCalled()
  expect(gameUser).not.toHaveBeenCalled()
  expect(cosmosContainer).not.toHaveBeenCalled()
})
it('has no public submission handler and requires authentication', async () => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.mocked(getConfig).mockReturnValue(config)
  vi.mocked(gameUser).mockRejectedValueOnce(new HttpError(401, 'Google sign-in required.'))
  const request = (method: string) => ({ method, headers: new Headers(), query: new URLSearchParams() }) as unknown as HttpRequest
  expect((await recordHandler('leaderboard')(request('POST'), context)).status).toBe(405)
  expect((await recordHandler('ghost')(request('GET'), context)).status).toBe(401)
  expect(cosmosContainer).not.toHaveBeenCalled()
})

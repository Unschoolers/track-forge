import { afterEach, expect, it, vi } from 'vitest'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { recordHandler } from './recordRoutes.js'
import { getConfig } from './config.js'
import { gameUser } from './auth.js'
import { commitVerifiedRaceRecord } from './raceRecordStorage.js'
import { cosmosContainer } from './cloudCosmos.js'
import type { VerifiedRace } from './raceRecords.js'

vi.mock('@azure/functions', () => ({ app: { http: vi.fn() } }))
vi.mock('./config.js', () => ({ getConfig: vi.fn() }))
vi.mock('./auth.js', () => ({ gameUser: vi.fn() }))
vi.mock('./cloudCosmos.js', () => ({ cosmosContainer: vi.fn() }))
afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks() })
const config = { cosmosEndpoint: 'https://example.com/', databaseId: 'trackforge-prod', googleClientId: 'test' }
const context = { error: vi.fn() } as unknown as InvocationContext

it.each([undefined, 'false', 'TRUE'])('requires both flags before auth or storage: %s', async flag => {
  vi.stubEnv('TRACKFORGE_TRACKS_ENABLED', 'true')
  vi.stubEnv('TRACKFORGE_RECORDS_ENABLED', flag)
  for (const action of ['leaderboard', 'ghost'] as const) {
    expect(await recordHandler(action)({ method: 'GET' } as HttpRequest, context)).toMatchObject({ status: 404 })
  }
  await expect(commitVerifiedRaceRecord(config, {} as VerifiedRace, 0)).rejects.toMatchObject({ status: 404 })
  expect(getConfig).not.toHaveBeenCalled()
  expect(gameUser).not.toHaveBeenCalled()
  expect(cosmosContainer).not.toHaveBeenCalled()
})
it('has no public submission handler and rejects non-allowlisted accounts', async () => {
  vi.stubEnv('TRACKFORGE_TRACKS_ENABLED', 'true')
  vi.stubEnv('TRACKFORGE_RECORDS_ENABLED', 'true')
  vi.stubEnv('TRACKFORGE_TRACK_PREVIEW_USERS', '222')
  vi.mocked(getConfig).mockReturnValue(config)
  vi.mocked(gameUser).mockResolvedValue('111')
  const request = (method: string) => ({ method, headers: new Headers(), query: new URLSearchParams() }) as unknown as HttpRequest
  expect((await recordHandler('leaderboard')(request('POST'), context)).status).toBe(405)
  expect((await recordHandler('ghost')(request('GET'), context)).status).toBe(403)
  expect(cosmosContainer).not.toHaveBeenCalled()
})

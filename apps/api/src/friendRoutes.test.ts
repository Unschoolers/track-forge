import { afterEach, expect, it, vi } from 'vitest'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { friendsHandler } from './friendRoutes.js'
import { inboxHandler } from './inboxRoutes.js'
import { gameUser } from './auth.js'
import { getConfig } from './config.js'
import { listFriends } from './friendService.js'
import { listInbox } from './inboxStore.js'
import { HttpError } from './http.js'

vi.mock('@azure/functions', () => ({ app: { http: vi.fn() } }))
vi.mock('./auth.js', () => ({ gameUser: vi.fn() }))
vi.mock('./config.js', () => ({ getConfig: vi.fn() }))
vi.mock('./friendService.js', () => ({ listFriends: vi.fn(), findFriendName: vi.fn(), requestFriend: vi.fn(), actOnFriend: vi.fn() }))
vi.mock('./inboxStore.js', () => ({ listInbox: vi.fn(), markInboxRead: vi.fn(), claimInboxGift: vi.fn() }))
vi.mock('./playerPresence.js', () => ({ notePlayerConnection: vi.fn() }))

const config = { cosmosEndpoint: 'https://example.com/', databaseId: 'trackforge-prod', googleClientId: 'test' }
const context = { error: vi.fn() } as unknown as InvocationContext
const request = (query = '') => ({ method: 'GET', headers: new Headers(), query: new URLSearchParams(query) }) as HttpRequest

afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks() })

it.each([undefined, 'false', 'true'])('allows authenticated Friends regardless of legacy flag %s', async flag => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.stubEnv('TRACKFORGE_FRIENDS_ENABLED', flag)
  vi.mocked(getConfig).mockReturnValue(config)
  vi.mocked(gameUser).mockResolvedValue('123')
  vi.mocked(listFriends).mockResolvedValue([])
  expect(await friendsHandler(request(), context)).toMatchObject({ status: 200, jsonBody: { items: [] } })
  expect(listFriends).toHaveBeenCalledWith(config, '123', expect.any(Number))
})

it('keeps cloud maintenance and authentication checks', async () => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'false')
  expect((await friendsHandler(request(), context)).status).toBe(503)
  expect(gameUser).not.toHaveBeenCalled()
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.mocked(getConfig).mockReturnValue(config)
  vi.mocked(gameUser).mockRejectedValueOnce(new HttpError(401, 'Sign-in required.'))
  expect((await friendsHandler(request(), context)).status).toBe(401)
  expect(listFriends).not.toHaveBeenCalled()
})

it.each([['', false, false], ['friends=1&challenges=1', false, false], ['v=2', false, false], ['v=2&friends=1', true, false], ['v=2&challenges=1', false, true], ['v=2&friends=1&challenges=1', true, true]])('only projects social events for compatible clients: %s', async (query, includeFriends, includeChallenges) => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.stubEnv('TRACKFORGE_FRIENDS_ENABLED', 'false')
  vi.stubEnv('TRACKFORGE_TRACK_CHALLENGES_ENABLED', 'false')
  vi.mocked(getConfig).mockReturnValue(config)
  vi.mocked(gameUser).mockResolvedValue('123')
  vi.mocked(listInbox).mockResolvedValue({ items: [], unread: 0 })
  expect((await inboxHandler(request(query), context)).status).toBe(200)
  expect(listInbox).toHaveBeenCalledWith(config, '123', expect.any(Number), undefined, new URLSearchParams(query).get('v') === '2', includeChallenges, includeFriends)
})

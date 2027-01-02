import { testContext, testRequest } from '../httpScenario.js'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { friendsHandler } from '../../src/social/friendRoutes.js'
import { inboxHandler } from '../../src/social/inboxRoutes.js'
import { registeredGameUser } from '../../src/auth/auth.js'
import { getConfig } from '../../src/infrastructure/config.js'
import { listFriends, findFriendName, creatorFriend } from '../../src/social/friendService.js'
import { listInbox } from '../../src/social/inboxStore.js'
import { listPendingGiftCount } from '../../src/progression/giftHistory.js'
import { SHOP_PROTOCOL_HEADER, SHOP_PROTOCOL_VERSION } from '../../../../src/domain/progression/shopProtocol.js'
import { HttpError } from '../../src/http/http.js'

vi.mock('@azure/functions', () => ({ app: { http: vi.fn() } }))
vi.mock('../../src/auth/auth.js', () => ({ registeredGameUser: vi.fn() }))
vi.mock('../../src/infrastructure/config.js', () => ({ getConfig: vi.fn() }))
vi.mock('../../src/social/friendService.js', () => ({ listFriends: vi.fn(), findFriendName: vi.fn(), requestFriend: vi.fn(), actOnFriend: vi.fn(), creatorFriend: vi.fn() }))
vi.mock('../../src/social/inboxStore.js', () => ({ listInbox: vi.fn(), markInboxRead: vi.fn(), claimInboxGift: vi.fn() }))
vi.mock('../../src/progression/giftHistory.js', () => ({ listPendingGiftCount: vi.fn() }))
vi.mock('../../src/auth/playerPresence.js', () => ({ notePlayerConnection: vi.fn() }))

const config = { cosmosEndpoint: 'https://example.com/', databaseId: 'trackforge-prod', googleClientId: 'test' }
const context = testContext()
const request = (query = '') => testRequest('GET', { query })

afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks() })

it.each([undefined, 'false', 'true'])('allows authenticated Friends regardless of legacy flag %s', async flag => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.stubEnv('TRACKFORGE_FRIENDS_ENABLED', flag)
  vi.mocked(getConfig).mockReturnValue(config)
  vi.mocked(registeredGameUser).mockResolvedValue('123')
  vi.mocked(listFriends).mockResolvedValue([])
  expect(await friendsHandler(request(), context)).toMatchObject({ status: 200, jsonBody: { items: [] } })
  expect(listFriends).toHaveBeenCalledWith(config, '123', expect.any(Number), expect.any(Function))
})

it('logs optional profile failures once per request without exposing the provider message', async () => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.mocked(getConfig).mockReturnValue(config)
  vi.mocked(registeredGameUser).mockResolvedValue('123')
  vi.mocked(listFriends).mockImplementation(async (_config, _owner, _now, report) => {
    report(Object.assign(new Error('private details'), { statusCode: 503 }))
    report(new Error('Invalid friend presence.'))
    return []
  })
  expect((await friendsHandler(request(), context)).status).toBe(200)
  expect(context.error).toHaveBeenCalledExactlyOnceWith('Friend profile details unavailable.', expect.stringContaining('"status":503'))
  expect(JSON.stringify(vi.mocked(context.error).mock.calls)).not.toContain('private details')
})

it('keeps cloud maintenance and authentication checks', async () => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'false')
  expect((await friendsHandler(request(), context)).status).toBe(503)
  expect(registeredGameUser).not.toHaveBeenCalled()
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.mocked(getConfig).mockReturnValue(config)
  vi.mocked(registeredGameUser).mockRejectedValueOnce(new HttpError(401, 'Sign-in required.'))
  expect((await friendsHandler(request(), context)).status).toBe(401)
  expect(listFriends).not.toHaveBeenCalled()
})

it.each([['', false, false], ['friends=1&challenges=1', false, false], ['v=2', false, false], ['v=2&friends=1', true, false], ['v=2&challenges=1', false, true], ['v=2&friends=1&challenges=1', true, true]])('only projects social events for compatible clients: %s', async (query, includeFriends, includeChallenges) => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.stubEnv('TRACKFORGE_FRIENDS_ENABLED', 'false')
  vi.stubEnv('TRACKFORGE_TRACK_CHALLENGES_ENABLED', 'false')
  vi.mocked(getConfig).mockReturnValue(config)
  vi.mocked(registeredGameUser).mockResolvedValue('123')
  vi.mocked(listInbox).mockResolvedValue({ items: [], unread: 0 })
  expect((await inboxHandler(request(query), context)).status).toBe(200)
  expect(listPendingGiftCount).not.toHaveBeenCalled()
  expect(listInbox).toHaveBeenCalledWith(config, '123', expect.any(Number), { before: undefined, announcements: new URLSearchParams(query).get('v') === '2', challenges: includeChallenges, friends: includeFriends, unreadOnly: false })
})

it('distinguishes successful exact-name lookup, unavailable player and infrastructure failure', async () => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.mocked(getConfig).mockReturnValue(config)
  vi.mocked(registeredGameUser).mockResolvedValue('123')
  const lookup = () => testRequest('POST', { json: { action: 'find', name: 'Fwenk' } })
  vi.mocked(findFriendName).mockResolvedValueOnce('Fwenk').mockRejectedValueOnce(new HttpError(404, 'Player unavailable.')).mockRejectedValueOnce(new Error('Storage failure'))
  expect(await friendsHandler(lookup(), context)).toMatchObject({ status: 200, jsonBody: { name: 'Fwenk' } })
  expect(findFriendName).toHaveBeenCalledWith(config, '123', 'Fwenk')
  expect(await friendsHandler(lookup(), context)).toMatchObject({ status: 404, jsonBody: { error: 'Player unavailable.' } })
  expect(await friendsHandler(lookup(), context)).toMatchObject({ status: 503, jsonBody: { error: 'Friends unavailable.' } })
})

it.each(['creator-status', 'creator-request'])('routes %s through authenticated publication identity', async action => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.mocked(getConfig).mockReturnValue(config)
  vi.mocked(registeredGameUser).mockResolvedValue('123')
  const trackId = 'a'.repeat(64)
  const friend = { id: '00000000-0000-4000-8000-000000000001', name: 'Racer', state: 'outgoing' as const }
  vi.mocked(creatorFriend).mockResolvedValue(friend)
  const post = testRequest('POST', { json: { action, trackId } })
  expect(await friendsHandler(post, context)).toMatchObject({ status: 200, jsonBody: { friend } })
  expect(creatorFriend).toHaveBeenCalledWith(config, '123', trackId, expect.any(Number), { request: action === 'creator-request', notify: expect.any(Function) })
})

it('routes badge-only reads through authenticated inbox projection and rejects cursors', async () => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.mocked(getConfig).mockReturnValue(config)
  vi.mocked(registeredGameUser).mockResolvedValue('123')
  vi.mocked(listInbox).mockResolvedValue({ items: [], unread: 3 })
  expect(await inboxHandler(request('v=2&friends=1&challenges=1&unreadOnly=1'), context)).toMatchObject({ status: 200, jsonBody: { items: [], unread: 3 } })
  expect(listInbox).toHaveBeenCalledWith(config, '123', expect.any(Number), { before: undefined, announcements: true, challenges: true, friends: true, unreadOnly: true })
  expect(listPendingGiftCount).not.toHaveBeenCalled()
  vi.mocked(listInbox).mockClear()
  expect((await inboxHandler(request(`unreadOnly=1&before=1800000000000:${'a'.repeat(64)}`), context)).status).toBe(400)
  expect(listInbox).not.toHaveBeenCalled()
})


it('denies guest social access before reading Friends or Inbox', async () => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.mocked(getConfig).mockReturnValue(config)
  vi.mocked(registeredGameUser).mockRejectedValue(new HttpError(403, 'Secure your account.'))
  expect((await friendsHandler(request(), context)).status).toBe(403)
  expect((await inboxHandler(request('v=2&unreadOnly=1&badge=1'), context)).status).toBe(403)
  expect(listPendingGiftCount).not.toHaveBeenCalled()
  expect(listFriends).not.toHaveBeenCalled()
  expect(listInbox).not.toHaveBeenCalled()
})

describe('Home badge counts', () => {
  const badgeQuery = 'v=2&friends=1&challenges=1&unreadOnly=1&badge=1'
  function authenticate() {
    vi.stubEnv('TRACKFORGE_ENABLED', 'true')
    vi.mocked(getConfig).mockReturnValue(config)
    vi.mocked(registeredGameUser).mockResolvedValue('123')
  }

  it.each([false, true])('returns all aggregate counts and honors Light trails support (%s)', async includeLightTrails => {
    authenticate()
    vi.mocked(listInbox).mockResolvedValue({ items: [], unread: 8, pendingFriendCount: 2 })
    vi.mocked(listPendingGiftCount).mockResolvedValue(42)
    const headers = includeLightTrails ? { [SHOP_PROTOCOL_HEADER]: SHOP_PROTOCOL_VERSION } : undefined
    const result = await inboxHandler(testRequest('GET', { query: badgeQuery, ...(headers ? { headers } : {}) }), context)
    expect(result).toMatchObject({ status: 200 })
    expect(result.jsonBody).toEqual({ unread: 8, pendingGiftCount: 42, pendingFriendCount: 2 })
    expect(registeredGameUser).toHaveBeenCalledTimes(1)
    expect(listInbox).toHaveBeenCalledExactlyOnceWith(config, '123', expect.any(Number),
      { before: undefined, announcements: true, challenges: true, friends: true, unreadOnly: true })
    expect(listPendingGiftCount).toHaveBeenCalledExactlyOnceWith(config, '123', vi.mocked(listInbox).mock.calls[0]?.[2],
      { version: 2, includeLightTrails })
  })

  it('rejects badge requests without v2 unread-only mode or with a cursor', async () => {
    authenticate()
    for (const query of ['v=2&badge=1', 'unreadOnly=1&badge=1', `${badgeQuery}&before=1800000000000:${'a'.repeat(64)}`]) {
      expect((await inboxHandler(request(query), context)).status).toBe(400)
    }
    expect(listInbox).not.toHaveBeenCalled()
    expect(listPendingGiftCount).not.toHaveBeenCalled()
  })

  it('returns a successful count independently and keeps deletion a hard error', async () => {
    authenticate()
    vi.mocked(listInbox).mockResolvedValueOnce({ items: [], unread: 0, pendingFriendCount: 3 }).mockRejectedValueOnce(new Error('Cosmos error'))
      .mockResolvedValueOnce({ items: [], unread: 8 })
    vi.mocked(listPendingGiftCount).mockRejectedValueOnce(new HttpError(503, 'Cosmos error')).mockResolvedValueOnce(0)
      .mockRejectedValueOnce(new HttpError(410, 'This account is being deleted.'))
    const inboxOnly = await inboxHandler(request(badgeQuery), context)
    expect(inboxOnly.status).toBe(200)
    expect(inboxOnly.jsonBody).toEqual({ unread: 0, pendingFriendCount: 3 })
    const giftsOnly = await inboxHandler(request(badgeQuery), context)
    expect(giftsOnly.status).toBe(200)
    expect(giftsOnly.jsonBody).toEqual({ pendingGiftCount: 0 })
    expect(await inboxHandler(request(badgeQuery), context)).toMatchObject({ status: 410, jsonBody: { error: 'This account is being deleted.' } })
  })
})

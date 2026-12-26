import { beforeEach, expect, it, vi } from 'vitest'
import { listFriends, creatorFriend, requestFriend } from '../../src/social/friendService.js'
import type { ApiConfig } from '../../src/infrastructure/config.js'
import { readProgress } from '../../src/progression/repository.js'
import { requireAccountNotDeleting } from '../../src/account/accountDeletionStore.js'
import { readGuestIdentity } from '../../src/auth/identityStore.js'
import { resolveChallengeRecipient } from '../../src/auth/playerNames.js'
import type { SocialNotificationPublisher } from '../../src/notifications/notificationEvents.js'
import { friendEdges, mutateFriendship } from '../../src/social/friendRepository.js'

vi.mock('../../src/auth/identityStore.js', () => ({ readGuestIdentity: vi.fn() }))
vi.mock('../../src/social/friendRepository.js', () => ({ friendEdges: vi.fn(), mutateFriendship: vi.fn() }))
vi.mock('../../src/account/accountDeletionStore.js', () => ({ requireAccountNotDeleting: vi.fn() }))
vi.mock('../../src/auth/playerNames.js', () => ({ registeredPlayerName: async () => 'Racer', resolveChallengeRecipient: vi.fn() }))
vi.mock('../../src/moderation/publicContentSafety.js', () => ({
  creatorSafetyKey: (id: string) => id,
  cosmosPublicContentSafety: () => ({ blocked: async () => [], suspendedAmong: async () => new Set() }),
}))
vi.mock('../../src/progression/repository.js', () => ({ readProgress: vi.fn(async () => null) }))
const readPresence = vi.fn<() => Promise<{ resource: unknown }>>(async () => ({ resource: undefined }))
vi.mock('../../src/infrastructure/cloudCosmos.js', () => ({
  cosmosContainer: () => ({ item: () => ({ read: readPresence }) }),
}))

const notify = vi.fn<SocialNotificationPublisher>(async () => undefined)
vi.mock('../../src/marketplace/trackMarketplace.js', () => ({
  cosmosTrackMarketplace: vi.fn(),
  TrackMarketplace: class { async resolveCreator() { return '222' } },
}))

const config: ApiConfig = { cosmosEndpoint: 'https://example.test/', databaseId: 'test', googleClientId: 'test' }
beforeEach(() => vi.resetAllMocks())

it('projects the stable player ID only for accepted friends without exposing account IDs', async () => {
  vi.mocked(friendEdges).mockResolvedValue([
    { id: 'accepted-edge', peer: 'example-account', state: 'accepted', createdAt: 1 },
    { id: 'incoming-edge', peer: 'incoming-account', state: 'incoming', createdAt: 1 },
    { id: 'outgoing-edge', peer: 'outgoing-account', state: 'outgoing', createdAt: 1 },
  ])
  const friends = await listFriends(config, 'owner-account', 100, vi.fn())
  expect(friends).toEqual([
    { id: 'accepted-edge', name: 'Racer', state: 'accepted', playerReference: 'TF-0519BBC2FF73DD43A6FA5ECB' },
    { id: 'incoming-edge', name: 'Racer', state: 'incoming' },
    { id: 'outgoing-edge', name: 'Racer', state: 'outgoing' },
  ])
  expect(JSON.stringify(friends)).not.toMatch(/example-account|incoming-account|outgoing-account|owner-account/)
  expect(await listFriends(config, 'other-owner', 200, vi.fn())).toEqual(friends)
})

it('does not expose an unregistered guest even to a registered friend', async () => {
  const peer = `guest_${'a'.repeat(32)}`
  const identity = { id: 'guest-identity' as const, userId: peer, state: 'active' as const, lastActiveAt: 1, _etag: '1' }
  vi.mocked(friendEdges).mockResolvedValue([{ id: 'edge', peer, state: 'accepted', createdAt: 1 }])
  vi.mocked(readGuestIdentity).mockResolvedValueOnce({ ...identity, kind: 'guest' })
  expect(await listFriends(config, '123', 100, vi.fn())).toEqual([])
  vi.mocked(readGuestIdentity).mockResolvedValueOnce({ ...identity, kind: 'registered' })
  expect(await listFriends(config, '123', 100, vi.fn())).toHaveLength(1)
})

it('keeps an accepted friend and the remaining profile details when an optional read fails', async () => {
  vi.mocked(friendEdges).mockResolvedValue([{ id: 'edge', peer: '222', state: 'accepted', createdAt: 1 }])
  const failure = new Error('Invalid Track Forge progress document.')
  vi.mocked(readProgress).mockRejectedValueOnce(failure)
  readPresence.mockResolvedValueOnce({ resource: { userId: '222', kind: 'inbox-presence', lastConnectedAt: 86_400_000 } })
  const report = vi.fn()
  const friends = await listFriends(config, '111', 100, report)
  expect(friends).toMatchObject([{ id: 'edge', state: 'accepted', lastActiveDay: 1 }])
  expect(friends[0]).not.toHaveProperty('avatar')
  expect(report).toHaveBeenCalledExactlyOnceWith(failure)
})

it('omits failed presence data and still returns the accepted relationship', async () => {
  vi.mocked(friendEdges).mockResolvedValueOnce([{ id: 'edge', peer: '222', state: 'accepted', createdAt: 1 }])
  const failure = new Error('Invalid friend presence.')
  readPresence.mockRejectedValueOnce(failure)
  const report = vi.fn()
  const friends = await listFriends(config, '111', 100, report)
  expect(friends).toMatchObject([{ id: 'edge', state: 'accepted', name: 'Racer' }])
  expect(friends[0]).not.toHaveProperty('lastActiveDay')
  expect(readProgress).toHaveBeenCalledWith(config, '222')
  expect(report).toHaveBeenCalledExactlyOnceWith(failure)
})

it('keeps visibility checks mandatory even when optional profile data is unavailable', async () => {
  vi.mocked(friendEdges).mockResolvedValue([{ id: 'edge', peer: '222', state: 'accepted', createdAt: 1 }])
  const failure = new Error('Visibility unavailable')
  vi.mocked(requireAccountNotDeleting).mockRejectedValueOnce(failure)
  await expect(listFriends(config, '111', 100, vi.fn())).rejects.toBe(failure)
  expect(readProgress).not.toHaveBeenCalled()
})

it('uses a committed request for both delivery and creator status without a post-commit read', async () => {
  const edge = { id: 'stable-edge', peer: '222', state: 'outgoing' as const, createdAt: 100 }
  vi.mocked(resolveChallengeRecipient).mockResolvedValueOnce('222')
  vi.mocked(mutateFriendship).mockResolvedValue(edge)
  vi.mocked(friendEdges).mockRejectedValue(new Error('Read unavailable after commit'))
  await requestFriend(config, '111', 'racer', 100, notify)
  await expect(creatorFriend(config, '111', 'track-id', 101, { request: true, notify })).resolves.toEqual({
    id: edge.id, name: 'Racer', state: 'outgoing',
  })
  expect(friendEdges).not.toHaveBeenCalled()
  expect(notify).toHaveBeenCalledTimes(2)
  expect(notify).toHaveBeenLastCalledWith({
    type: 'friend_request.received', id: edge.id, recipientId: edge.peer, occurredAt: edge.createdAt, variables: {},
  })
})

it('returns an existing incoming relationship without sending a reverse notification', async () => {
  const edge = { id: 'incoming-edge', peer: '222', state: 'incoming' as const, createdAt: 100 }
  vi.mocked(mutateFriendship).mockResolvedValueOnce(edge)
  await expect(creatorFriend(config, '111', 'track-id', 101, { request: true, notify })).resolves.toEqual({
    id: edge.id, name: 'Racer', state: 'incoming',
  })
  expect(friendEdges).not.toHaveBeenCalled()
  expect(notify).not.toHaveBeenCalled()
})

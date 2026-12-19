import { expect, it, vi } from 'vitest'
import { listFriends } from '../../src/social/friendService.js'
import type { ApiConfig } from '../../src/infrastructure/config.js'
import { readGuestIdentity } from '../../src/auth/identityStore.js'
import { friendEdges } from '../../src/social/friendRepository.js'

vi.mock('../../src/auth/identityStore.js', () => ({ readGuestIdentity: vi.fn() }))
vi.mock('../../src/social/friendRepository.js', () => ({ friendEdges: vi.fn(), mutateFriendship: vi.fn() }))
vi.mock('../../src/account/accountDeletionStore.js', () => ({ requireAccountNotDeleting: vi.fn() }))
vi.mock('../../src/auth/playerNames.js', () => ({ registeredPlayerName: async () => 'Racer', resolveChallengeRecipient: vi.fn() }))
vi.mock('../../src/moderation/publicContentSafety.js', () => ({
  creatorSafetyKey: (id: string) => id,
  cosmosPublicContentSafety: () => ({ blocked: async () => [], suspendedAmong: async () => new Set() }),
}))
vi.mock('../../src/progression/repository.js', () => ({ readProgress: async () => null }))
vi.mock('../../src/infrastructure/cloudCosmos.js', () => ({
  cosmosContainer: () => ({ item: () => ({ read: async () => ({ resource: undefined }) }) }),
}))

it('projects the stable player ID only for accepted friends without exposing account IDs', async () => {
  vi.mocked(friendEdges).mockResolvedValue([
    { id: 'accepted-edge', peer: 'example-account', state: 'accepted', createdAt: 1 },
    { id: 'incoming-edge', peer: 'incoming-account', state: 'incoming', createdAt: 1 },
    { id: 'outgoing-edge', peer: 'outgoing-account', state: 'outgoing', createdAt: 1 },
  ])
  const friends = await listFriends({} as ApiConfig, 'owner-account', 100)
  expect(friends).toEqual([
    { id: 'accepted-edge', name: 'Racer', state: 'accepted', playerReference: 'TF-0519BBC2FF73DD43A6FA5ECB' },
    { id: 'incoming-edge', name: 'Racer', state: 'incoming' },
    { id: 'outgoing-edge', name: 'Racer', state: 'outgoing' },
  ])
  expect(JSON.stringify(friends)).not.toMatch(/example-account|incoming-account|outgoing-account|owner-account/)
  expect(await listFriends({} as ApiConfig, 'other-owner', 200)).toEqual(friends)
})

it('does not expose an unregistered guest even to a registered friend', async () => {
  const peer = `guest_${'a'.repeat(32)}`
  const identity = { id: 'guest-identity' as const, userId: peer, state: 'active' as const, lastActiveAt: 1, _etag: '1' }
  vi.mocked(friendEdges).mockResolvedValue([{ id: 'edge', peer, state: 'accepted', createdAt: 1 }])
  vi.mocked(readGuestIdentity).mockResolvedValueOnce({ ...identity, kind: 'guest' })
  expect(await listFriends({} as ApiConfig, '123', 100)).toEqual([])
  vi.mocked(readGuestIdentity).mockResolvedValueOnce({ ...identity, kind: 'registered' })
  expect(await listFriends({} as ApiConfig, '123', 100)).toHaveLength(1)
})

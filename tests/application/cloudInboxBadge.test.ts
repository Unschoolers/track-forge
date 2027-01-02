import { expect, it, vi } from 'vitest'
import { CloudProgressClient } from '@/application/progression/cloudProgress'
import { cloudIdentity } from '../fixtures/scenarioCloudProgress'

async function connectBadgeClient() {
  const transport = vi.fn<typeof fetch>(async () => Response.json({
    userId: '1001', progress: null, inboxAllowed: true, friendsAllowed: true, trackChallengesAllowed: true,
  }))
  const client = new CloudProgressClient('https://game.example/api', cloudIdentity(), transport)
  await client.signIn()
  transport.mockClear()
  return { client, transport }
}

it('loads all Home badge counts through one authenticated unread-only request', async () => {
  const { client, transport } = await connectBadgeClient()
  transport.mockResolvedValueOnce(Response.json({ unread: 8, pendingGiftCount: 42, pendingFriendCount: 2 }))
  await expect(client.inboxBadge(new AbortController().signal)).resolves.toEqual({ unread: 8, pendingGiftCount: 42, pendingFriendCount: 2 })
  expect(transport).toHaveBeenCalledExactlyOnceWith(
    'https://game.example/api/trackforge/inbox?v=2&challenges=1&friends=1&unreadOnly=1&badge=1',
    expect.objectContaining({ method: 'GET', credentials: 'omit', signal: expect.any(AbortSignal),
      headers: { 'X-TrackForge-Shop': '2', Authorization: 'Bearer google-id-token' } }),
  )
})

it.each([
  [{ items: [], unread: 3 }, { unread: 3 }],
  [{ unread: 3, pendingGiftCount: -1 }, { unread: 3 }],
  [{ unread: 9, pendingGiftCount: 0 }, { pendingGiftCount: 0 }],
  [{ unread: 3, pendingFriendCount: 9 }, { unread: 3 }],
  [{ pendingFriendCount: 0 }, { pendingFriendCount: 0 }],
  [{ pendingFriendCount: 8 }, { pendingFriendCount: 8 }],
])('returns valid badge counts independently without a legacy-server follow-up', async (body, counts) => {
  const { client, transport } = await connectBadgeClient()
  transport.mockResolvedValueOnce(Response.json(body))
  await expect(client.inboxBadge()).resolves.toEqual(counts)
  expect(transport).toHaveBeenCalledTimes(1)
})

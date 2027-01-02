import { describe, expect, it, vi, afterEach } from 'vitest'
import { messageFor, listInbox, markInboxRead, claimInboxGift } from '../../src/social/inboxStore.js'
import { readProgress, readPaintTransaction, changeProgressWithReceipt } from '../../src/progression/repository.js'
import { activeAnnouncements, liveAnnouncement, type Announcement } from '../../src/admin/adminInboxStore.js'
import { cosmosContainer } from '../../src/infrastructure/cloudCosmos.js'
import { friendRequestEvents } from '../../src/social/friendService.js'
import { listTrackChallengeEvents } from '../../src/social/trackChallengeStore.js'
import { INBOX_RETENTION_MS, inboxAction } from '../../../../src/domain/progression/inbox.js'
import { createProgress } from '../../src/progression/progress.js'
import { weeklyCup, weeklyCupId } from '../../../../src/domain/race/cupLeaderboard.js'

vi.mock('../../src/infrastructure/cloudCosmos.js', () => ({ cosmosContainer: vi.fn() }))
vi.mock('../../src/social/friendService.js', () => ({ friendRequestEvents: vi.fn() }))
vi.mock('../../src/social/trackChallengeStore.js', () => ({ listTrackChallengeEvents: vi.fn() }))
vi.mock('../../src/progression/repository.js', () => ({ readProgress: vi.fn(), readPaintTransaction: vi.fn(), changeProgressWithReceipt: vi.fn() }))
vi.mock('../../src/admin/adminInboxStore.js', () => ({ activeAnnouncements: vi.fn(), liveAnnouncement: vi.fn(), announcementEvent: (row: Announcement) => ({ kind: 'admin-announcement', announcementId: row.id, title: row.title, body: row.body, sprayCans: row.sprayCans, claimed: false, ...(row.challenge ? { challenge: row.challenge } : {}) }) }))
afterEach(() => vi.resetAllMocks())
const config = { databaseId: 'trackforge-prod', cosmosEndpoint: 'https://cosmos.example/', googleClientId: 'test' }
const now = 1_800_000_000_000
const receipt = { id: 'paint:quest:daily:123:finish', kind: 'paint-transaction', schemaVersion: 1, economyVersion: 1,
  sequence: 3, timestamp: now, type: 'quest-reward', sourceId: 'quest:daily:123:finish', delta: { blue: 2 } }

function event() {
  return { sourceId: receipt.id, createdAt: now, event: { kind: 'quest-reward' as const, receiptId: receipt.id, paintCans: 2 } }
}

describe('automated inbox', () => {
  it('uses stable event IDs and never renews expiration on reconciliation', () => {
    const first = messageFor('123', event(), now)
    const later = messageFor('123', event(), now + 1000)
    expect(first?.id).toBe(later?.id)
    expect(first?.expiresAt).toBe(now + INBOX_RETENTION_MS)
    expect(later?.ttl).toBe(7_775_999)
    expect(messageFor('123', event(), now + INBOX_RETENTION_MS)).toBeNull()
    expect(messageFor('123', event(), now - 1)).toBeNull()
  })

  it('uses the authenticated partition and preserves expiry when reading', async () => {
    const row = messageFor('123', event(), now)
    if (!row) throw new Error('Missing message fixture')
    const replace = vi.fn(async () => undefined)
    const item = vi.fn(() => ({ read: async () => ({ resource: { ...row, _etag: 'v1' } }), replace }))
    vi.mocked(cosmosContainer).mockReturnValue({ item } as unknown as ReturnType<typeof cosmosContainer>)
    await markInboxRead(config, '123', row.id, now + 5000)
    expect(item).toHaveBeenCalledWith(row.id, '123')
    expect(replace).toHaveBeenCalledWith(expect.objectContaining({ readAt: now + 5000, expiresAt: row.expiresAt, ttl: 7_775_995 }),
      { accessCondition: { type: 'IfMatch', condition: 'v1' } })
  })
})

describe('lazy inbox projection and gift authorization', () => {
  const broadcastId = 'b4311ce9-984a-4f0a-9158-1e7b91a0b307'
  const broadcast: Announcement = { id: broadcastId, userId: 'admin-announcements-v1', kind: 'admin-announcement',
    createdAt: now, expiresAt: now + INBOX_RETENTION_MS, ttl: INBOX_RETENTION_MS / 1000,
    state: 'sent', title: 'Hi', body: 'Enjoy', sprayCans: 2, audience: 1, delivered: 0, snapshotId: 'snapshot' }
  const gift = messageFor('123', { event: { kind: 'admin-announcement', announcementId: broadcastId, title: 'Hi', body: 'Enjoy', sprayCans: 2, claimed: false }, sourceId: broadcastId, createdAt: now }, now)
  if (!gift) throw new Error('Missing gift fixture')
  const id = gift.id
  function setup(eligible: boolean) {
    const states: { id: string; readAt: number }[] = []
    const create = vi.fn(async (row: { id: string; readAt: number }) => { states.push(row) })
    vi.mocked(readProgress).mockResolvedValue(null)
    vi.mocked(friendRequestEvents).mockResolvedValue([])
    vi.mocked(listTrackChallengeEvents).mockResolvedValue([])
    vi.mocked(activeAnnouncements).mockResolvedValue(eligible ? [broadcast] : [])
    vi.mocked(readPaintTransaction).mockResolvedValue(null)
    vi.mocked(cosmosContainer).mockImplementation((_config, name) => ({
      items: { create, query: () => ({ fetchAll: async () => ({ resources: name === 'players' ? [receipt] : states }) }) },
      item: () => ({ read: async () => ({ resource: undefined }) }),
    }) as unknown as ReturnType<typeof cosmosContainer>)
    return { create, states }
  }
  it('does not write delivery documents on inbox reads and persists read state only on interaction', async () => {
    const store = setup(true)
    const page = await listInbox(config, '123', now, { announcements: true })
    expect(page.items).toHaveLength(1)
    expect(page.unread).toBe(1)
    expect(store.create).not.toHaveBeenCalled()
    await markInboxRead(config, '123', id, now + 1000)
    expect(store.create).toHaveBeenCalledOnce()
    expect(store.states[0]).toMatchObject({ id, readAt: now + 1000 })
    expect(store.states[0]).not.toHaveProperty('event')
    expect((await listInbox(config, '123', now + 1000, { announcements: true })).unread).toBe(0)
    expect(store.create).toHaveBeenCalledOnce()
  })
  it('projects live challenges only in the frozen audience inbox and routes them to quests', async () => {
    setup(true)
    const challenge = { objective: 'win' as const, car: 'blue' as const, target: 2, durationHours: 72, rewardColor: 'violet' as const, rewardCount: 3 }
    vi.mocked(activeAnnouncements).mockResolvedValue([{ ...broadcast, sprayCans: 0, challenge }])
    const page = await listInbox(config, '123', now, { announcements: true })
    const message = page.items[0]
    expect(message?.event).toMatchObject({ kind: 'admin-announcement', announcementId: broadcastId, challenge })
    if (!message) throw new Error('Missing live challenge')
    expect(inboxAction(message.event)).toEqual({ kind: 'view-quests' })
  })
  it('returns the same unread count without page hydration or gift receipt reads', async () => {
    const store = setup(true)
    const summary = await listInbox(config, '123', now, { announcements: true, challenges: true, friends: true, unreadOnly: true })
    expect(summary).toEqual({ items: [], unread: 1, pendingFriendCount: 0 })
    expect(readPaintTransaction).not.toHaveBeenCalled()
    expect(store.create).not.toHaveBeenCalled()
    const page = await listInbox(config, '123', now, { announcements: true, challenges: true, friends: true })
    expect(page.unread).toBe(summary.unread)
    expect(page.items).toHaveLength(1)
    expect(readPaintTransaction).toHaveBeenCalledOnce()
    await markInboxRead(config, '123', id, now + 1000)
    vi.mocked(readPaintTransaction).mockClear()
    expect(await listInbox(config, '123', now + 1000, { announcements: true, challenges: true, friends: true, unreadOnly: true })).toEqual({ items: [], unread: 0, pendingFriendCount: 0 })
    expect(readPaintTransaction).not.toHaveBeenCalled()
  })
  it('acknowledges projected friend requests without a dedicated feature switch', async () => {
    const store = setup(false)
    const relationshipId = 'b4311ce9-984a-4f0a-9158-1e7b91a0b307'
    vi.mocked(friendRequestEvents).mockResolvedValue([{
      event: { kind: 'friend-request', sender: 'Racer', relationshipId },
      sourceId: relationshipId,
      createdAt: now,
    }])
    const page = await listInbox(config, '123', now, { announcements: true, friends: true })
    expect(page.unread).toBe(1)
    const message = page.items[0]
    if (!message) throw new Error('Missing friend request')
    expect(message.event).toMatchObject({ kind: 'friend-request', relationshipId })
    expect(store.create).not.toHaveBeenCalled()
    await markInboxRead(config, '123', message.id, now + 1000)
    expect(store.create).toHaveBeenCalledOnce()
    expect(store.states[0]).toMatchObject({ id: message.id, readAt: now + 1000 })
    expect((await listInbox(config, '123', now + 1000, { announcements: true, friends: true })).unread).toBe(0)
    const summary = { announcements: true, friends: true, unreadOnly: true }
    expect(await listInbox(config, '123', now + 1000, summary)).toEqual({ items: [], unread: 0, pendingFriendCount: 1 })
    vi.mocked(friendRequestEvents).mockResolvedValue([])
    expect(await listInbox(config, '123', now + 1000, summary)).toEqual({ items: [], unread: 0, pendingFriendCount: 0 })
  })
  it('saturates pending friend count separately and omits it for clients without Friends', async () => {
    setup(false)
    vi.mocked(friendRequestEvents).mockResolvedValue(Array.from({ length: 10 }, (_, i) => {
      const relationshipId = `b4311ce9-984a-4f0a-9158-1e7b91a0b30${i}`
      return { event: { kind: 'friend-request' as const, sender: 'Racer', relationshipId }, sourceId: relationshipId, createdAt: now }
    }))
    expect(await listInbox(config, '123', now, { unreadOnly: true })).toEqual({ items: [], unread: 0 })
    expect(friendRequestEvents).not.toHaveBeenCalled()
    expect(await listInbox(config, '123', now, { friends: true, unreadOnly: true })).toEqual({ items: [], unread: 8, pendingFriendCount: 8 })
    expect(friendRequestEvents).toHaveBeenCalledExactlyOnceWith(config, '123', now)
  })
  it('excludes historic quest receipts from pages and unread counts while retaining announcements and cup results', async () => {
    setup(true)
    const week = weeklyCupId(now) - 7
    const award = { week, car: weeklyCup(week).car, rank: 1, entrants: 10, revealed: false }
    vi.mocked(readProgress).mockResolvedValue({ ...createProgress('123', now), racerCards: [award] })
    const page = await listInbox(config, '123', now, { announcements: true })
    expect(page.items.map(item => item.event.kind)).toEqual(['admin-announcement', 'cup-result'])
    expect(page.unread).toBe(2)
    expect(page.nextBefore).toBeUndefined()
    expect(cosmosContainer).not.toHaveBeenCalledWith(config, 'players')
    const legacyPage = await listInbox(config, '123', now)
    expect(legacyPage.items.map(item => item.event.kind)).toEqual(['cup-result'])
    expect(legacyPage.unread).toBe(1)
  })
  it('rejects gifts outside the snapshot and after retraction', async () => {
    setup(false)
    await expect(claimInboxGift(config, '123', id, now)).rejects.toThrow('Gift unavailable')
    setup(true)
    vi.mocked(liveAnnouncement).mockResolvedValue(undefined)
    await expect(claimInboxGift(config, '123', id, now)).rejects.toThrow('Gift no longer available')
    expect(changeProgressWithReceipt).not.toHaveBeenCalled()
  })
  it('returns the newly committed gift receipt without deriving rewards from the wallet', async () => {
    setup(true)
    vi.mocked(liveAnnouncement).mockResolvedValue(broadcast)
    const transaction = { id: `paint:inbox:${broadcastId}`, kind: 'paint-transaction' as const,
      schemaVersion: 1 as const, economyVersion: 1 as const, sequence: 2, timestamp: now,
      type: 'inbox-gift' as const, sourceId: `inbox:${broadcastId}`, delta: { silver: 1, blue: 1 } }
    vi.mocked(changeProgressWithReceipt).mockResolvedValue({ progress: createProgress('123', now), transaction })
    expect(await claimInboxGift(config, '123', id, now)).toEqual(transaction)
    expect(changeProgressWithReceipt).toHaveBeenCalledOnce()
  })
  it('does not execute a second inventory mutation when the durable receipt exists', async () => {
    setup(true)
    vi.mocked(readPaintTransaction).mockResolvedValue({ id: `paint:inbox:${broadcastId}`, kind: 'paint-transaction',
      schemaVersion: 1, economyVersion: 1, sequence: 2, timestamp: now, type: 'inbox-gift',
      sourceId: `inbox:${broadcastId}`, delta: { blue: 2 } })
    const committed = await claimInboxGift(config, '123', id, now)
    expect(committed).toMatchObject({ type: 'inbox-gift', sourceId: `inbox:${broadcastId}`, delta: { blue: 2 } })
    expect(readPaintTransaction).toHaveBeenCalledWith(config, '123', `paint:inbox:${broadcastId}`)
    expect(changeProgressWithReceipt).not.toHaveBeenCalled()
  })
})

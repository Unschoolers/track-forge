import { describe, expect, it, vi, afterEach } from 'vitest'
import { messageFor, questEvent, markInboxRead, claimInboxGift } from './inboxStore.js'
import { readPaintTransaction, changeProgressWithReceipt } from './repository.js'
import { liveAnnouncement } from './adminInboxStore.js'
import { cosmosContainer } from './cloudCosmos.js'
import { INBOX_RETENTION_MS } from '../../../src/domain/progression/inbox.js'

vi.mock('./cloudCosmos.js', () => ({ cosmosContainer: vi.fn() }))
vi.mock('./repository.js', () => ({ readProgress: vi.fn(), readPaintTransaction: vi.fn(), changeProgressWithReceipt: vi.fn() }))
vi.mock('./adminInboxStore.js', () => ({ activeAnnouncements: vi.fn(), liveAnnouncement: vi.fn() }))
afterEach(() => vi.resetAllMocks())
const config = { databaseId: 'trackforge-prod', cosmosEndpoint: 'https://cosmos.example/', googleClientId: 'test' }
const now = 1_800_000_000_000
const receipt = { id: 'paint:quest:daily:123:finish', kind: 'paint-transaction', schemaVersion: 1, economyVersion: 1,
  sequence: 3, timestamp: now, type: 'quest-reward', sourceId: 'quest:daily:123:finish', delta: { 'blue-common': 2 } }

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

  it('does not turn purchases or invalid transactions into reward messages', () => {
    expect(questEvent({ ...receipt, type: 'paint-purchase' })).toBeNull()
    expect(questEvent({ ...receipt, delta: {} })).toBeNull()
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

describe('inbox gift authorization', () => {
  const broadcastId = 'b4311ce9-984a-4f0a-9158-1e7b91a0b307'
  const id = now + ':' + 'a'.repeat(64)
  function recipient(userId: string) {
    vi.mocked(cosmosContainer).mockReturnValue({ item: () => ({
      read: async () => ({ resource: { id, userId, kind: 'inbox-message', schemaVersion: 1, broadcastId, expiresAt: now + 10000 } })
    }) } as unknown as ReturnType<typeof cosmosContainer>)
  }
  it('rejects gifts from a different account and retracted broadcasts', async () => {
    recipient('456')
    await expect(claimInboxGift(config, '123', id, now)).rejects.toThrow('Gift unavailable')
    recipient('123')
    vi.mocked(readPaintTransaction).mockResolvedValue(null)
    vi.mocked(liveAnnouncement).mockResolvedValue(undefined)
    await expect(claimInboxGift(config, '123', id, now)).rejects.toThrow('Gift no longer available')
    expect(changeProgressWithReceipt).not.toHaveBeenCalled()
  })
  it('does not execute a second inventory mutation when the durable receipt exists', async () => {
    recipient('123')
    vi.mocked(readPaintTransaction).mockResolvedValue({ id: 'paint:inbox:' + broadcastId, kind: 'paint-transaction',
      schemaVersion: 1, economyVersion: 1, sequence: 2, timestamp: now, type: 'inbox-gift',
      sourceId: 'inbox:' + broadcastId, delta: { blue: 2 } })
    await claimInboxGift(config, '123', id, now)
    expect(readPaintTransaction).toHaveBeenCalledWith(config, '123', 'paint:inbox:' + broadcastId)
    expect(changeProgressWithReceipt).not.toHaveBeenCalled()
  })
})

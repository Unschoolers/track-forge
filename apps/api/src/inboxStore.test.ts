import { describe, expect, it, vi, afterEach } from 'vitest'
import { messageFor, questEvent, markInboxRead } from './inboxStore.js'
import { cosmosContainer } from './cloudCosmos.js'
import { INBOX_RETENTION_MS } from '../../../src/domain/progression/inbox.js'

vi.mock('./cloudCosmos.js', () => ({ cosmosContainer: vi.fn() }))
vi.mock('./repository.js', () => ({ readProgress: vi.fn() }))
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

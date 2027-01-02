import { beforeEach, expect, it, vi } from 'vitest'
import { decodeGiftHistoryPage, decodeGiftView } from '../../../../src/domain/progression/giftWire.js'
import { requireAccountNotDeleting } from '../../src/account/accountDeletionStore.js'
import { cosmosContainer } from '../../src/infrastructure/cloudCosmos.js'
import type { ApiConfig } from '../../src/infrastructure/config.js'
import { giftHistoryPage, listGiftHistory, listPendingGiftCount, publicGift } from '../../src/progression/giftHistory.js'
import { createPaintGift } from '../../src/progression/paintGiftRecord.js'
import { createProgress } from '../../src/progression/progress.js'
import { readProgress } from '../../src/progression/repository.js'

vi.mock('../../src/infrastructure/cloudCosmos.js', () => ({ cosmosContainer: vi.fn() }))
vi.mock('../../src/account/accountDeletionStore.js', () => ({ requireAccountNotDeleting: vi.fn() }))
vi.mock('../../src/progression/repository.js', async importOriginal => ({
  ...await importOriginal<typeof import('../../src/progression/repository.js')>(), readProgress: vi.fn(),
}))

const config = {} as ApiConfig
const userId = '111'
const now = Date.UTC(2026, 11, 17)
const key = 'a'.repeat(32)
const gift = { ...createPaintGift(userId, { key, rewardKind: 'random-spray-can', quantity: 3 }, now), _etag: 'etag' }
const player = { ...createProgress(userId, now), _etag: 'etag' }
const fetchNext = vi.fn()
const fetchAll = vi.fn()
const query = vi.fn()

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(readProgress).mockResolvedValue(player)
  query.mockImplementation((spec: { query: string }) => spec.query.includes('COUNT(1)') ? { fetchAll } : { fetchNext })
  fetchAll.mockResolvedValue({ resources: [0] })
  vi.mocked(cosmosContainer).mockReturnValue({ items: { query } } as unknown as ReturnType<typeof cosmosContainer>)
  fetchNext.mockResolvedValue({ resources: [] })
})

it('projects only public fields and reveals random selection only after claim', () => {
  const issued = publicGift(gift, now)
  expect(issued).toEqual({ key, rewardKind: 'random-spray-can', quantity: 3, status: 'issued', issuedAt: now, expiresAt: gift.expiresAt })
  expect(publicGift(gift, gift.expiresAt)).toEqual({ ...issued, status: 'expired' })
  const claimed = publicGift({ ...gift, status: 'claimed', claimedAt: now + 1, message: 'Enjoy!' }, now + 2)
  expect(claimed).toEqual({ ...issued, status: 'claimed', claimedAt: now + 1, message: 'Enjoy!', selection: gift.selection })
  expect(publicGift({ ...gift, status: 'revoked', revokedAt: now + 1 }, now + 2)).toMatchObject({ status: 'revoked', revokedAt: now + 1 })
})

it('validates wire data and rejects hidden random selections and inconsistent timestamps', () => {
  const issued = publicGift(gift, now)
  expect(decodeGiftView({ ...issued, selection: gift.selection })).toBeUndefined()
  expect(decodeGiftView({ ...issued, status: 'claimed', claimedAt: gift.expiresAt })).toBeUndefined()
  expect(decodeGiftView({ ...issued, message: ' '.repeat(501) })).toBeUndefined()
  expect(decodeGiftHistoryPage({ items: [issued, issued] })).toBeUndefined()
  expect(decodeGiftHistoryPage({ items: [issued], nextCursor: 'bad!' })).toBeUndefined()
})

function row(number: number) {
  const itemKey = number.toString(16).padStart(32, '0')
  return { ...gift, key: itemKey, id: `gift:${itemKey}` }
}

it('validates page bounds, ownership and descending timestamps while allowing ties', () => {
  expect(giftHistoryPage([row(2), row(1)], userId, now).items).toHaveLength(2)
  expect(() => giftHistoryPage(Array.from({ length: 26 }, (_, i) => row(i)), userId, now)).toThrow()
  expect(() => giftHistoryPage([row(1), row(1)], userId, now)).toThrow()
  expect(() => giftHistoryPage([row(1), { ...row(2), issuedAt: now + 1 }], userId, now)).toThrow()
  expect(() => giftHistoryPage([{ ...row(1), userId: '222' }], userId, now)).toThrow()
  expect(() => giftHistoryPage([{ ...row(1), selection: {} }], userId, now)).toThrow()
})

it('continues equal-timestamp pages within the owner partition without exposing the owner', async () => {
  fetchNext.mockResolvedValueOnce({ resources: [row(2)], continuationToken: 'opaque-token' })
    .mockResolvedValueOnce({ resources: [row(1)] })
  const first = await listGiftHistory(config, userId, now)
  expect(first.nextCursor).toBeDefined()
  if (!first.nextCursor) throw new Error('Expected a continuation.')
  const second = await listGiftHistory(config, userId, now, first.nextCursor)
  expect(second.items[0]?.key).toBe(row(1).key)
  expect(second.nextCursor).toBeUndefined()
  expect(query).toHaveBeenLastCalledWith(expect.objectContaining({
    query: expect.stringContaining('ORDER BY c.issuedAt DESC'),
  }), { partitionKey: userId, maxItemCount: 25, continuationToken: 'opaque-token' })
  expect(requireAccountNotDeleting).toHaveBeenCalledTimes(4)
  await expect(listGiftHistory(config, '222', now, first.nextCursor)).rejects.toMatchObject({ status: 400 })
})

it('preserves continuation for an empty Cosmos page', async () => {
  fetchNext.mockResolvedValue({ resources: [], continuationToken: 'next' })
  const page = await listGiftHistory(config, userId, now)
  expect(page.items).toEqual([])
  expect(page.nextCursor).toBeDefined()
})

it('rejects invalid cursors and deletion before reading or returning history', async () => {
  await expect(listGiftHistory(config, userId, now, 'bad!')).rejects.toMatchObject({ status: 400 })
  expect(query).not.toHaveBeenCalled()
  vi.mocked(readProgress).mockResolvedValueOnce(player)
    .mockResolvedValueOnce({ ...player, accountDeletionRequestedAt: now })
  await expect(listGiftHistory(config, userId, now)).rejects.toMatchObject({ status: 410 })
  vi.mocked(readProgress).mockResolvedValue({ ...player, accountDeletionRequestedAt: now })
  query.mockClear()
  await expect(listGiftHistory(config, userId, now)).rejects.toMatchObject({ status: 410 })
  expect(query).not.toHaveBeenCalled()
})

it('returns no history for an uninitialized or erased account', async () => {
  vi.mocked(readProgress).mockResolvedValue(null)
  await expect(listGiftHistory(config, userId, now)).resolves.toEqual({ items: [] })
  expect(query).not.toHaveBeenCalled()
})

it('counts only live issued gifts in the owner partition on the first player page', async () => {
  fetchAll.mockResolvedValue({ resources: [42] })
  fetchNext.mockResolvedValueOnce({ resources: [], continuationToken: 'next' })
    .mockResolvedValueOnce({ resources: [] })
  const first = await listGiftHistory(config, userId, now, undefined, true)
  expect(first.pendingCount).toBe(42)
  expect(query).toHaveBeenCalledWith(expect.objectContaining({
    query: expect.stringContaining('c.status = @issued AND c.expiresAt > @now'),
    parameters: expect.arrayContaining([{ name: '@issued', value: 'issued' }, { name: '@now', value: now }]),
  }), { partitionKey: userId })
  if (!first.nextCursor) throw new Error('Expected a continuation.')
  const second = await listGiftHistory(config, userId, now, first.nextCursor, true)
  expect(second.pendingCount).toBeUndefined()
  expect(fetchAll).toHaveBeenCalledTimes(1)
  expect(decodeGiftHistoryPage(first)?.pendingCount).toBe(42)
  expect(decodeGiftHistoryPage({ items: [], pendingCount: -1 })).toBeUndefined()
})

it('rejects invalid counts and fences deletion after counting', async () => {
  fetchAll.mockResolvedValueOnce({ resources: [-1] })
  await expect(listGiftHistory(config, userId, now, undefined, true)).rejects.toThrow('Invalid pending gift count.')
  vi.mocked(readProgress).mockResolvedValueOnce(player)
    .mockResolvedValueOnce({ ...player, accountDeletionRequestedAt: now })
  await expect(listGiftHistory(config, userId, now, undefined, true)).rejects.toMatchObject({ status: 410 })
})

it('filters Shop receipts before paging and counting and scopes continuation to the protocol', async () => {
  const old = row(1)
  const shop = { id: `gift:${row(2).key}`, key: row(2).key, userId, _etag: 'etag', ttl: -1, schemaVersion: 1,
    kind: 'shop-gift', rewardKind: 'shop-coins', quantity: 75, status: 'issued', issuedAt: now, expiresAt: gift.expiresAt }
  const legacyRead = vi.fn().mockResolvedValue({ resources: [old], continuationToken: 'legacy' })
  const shopRead = vi.fn().mockResolvedValueOnce({ resources: [shop], continuationToken: 'mixed' })
    .mockResolvedValueOnce({ resources: [old] })
  query.mockImplementation((spec: { query: string }) => {
    const expanded = spec.query.includes('@shop')
    if (spec.query.includes('COUNT(1)')) return { fetchAll: async () => ({ resources: [expanded ? 2 : 1] }) }
    return { fetchNext: expanded ? shopRead : legacyRead }
  })
  const legacy = await listGiftHistory(config, userId, now, undefined, true)
  const modern = await listGiftHistory(config, userId, now, undefined, { version: 2, includePendingCount: true })
  expect(legacy.items.map(item => item.key)).toEqual([old.key])
  expect(legacy.pendingCount).toBe(1)
  expect(modern.items).toEqual([{ key: shop.key, rewardKind: 'shop-coins', quantity: 75,
    status: 'issued', issuedAt: now, expiresAt: gift.expiresAt }])
  expect(modern.pendingCount).toBe(2)
  expect(decodeGiftHistoryPage(modern)).toBeUndefined()
  expect(decodeGiftHistoryPage(modern, 2)).toEqual(modern)
  if (!legacy.nextCursor || !modern.nextCursor) throw new Error('Expected both continuations.')
  await expect(listGiftHistory(config, userId, now, legacy.nextCursor, { version: 2 })).rejects.toMatchObject({ status: 400 })
  await expect(listGiftHistory(config, userId, now, modern.nextCursor)).rejects.toMatchObject({ status: 400 })
  await expect(listGiftHistory(config, '222', now, modern.nextCursor, { version: 2 })).rejects.toMatchObject({ status: 400 })
  const second = await listGiftHistory(config, userId, now, modern.nextCursor, { version: 2 })
  expect(second.items.map(item => item.key)).toEqual([old.key])
})

it('hides Light trails gifts from older v2 clients before paging and counting', async () => {
  const old = row(1)
  const trail = { id: `gift:${row(2).key}`, key: row(2).key, userId, _etag: 'etag', ttl: -1, schemaVersion: 1,
    kind: 'shop-gift', rewardKind: 'shop-cosmetic', shopKey: { car: 'blue', item: 'lightTrails' }, offerRevision: 1,
    status: 'issued', issuedAt: now, expiresAt: gift.expiresAt }
  query.mockImplementation((spec: { query: string }) => {
    const filtered = spec.query.includes('c.shopKey.item != @lightTrails')
    if (spec.query.includes('COUNT(1)')) return { fetchAll: async () => ({ resources: [filtered ? 1 : 2] }) }
    return { fetchNext: async () => ({ resources: filtered ? [old] : [trail, old], continuationToken: 'next' }) }
  })
  const legacy = await listGiftHistory(config, userId, now, undefined, { version: 2, includeLightTrails: false, includePendingCount: true })
  const current = await listGiftHistory(config, userId, now, undefined, { version: 2, includeLightTrails: true, includePendingCount: true })
  expect(legacy.items.map(item => item.key)).toEqual([old.key])
  expect(legacy.pendingCount).toBe(1)
  expect(current.items[0]).toMatchObject({ key: trail.key, shopKey: trail.shopKey })
  expect(current.pendingCount).toBe(2)
  expect(query).toHaveBeenCalledWith(expect.objectContaining({
    parameters: expect.arrayContaining([{ name: '@lightTrails', value: 'lightTrails' }]),
    query: expect.stringContaining('NOT IS_DEFINED(c.shopKey.item)'),
  }), expect.any(Object))
  expect(giftHistoryPage([trail, old], userId, now, 2, false).items.map(item => item.key)).toEqual([old.key])
  await expect(listGiftHistory(config, userId, now, legacy.nextCursor, { version: 2, includeLightTrails: true })).rejects.toMatchObject({ status: 400 })
  await expect(listGiftHistory(config, userId, now, current.nextCursor, { version: 2, includeLightTrails: false })).rejects.toMatchObject({ status: 400 })
})

it.each([
  { version: 1, includeLightTrails: false, shop: false, filterTrails: false },
  { version: 2, includeLightTrails: false, shop: true, filterTrails: true },
  { version: 2, includeLightTrails: true, shop: true, filterTrails: false },
] as const)('reads only the filtered pending aggregate for $version / Light trails $includeLightTrails', async options => {
  fetchAll.mockResolvedValue({ resources: [42] })
  await expect(listPendingGiftCount(config, userId, now, options)).resolves.toBe(42)
  expect(query).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    query: expect.stringContaining('SELECT VALUE COUNT(1)'),
    parameters: expect.arrayContaining([{ name: '@issued', value: 'issued' }, { name: '@now', value: now }]),
  }), { partitionKey: userId })
  const spec = query.mock.calls[0]?.[0]
  expect(spec.query.includes('@shop')).toBe(options.shop)
  expect(spec.query.includes('c.shopKey.item != @lightTrails')).toBe(options.filterTrails)
  expect(fetchNext).not.toHaveBeenCalled()
  expect(fetchAll).toHaveBeenCalledTimes(1)
  expect(vi.mocked(requireAccountNotDeleting).mock.calls).toEqual([[config, userId], [config, userId]])
  expect(readProgress).toHaveBeenCalledTimes(2)
})

it('never queries gifts for a missing or deletion-pending owner and never returns counts after deletion', async () => {
  const options = { version: 2, includeLightTrails: true } as const
  vi.mocked(readProgress).mockResolvedValueOnce(null)
    .mockResolvedValueOnce({ ...player, accountDeletionRequestedAt: now })
  await expect(listPendingGiftCount(config, userId, now, options)).resolves.toBe(0)
  await expect(listPendingGiftCount(config, userId, now, options)).rejects.toMatchObject({ status: 410 })
  expect(query).not.toHaveBeenCalled()
  vi.mocked(readProgress).mockResolvedValueOnce(player).mockResolvedValueOnce({ ...player, accountDeletionRequestedAt: now })
  fetchAll.mockResolvedValue({ resources: [42] })
  await expect(listPendingGiftCount(config, userId, now, options)).rejects.toMatchObject({ status: 410 })
  expect(fetchAll).toHaveBeenCalledTimes(1)
  expect(fetchNext).not.toHaveBeenCalled()
})

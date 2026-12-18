import { beforeEach, expect, it, vi } from 'vitest'
import { decodeGiftHistoryPage, decodeGiftView } from '../../../../src/domain/progression/giftWire.js'
import { requireAccountNotDeleting } from '../../src/account/accountDeletionStore.js'
import { cosmosContainer } from '../../src/infrastructure/cloudCosmos.js'
import type { ApiConfig } from '../../src/infrastructure/config.js'
import { giftHistoryPage, listGiftHistory, publicGift } from '../../src/progression/giftHistory.js'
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
const fetchAll = vi.fn()
const query = vi.fn()

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(readProgress).mockResolvedValue(null)
  query.mockReturnValue({ fetchAll })
  vi.mocked(cosmosContainer).mockReturnValue({ items: { query } } as unknown as ReturnType<typeof cosmosContainer>)
  fetchAll.mockResolvedValue({ resources: [] })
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
  expect(decodeGiftHistoryPage({ items: [issued], nextCursor: 'bad' })).toBeUndefined()
})

function row(number: number) {
  const itemKey = number.toString(16).padStart(32, '0')
  return { ...gift, key: itemKey, id: `gift:${itemKey}` }
}

it('uses a stable exclusive key cursor and validates the lookahead row', () => {
  const rows = Array.from({ length: 26 }, (_, index) => row(26 - index))
  const page = giftHistoryPage(rows, userId, now)
  expect(page.items).toHaveLength(25)
  expect(page.nextCursor).toBe(row(2).key)
  expect(giftHistoryPage([row(1)], userId, now, page.nextCursor).items[0]?.key).toBe(row(1).key)
  expect(() => giftHistoryPage([row(1), row(2)], userId, now)).toThrow()
  expect(() => giftHistoryPage([{ ...row(1), userId: '222' }], userId, now)).toThrow()
  expect(() => giftHistoryPage([{ ...row(1), selection: {} }], userId, now)).toThrow()
})

it('queries only the owner partition with a bounded exclusive key range', async () => {
  fetchAll.mockResolvedValue({ resources: [row(1)] })
  const page = await listGiftHistory(config, userId, now, row(2).key)
  expect(page.items).toHaveLength(1)
  expect(query).toHaveBeenCalledWith(expect.objectContaining({
    query: expect.stringContaining('ORDER BY c.id DESC'),
    parameters: [{ name: '@lower', value: 'gift:' }, { name: '@upper', value: `gift:${row(2).key}` }],
  }), { partitionKey: userId, maxItemCount: 26 })
  expect(requireAccountNotDeleting).toHaveBeenCalledTimes(2)
})

it('rejects invalid cursors and account deletion before reading or returning history', async () => {
  await expect(listGiftHistory(config, userId, now, 'bad')).rejects.toMatchObject({ status: 400 })
  expect(query).not.toHaveBeenCalled()
  vi.mocked(readProgress).mockResolvedValueOnce(null)
    .mockResolvedValueOnce({ ...createProgress(userId, now), accountDeletionRequestedAt: now, _etag: 'etag' })
  await expect(listGiftHistory(config, userId, now)).rejects.toMatchObject({ status: 410 })
  vi.mocked(readProgress).mockResolvedValue({ ...createProgress(userId, now), accountDeletionRequestedAt: now, _etag: 'etag' })
  query.mockClear()
  await expect(listGiftHistory(config, userId, now)).rejects.toMatchObject({ status: 410 })
  expect(query).not.toHaveBeenCalled()
})

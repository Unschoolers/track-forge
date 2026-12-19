import { guestActivityFence } from '../../src/auth/guestActivityFence.js'
import { beforeEach, expect, it, vi } from 'vitest'
import { createProgress } from '../../src/progression/progress.js'
import { ensurePaintLedger, readProgress } from '../../src/progression/repository.js'
import { issuePaintGift, claimPaintGift } from '../../src/progression/paintGiftStore.js'
import { createPaintGift, decodePaintGiftRequest } from '../../src/progression/paintGiftRecord.js'
import { writePlayerOwnerBatch } from '../../src/infrastructure/playerOwnerBatch.js'
import { cosmosContainer } from '../../src/infrastructure/cloudCosmos.js'
import type { ApiConfig } from '../../src/infrastructure/config.js'

vi.mock('../../src/auth/guestActivityFence.js', () => ({ guestActivityFence: vi.fn() }))
vi.mock('../../src/infrastructure/cloudCosmos.js', () => ({ cosmosContainer: vi.fn() }))
vi.mock('../../src/infrastructure/playerOwnerBatch.js', () => ({ writePlayerOwnerBatch: vi.fn() }))
vi.mock('../../src/account/accountDeletionStore.js', () => ({ requireAccountNotDeleting: vi.fn() }))
vi.mock('../../src/progression/repository.js', async importOriginal => ({
  ...await importOriginal<typeof import('../../src/progression/repository.js')>(),
  readProgress: vi.fn(), ensurePaintLedger: vi.fn(),
}))

const config = {} as ApiConfig
const userId = '111'
const now = Date.UTC(2026, 11, 17)
const key = 'a'.repeat(32)
const request = { key, rewardKind: 'paint-can', color: 'cyan', quantity: 3 } as const
const gift = { ...createPaintGift(userId, request, now), _etag: 'gift-etag' }
const player = { ...createProgress(userId, now), paintSequence: 1, _etag: 'player-etag' }
const read = vi.fn()

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(cosmosContainer).mockReturnValue({ item: () => ({ read }) } as unknown as ReturnType<typeof cosmosContainer>)
  vi.mocked(readProgress).mockResolvedValue(player)
  vi.mocked(ensurePaintLedger).mockResolvedValue(player)
  vi.mocked(writePlayerOwnerBatch).mockResolvedValue(true)
  vi.mocked(guestActivityFence).mockResolvedValue([])
  read.mockResolvedValue({ resource: undefined })
})

it('accepts only registered colors and bounded integer quantities with no extra fields', () => {
  for (const raw of [
    { ...request, color: 'unknown' }, { ...request, quantity: 0 }, { ...request, quantity: 101 },
    { ...request, quantity: 1.5 }, { ...request, selection: { cyan: 3 } },
    { key, rewardKind: 'random-spray-can', quantity: 3, color: 'cyan' },
    { ...request, key: 'invalid' },
  ]) expect(() => decodePaintGiftRequest(raw)).toThrow()
  expect(decodePaintGiftRequest(request)).toEqual(request)
})

it('issues a fenced gift and rejects changing the payload on retry', async () => {
  await expect(issuePaintGift(config, userId, request, now)).resolves.toMatchObject({ selection: { cyan: 3 }, status: 'issued' })
  read.mockResolvedValue({ resource: gift })
  await expect(issuePaintGift(config, userId, request, now + 1)).resolves.toMatchObject({ issuedAt: now })
  await expect(issuePaintGift(config, userId, { ...request, quantity: 4 }, now)).rejects.toMatchObject({ status: 409 })
  expect(writePlayerOwnerBatch).toHaveBeenCalledTimes(1)
})

it('commits the exact wallet delta, paint receipt and gift claim in one fenced batch', async () => {
  read.mockResolvedValue({ resource: gift })
  await expect(claimPaintGift(config, userId, key, now + 1)).resolves.toMatchObject({ status: 'claimed' })
  const operations = vi.mocked(writePlayerOwnerBatch).mock.calls[0]?.[2]
  expect(operations).toContainEqual(expect.objectContaining({ operationType: 'Create',
    resourceBody: expect.objectContaining({ id: `paint:admin-gift:${key}`, type: 'inbox-gift', delta: { cyan: 3 }, sequence: 2 }) }))
  expect(operations).toContainEqual(expect.objectContaining({ operationType: 'Replace', id: 'progress', ifMatch: player._etag,
    resourceBody: expect.objectContaining({ ledger: expect.objectContaining({ inventory: expect.objectContaining({ cyan: 3 }) }), paintSequence: 2 }) }))
  expect(operations).toContainEqual(expect.objectContaining({ operationType: 'Patch', id: gift.id, ifMatch: gift._etag }))
  expect(operations?.slice(0, 2)).toEqual([
    expect.objectContaining({ operationType: 'Create' }), expect.objectContaining({ operationType: 'Delete' }),
  ])
})

it('preserves the issued random selection through a competing claim and retry', async () => {
  const random = { ...createPaintGift(userId, { key, rewardKind: 'random-spray-can', quantity: 100 }, now), _etag: 'random-etag' }
  read.mockResolvedValueOnce({ resource: random }).mockResolvedValue({ resource: { ...random, status: 'claimed', claimedAt: now + 1 } })
  vi.mocked(writePlayerOwnerBatch).mockResolvedValueOnce(false)
  await expect(claimPaintGift(config, userId, key, now + 2)).resolves.toMatchObject({ selection: random.selection, status: 'claimed' })
  expect(writePlayerOwnerBatch).toHaveBeenCalledTimes(1)
  expect(Object.values(random.selection).reduce((sum, count) => sum + (count ?? 0), 0)).toBe(100)
})

it('rejects expired, foreign, corrupt and deleting account gifts without granting', async () => {
  read.mockResolvedValue({ resource: gift })
  await expect(claimPaintGift(config, userId, key, gift.expiresAt)).rejects.toMatchObject({ status: 410 })
  await expect(claimPaintGift(config, '222', key, now)).rejects.toThrow('Invalid stored paint gift')
  read.mockResolvedValue({ resource: { ...gift, selection: { cyan: 2 } } })
  await expect(claimPaintGift(config, userId, key, now)).rejects.toThrow('Invalid stored paint gift')
  vi.mocked(readProgress).mockResolvedValue({ ...player, accountDeletionRequestedAt: now })
  await expect(claimPaintGift(config, userId, key, now)).rejects.toMatchObject({ status: 410 })
  expect(writePlayerOwnerBatch).not.toHaveBeenCalled()
})

it('does not start ledger initialization for an expired or mismatched gift', async () => {
  const { paintSequence: _sequence, ...legacy } = player
  vi.mocked(readProgress).mockResolvedValue(legacy)
  read.mockResolvedValue({ resource: gift })
  await expect(claimPaintGift(config, userId, key, gift.expiresAt)).rejects.toMatchObject({ status: 410 })
  read.mockResolvedValue({ resource: { ...gift, kind: 'vehicle-gift' } })
  await expect(claimPaintGift(config, userId, key, now)).rejects.toMatchObject({ status: 409 })
  expect(ensurePaintLedger).not.toHaveBeenCalled()
})

it('initializes a legacy ledger only for a valid issued gift', async () => {
  const { paintSequence: _sequence, ...legacy } = player
  vi.mocked(readProgress).mockResolvedValue(legacy)
  read.mockResolvedValue({ resource: gift })
  await expect(claimPaintGift(config, userId, key, now + 1)).resolves.toMatchObject({ status: 'claimed' })
  expect(ensurePaintLedger).toHaveBeenCalledWith(config, userId, now + 1)
})


it('includes the guest identity fence in the gift transaction without recording activity', async () => {
  const guest = `guest_${'a'.repeat(32)}`
  const guestPlayer = { ...player, userId: guest }
  const guestGift = { ...gift, userId: guest }
  const guard = { operationType: 'Patch' as const, id: 'guest-identity', ifMatch: 'identity-etag', resourceBody: {
    operations: [{ op: 'set' as const, path: '/lastActiveAt', value: 12 }],
  } }
  vi.mocked(readProgress).mockResolvedValue(guestPlayer)
  vi.mocked(ensurePaintLedger).mockResolvedValue(guestPlayer)
  vi.mocked(guestActivityFence).mockResolvedValue([guard])
  read.mockResolvedValue({ resource: guestGift })
  await claimPaintGift(config, guest, key, now + 1)
  expect(guestActivityFence).toHaveBeenCalledWith(config, guest)
  expect(vi.mocked(writePlayerOwnerBatch).mock.calls[0]?.[2]).toContainEqual(guard)
  vi.mocked(guestActivityFence).mockRejectedValue(new Error('Account identity unavailable'))
  await expect(claimPaintGift(config, guest, key, now + 1)).rejects.toThrow('Account identity unavailable')
  expect(writePlayerOwnerBatch).toHaveBeenCalledTimes(1)
})

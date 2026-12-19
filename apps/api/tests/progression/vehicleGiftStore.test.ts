import { readGuestIdentity, resolveAccountKind } from '../../src/auth/identityStore.js'
import { beforeEach, expect, it, vi } from 'vitest'
import { VINTAGE_SKIN_ID, MONSTER_TRUCK_SKIN_ID } from '../../../../src/domain/progression/vehicleSkins.js'
import { WEEKLY_CUP_START } from '../../../../src/domain/race/cupLeaderboard.js'
import { createProgress } from '../../src/progression/progress.js'
import { readProgress } from '../../src/progression/repository.js'
import { issueVehicleGift, claimVehicleGift, revokeVehicleGift } from '../../src/progression/vehicleGiftStore.js'
import { validGiftWindow } from '../../src/progression/giftReceipt.js'
import { createVehicleGift, vehicleGiftId } from '../../src/progression/vehicleGiftRecord.js'
import { requireVehicleGiftRelease } from '../../src/progression/vehicleGiftRelease.js'
import { requireAccountNotDeleting } from '../../src/account/accountDeletionStore.js'
import { writePlayerOwnerBatch } from '../../src/infrastructure/playerOwnerBatch.js'
import { cosmosContainer } from '../../src/infrastructure/cloudCosmos.js'
import type { ApiConfig } from '../../src/infrastructure/config.js'

vi.mock('../../src/auth/identityStore.js', () => ({ resolveAccountKind: vi.fn(), readGuestIdentity: vi.fn() }))
vi.mock('../../src/infrastructure/cloudCosmos.js', () => ({ cosmosContainer: vi.fn() }))
vi.mock('../../src/infrastructure/playerOwnerBatch.js', () => ({ writePlayerOwnerBatch: vi.fn() }))
vi.mock('../../src/account/accountDeletionStore.js', () => ({ requireAccountNotDeleting: vi.fn() }))
vi.mock('../../src/progression/repository.js', () => ({ readProgress: vi.fn() }))
vi.mock('../../src/progression/vehicleGiftRelease.js', () => ({ requireVehicleGiftRelease: vi.fn() }))

const config = {} as ApiConfig
const userId = '111'
const now = Date.UTC(2026, 11, 17)
const revision = 'a'.repeat(64)
const request = { key: 'b'.repeat(32), skinId: VINTAGE_SKIN_ID, releaseWeek: WEEKLY_CUP_START + 7 }
const gift = { ...createVehicleGift(userId, request, revision, now), _etag: 'gift-etag' }
const player = { ...createProgress(userId, now), _etag: 'player-etag' }
const read = vi.fn()

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(resolveAccountKind).mockResolvedValue('registered')
  vi.mocked(cosmosContainer).mockReturnValue({ item: () => ({ read }) } as unknown as ReturnType<typeof cosmosContainer>)
  vi.mocked(readProgress).mockResolvedValue(player)
  vi.mocked(requireVehicleGiftRelease).mockResolvedValue(revision)
  vi.mocked(writePlayerOwnerBatch).mockResolvedValue(true)
  read.mockResolvedValue({ resource: undefined })
})

it('issues an immutable, released gift with the recipient progress and deletion fences', async () => {
  expect(await issueVehicleGift(config, userId, request, now)).toMatchObject({ skinId: VINTAGE_SKIN_ID, status: 'issued', releaseRevision: revision })
  expect(requireVehicleGiftRelease).toHaveBeenCalledWith(config, VINTAGE_SKIN_ID, request.releaseWeek, now)
  expect(writePlayerOwnerBatch).toHaveBeenCalledWith(config, userId, [
    expect.objectContaining({ operationType: 'Create', resourceBody: expect.objectContaining({ id: 'account-deletion-v1', userId }) }),
    { operationType: 'Delete', id: 'account-deletion-v1' },
    expect.objectContaining({ operationType: 'Patch', id: 'progress', ifMatch: player._etag }),
    expect.objectContaining({ operationType: 'Create', resourceBody: expect.objectContaining({ id: gift.id, userId, status: 'issued', ttl: -1 }) }),
  ])
})

it('rejects unregistered skins and prevents a retry from replacing the original payload', async () => {
  await expect(issueVehicleGift(config, userId, { ...request, skinId: 'unknown' }, now)).rejects.toMatchObject({ status: 400 })
  read.mockResolvedValue({ resource: gift })
  expect(await issueVehicleGift(config, userId, request, now + 1)).toMatchObject({ issuedAt: now, id: gift.id })
  await expect(issueVehicleGift(config, userId, { ...request, skinId: MONSTER_TRUCK_SKIN_ID }, now)).rejects.toMatchObject({ status: 409 })
  expect(writePlayerOwnerBatch).not.toHaveBeenCalled()
})

it('refuses a new gift when the player owns the skin or release authority denies it', async () => {
  vi.mocked(readProgress).mockResolvedValue({ ...player, vintageSkin: 'equipped' })
  await expect(issueVehicleGift(config, userId, request, now)).rejects.toMatchObject({ status: 409 })
  vi.mocked(requireVehicleGiftRelease).mockRejectedValue(new Error('Not released'))
  await expect(issueVehicleGift(config, userId, request, now)).rejects.toThrow('Not released')
  expect(writePlayerOwnerBatch).not.toHaveBeenCalled()
})

it('commits the ownership patch and permanent claim receipt together, with no XP or paint changes', async () => {
  read.mockResolvedValue({ resource: gift })
  expect(await claimVehicleGift(config, userId, request.key, now + 1)).toMatchObject({ status: 'claimed', claimedAt: now + 1 })
  const operations = vi.mocked(writePlayerOwnerBatch).mock.calls[0]?.[2]
  expect(operations).toContainEqual({
    operationType: 'Patch', id: 'progress', ifMatch: player._etag, resourceBody: {
      condition: 'FROM c WHERE NOT IS_DEFINED(c.accountDeletionRequestedAt)',
      operations: [{ op: 'set', path: '/revision', value: player.revision + 1 }, { op: 'set', path: '/vintageSkin', value: 'owned' }],
    },
  })
  expect(operations).toContainEqual({
    operationType: 'Patch', id: vehicleGiftId(request.key), ifMatch: gift._etag, resourceBody: {
      condition: 'FROM c WHERE c.status = "issued"',
      operations: [{ op: 'set', path: '/status', value: 'claimed' }, { op: 'set', path: '/claimedAt', value: now + 1 }],
    },
  })
})

it('returns the existing receipt after a concurrent claim without a second grant', async () => {
  read.mockResolvedValueOnce({ resource: gift }).mockResolvedValue({ resource: { ...gift, status: 'claimed', claimedAt: now + 1 } })
  vi.mocked(writePlayerOwnerBatch).mockResolvedValueOnce(false)
  expect(await claimVehicleGift(config, userId, request.key, now + 2)).toMatchObject({ status: 'claimed', claimedAt: now + 1 })
  expect(writePlayerOwnerBatch).toHaveBeenCalledTimes(1)
})

it('does not unequip or duplicate a skin acquired after the gift was issued', async () => {
  read.mockResolvedValue({ resource: gift })
  vi.mocked(readProgress).mockResolvedValue({ ...player, vintageSkin: 'equipped' })
  expect(await claimVehicleGift(config, userId, request.key, now + 1)).toMatchObject({ status: 'already-owned' })
  const operations = vi.mocked(writePlayerOwnerBatch).mock.calls[0]?.[2]
  expect(operations).toContainEqual({
    operationType: 'Patch', id: 'progress', ifMatch: player._etag, resourceBody: {
      condition: 'FROM c WHERE NOT IS_DEFINED(c.accountDeletionRequestedAt)',
      operations: [{ op: 'set', path: '/revision', value: player.revision }],
    },
  })
})

it('rejects expired, foreign and deleting account gifts without a write', async () => {
  read.mockResolvedValue({ resource: gift })
  await expect(claimVehicleGift(config, userId, request.key, gift.expiresAt)).rejects.toMatchObject({ status: 410 })
  await expect(claimVehicleGift(config, '222', request.key, now + 1)).rejects.toThrow('Invalid stored vehicle gift')
  vi.mocked(readProgress).mockResolvedValue({ ...player, accountDeletionRequestedAt: now })
  await expect(claimVehicleGift(config, userId, request.key, now + 1)).rejects.toMatchObject({ status: 410 })
  expect(requireAccountNotDeleting).toHaveBeenCalledWith(config, userId)
  expect(writePlayerOwnerBatch).not.toHaveBeenCalled()
})

it('binds the recipient key across reward families, including a concurrent conflicting issue', async () => {
  read.mockResolvedValueOnce({ resource: undefined }).mockResolvedValueOnce({ resource: undefined })
    .mockResolvedValue({ resource: { ...gift, kind: 'reaction-gift', reactionId: 'trash-talk' } })
  vi.mocked(writePlayerOwnerBatch).mockResolvedValueOnce(false)
  await expect(issueVehicleGift(config, userId, request, now)).rejects.toMatchObject({ status: 409 })
  expect(writePlayerOwnerBatch).toHaveBeenCalledTimes(1)
  expect(vehicleGiftId(request.key)).toBe(`gift:${request.key}`)
})

it('normalizes an immutable owner message outside the reward request', async () => {
  await expect(issueVehicleGift(config, userId, request, now, '  Well done!  '))
    .resolves.toMatchObject({ message: 'Well done!' })
  read.mockResolvedValue({ resource: { ...gift, message: 'Well done!' } })
  await expect(issueVehicleGift(config, userId, request, now, 'Well done!')).resolves.toMatchObject({ message: 'Well done!' })
  await expect(issueVehicleGift(config, userId, request, now)).rejects.toMatchObject({ status: 409 })
  await expect(issueVehicleGift(config, userId, request, now, 'Changed')).rejects.toMatchObject({ status: 409 })
  await expect(issueVehicleGift(config, userId, { ...request, message: 'Injected' }, now)).rejects.toMatchObject({ status: 400 })
  await expect(issueVehicleGift(config, userId, request, now, '   ')).rejects.toMatchObject({ status: 400 })
  await expect(issueVehicleGift(config, userId, request, now, 'x'.repeat(501))).rejects.toMatchObject({ status: 400 })
  expect(writePlayerOwnerBatch).toHaveBeenCalledTimes(1)
})

it('validates mutually exclusive lifecycle timestamps and normalized stored messages', () => {
  expect(validGiftWindow(gift)).toBe(true)
  expect(validGiftWindow({ ...gift, status: 'revoked', revokedAt: now })).toBe(true)
  expect(validGiftWindow({ ...gift, status: 'claimed', claimedAt: now })).toBe(true)
  expect(validGiftWindow({ ...gift, status: 'already-owned', claimedAt: now })).toBe(true)
  expect(validGiftWindow({ ...gift, revokedAt: now })).toBe(false)
  expect(validGiftWindow({ ...gift, status: 'revoked' })).toBe(false)
  expect(validGiftWindow({ ...gift, status: 'revoked', revokedAt: gift.expiresAt })).toBe(false)
  expect(validGiftWindow({ ...gift, status: 'revoked', revokedAt: now, claimedAt: now })).toBe(false)
  expect(validGiftWindow({ ...gift, status: 'claimed', claimedAt: now, revokedAt: now })).toBe(false)
  expect(validGiftWindow({ ...gift, message: ' untrimmed ' })).toBe(false)
  expect(validGiftWindow({ ...gift, message: '' })).toBe(false)
})

it('revokes with the receipt and progress fences without changing ownership', async () => {
  read.mockResolvedValue({ resource: gift })
  await expect(revokeVehicleGift(config, userId, request.key, now + 1))
    .resolves.toMatchObject({ status: 'revoked', revokedAt: now + 1 })
  const operations = vi.mocked(writePlayerOwnerBatch).mock.calls[0]?.[2]
  expect(operations).toContainEqual({ operationType: 'Patch', id: player.id, ifMatch: player._etag, resourceBody: {
    condition: 'FROM c WHERE NOT IS_DEFINED(c.accountDeletionRequestedAt)',
    operations: [{ op: 'set', path: '/revision', value: player.revision }],
  } })
  expect(operations).toContainEqual({ operationType: 'Patch', id: gift.id, ifMatch: gift._etag, resourceBody: {
    condition: 'FROM c WHERE c.status = "issued"',
    operations: [{ op: 'set', path: '/status', value: 'revoked' }, { op: 'set', path: '/revokedAt', value: now + 1 }],
  } })
  expect(operations?.slice(0, 2)).toEqual([expect.objectContaining({ operationType: 'Create' }), { operationType: 'Delete', id: 'account-deletion-v1' }])
})

it('rejects revocation of claimed, already-owned and expired gifts', async () => {
  for (const status of ['claimed', 'already-owned'] as const) {
    read.mockResolvedValue({ resource: { ...gift, status, claimedAt: now } })
    await expect(revokeVehicleGift(config, userId, request.key, now + 1)).rejects.toMatchObject({ status: 409 })
  }
  read.mockResolvedValue({ resource: gift })
  await expect(revokeVehicleGift(config, userId, request.key, gift.expiresAt)).rejects.toMatchObject({ status: 409 })
  expect(writePlayerOwnerBatch).not.toHaveBeenCalled()
})

it('revokes an unclaimed gift without changing independently acquired ownership', async () => {
  read.mockResolvedValue({ resource: gift })
  vi.mocked(readProgress).mockResolvedValue({ ...player, vintageSkin: 'equipped' })
  await expect(revokeVehicleGift(config, userId, request.key, now + 1)).resolves.toMatchObject({ status: 'revoked' })
  const operations = vi.mocked(writePlayerOwnerBatch).mock.calls[0]?.[2]
  expect(operations).toContainEqual({ operationType: 'Patch', id: player.id, ifMatch: player._etag, resourceBody: {
    condition: 'FROM c WHERE NOT IS_DEFINED(c.accountDeletionRequestedAt)',
    operations: [{ op: 'set', path: '/revision', value: player.revision }],
  } })
})

it('returns a revocation on retry and rejects a subsequent claim', async () => {
  const revoked = { ...gift, status: 'revoked', revokedAt: now + 1 }
  read.mockResolvedValue({ resource: revoked })
  await expect(revokeVehicleGift(config, userId, request.key, gift.expiresAt)).resolves.toEqual(revoked)
  await expect(claimVehicleGift(config, userId, request.key, now + 2)).rejects.toMatchObject({ status: 410 })
  expect(writePlayerOwnerBatch).not.toHaveBeenCalled()
})

it('resolves claim and revoke races without a second grant or revocation', async () => {
  read.mockResolvedValueOnce({ resource: gift }).mockResolvedValue({ resource: { ...gift, status: 'revoked', revokedAt: now + 1 } })
  vi.mocked(writePlayerOwnerBatch).mockResolvedValueOnce(false)
  await expect(claimVehicleGift(config, userId, request.key, now + 2)).rejects.toMatchObject({ status: 410 })
  read.mockResolvedValueOnce({ resource: gift }).mockResolvedValue({ resource: { ...gift, status: 'claimed', claimedAt: now + 1 } })
  vi.mocked(writePlayerOwnerBatch).mockResolvedValueOnce(false)
  await expect(revokeVehicleGift(config, userId, request.key, now + 2)).rejects.toMatchObject({ status: 409 })
  expect(writePlayerOwnerBatch).toHaveBeenCalledTimes(2)
})

it('rejects guest issue and claim before any gift writes, but allows an upgraded owner', async () => {
  const guestId = `guest_${'a'.repeat(32)}`
  vi.mocked(resolveAccountKind).mockResolvedValue('guest')
  await expect(issueVehicleGift(config, guestId, request, now)).rejects.toMatchObject({ status: 403 })
  await expect(claimVehicleGift(config, guestId, request.key, now + 1)).rejects.toMatchObject({ status: 403 })
  expect(writePlayerOwnerBatch).not.toHaveBeenCalled()
  vi.mocked(resolveAccountKind).mockResolvedValue('registered')
  vi.mocked(readGuestIdentity).mockResolvedValue({ id: 'guest-identity', userId: guestId, kind: 'registered', state: 'active', lastActiveAt: now, linkSubject: '111', _etag: 'identity-etag' })
  await expect(issueVehicleGift(config, guestId, request, now)).resolves.toMatchObject({ status: 'issued' })
})

import type { OperationInput } from '@azure/cosmos'
import { VEHICLE_SKIN_SLOTS } from '../../../../src/domain/progression/vehicleSkins.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import { isNotFoundError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { writePlayerOwnerBatch } from '../infrastructure/playerOwnerBatch.js'
import { transientPartitionFence } from '../infrastructure/partitionSessionFence.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { deletionJobId } from '../account/accountDeletionContract.js'
import { requireAccountNotDeleting } from '../account/accountDeletionStore.js'
import { HttpError } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { readProgress } from './repository.js'
import { grantVehicleSkin } from './progress.js'
import { requireVehicleGiftRelease } from './vehicleGiftRelease.js'
import { createVehicleGift, decodeVehicleGiftRequest, validateVehicleGift, vehicleGiftId,
  type StoredVehicleGift, type VehicleGiftRecord, type VehicleGiftRequest } from './vehicleGiftRecord.js'

const MAX_ATTEMPTS = 5

export async function readVehicleGift(config: ApiConfig, userId: string, key: string): Promise<StoredVehicleGift | undefined> {
  const id = vehicleGiftId(key)
  try {
    const { resource } = await withCosmosRetry(() => cosmosContainer(config, 'players').item(id, userId).read<StoredVehicleGift>())
    return resource ? validateVehicleGift(resource, userId, key) : undefined
  } catch (error) {
    if (!isNotFoundError(error)) throw error
  }
}

async function requirePlayer(config: ApiConfig, userId: string) {
  const current = await readProgress(config, userId)
  if (!current?._etag) throw new HttpError(HTTP_STATUS.conflict, 'Player inventory is not initialized.')
  if (current.accountDeletionRequestedAt !== undefined)
    throw new HttpError(HTTP_STATUS.gone, 'This Track Forge account is being deleted.')
  return { ...current, _etag: current._etag }
}

function checkRequest(saved: StoredVehicleGift, request: VehicleGiftRequest): VehicleGiftRecord {
  if (saved.skinId !== request.skinId || saved.releaseWeek !== request.releaseWeek)
    throw new HttpError(HTTP_STATUS.conflict, 'Gift identity was already used for another reward.')
  return saved
}

type ObservedPlayer = Awaited<ReturnType<typeof requirePlayer>>

function progressGuard(current: ObservedPlayer, gift?: VehicleGiftRecord): OperationInput {
  const next = gift ? grantVehicleSkin(current, gift.skinId) : current
  const changed = next !== current
  const operations = [{ op: 'set' as const, path: '/revision', value: current.revision + Number(changed) }]
  const field = gift && VEHICLE_SKIN_SLOTS[gift.skinId].field
  const state = field ? next[field] : undefined
  return { operationType: 'Patch', id: current.id, ifMatch: current._etag, resourceBody: {
    condition: 'FROM c WHERE NOT IS_DEFINED(c.accountDeletionRequestedAt)',
    operations: [...operations, ...(changed && field && state ? [{ op: 'set' as const, path: `/${field}`, value: state }] : [])],
  } }
}

function issueBatch(current: ObservedPlayer, record: VehicleGiftRecord): OperationInput[] {
  return [...transientPartitionFence('userId', record.userId, deletionJobId), progressGuard(current),
    { operationType: 'Create', resourceBody: JSON.parse(JSON.stringify(record)) }]
}

/** Internal owner-authorized command only. No public route may call this without
 * verifying admin identity and resolving the exact recipient on the server. */
export async function issueVehicleGift(config: ApiConfig, userId: string, raw: unknown, now: number): Promise<VehicleGiftRecord> {
  const request = decodeVehicleGiftRequest(raw)
  await requireAccountNotDeleting(config, userId)
  const existing = await readVehicleGift(config, userId, request.key)
  if (existing) return checkRequest(existing, request)
  const revision = await requireVehicleGiftRelease(config, request.skinId, request.releaseWeek, now)
  const record = createVehicleGift(userId, request, revision, now)
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const current = await requirePlayer(config, userId)
    const saved = await readVehicleGift(config, userId, request.key)
    if (saved) return checkRequest(saved, request)
    if (current[VEHICLE_SKIN_SLOTS[request.skinId].field])
      throw new HttpError(HTTP_STATUS.conflict, 'Player already owns this vehicle skin.')
    if (await writePlayerOwnerBatch(config, userId, issueBatch(current, record))) return record
  }
  throw new HttpError(HTTP_STATUS.conflict, 'Gift issuance changed. Retry.')
}

function claimBatch(current: ObservedPlayer, gift: StoredVehicleGift, now: number, status: 'claimed' | 'already-owned'): OperationInput[] {
  return [...transientPartitionFence('userId', gift.userId, deletionJobId), progressGuard(current, gift),
    { operationType: 'Patch', id: gift.id, ifMatch: gift._etag, resourceBody: {
      condition: 'FROM c WHERE c.status = "issued"',
      operations: [{ op: 'set', path: '/status', value: status }, { op: 'set', path: '/claimedAt', value: now }],
    } }]
}

/** Recipient identity must come from verified authentication. The gift row is
 * the permanent receipt; its conditional claim and skin grant are atomic. */
export async function claimVehicleGift(config: ApiConfig, userId: string, key: string, now: number): Promise<VehicleGiftRecord> {
  await requireAccountNotDeleting(config, userId)
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const current = await requirePlayer(config, userId)
    const gift = await readVehicleGift(config, userId, key)
    if (!gift) throw new HttpError(HTTP_STATUS.notFound, 'Gift unavailable.')
    if (gift.status !== 'issued') return gift
    if (!Number.isSafeInteger(now) || now < gift.issuedAt || now >= gift.expiresAt)
      throw new HttpError(HTTP_STATUS.gone, 'Gift is no longer available.')
    const status = current[VEHICLE_SKIN_SLOTS[gift.skinId].field] ? 'already-owned' : 'claimed'
    if (await writePlayerOwnerBatch(config, userId, claimBatch(current, gift, now, status)))
      return { ...gift, status, claimedAt: now }
  }
  throw new HttpError(HTTP_STATUS.conflict, 'Gift claim changed. Retry.')
}

import { PAINT_IDS, createPaintInventory, paintTotal, type PaintInventory } from '../../../../src/domain/progression/carPaint.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import { isNotFoundError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { writePlayerOwnerBatch } from '../infrastructure/playerOwnerBatch.js'
import { transientPartitionFence } from '../infrastructure/partitionSessionFence.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { deletionJobId } from '../account/accountDeletionContract.js'
import { requireAccountNotDeleting } from '../account/accountDeletionStore.js'
import { HttpError } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { ensurePaintLedger, paintGiftOperations, readProgress } from './repository.js'
import { createPaintGift, decodePaintGiftRequest, paintGiftId, validatePaintGift,
  type PaintGiftRecord, type StoredPaintGift } from './paintGiftRecord.js'

const MAX_ATTEMPTS = 5

export async function readPaintGift(config: ApiConfig, userId: string, key: string): Promise<StoredPaintGift | undefined> {
  const id = paintGiftId(key)
  try {
    const { resource } = await withCosmosRetry(() => cosmosContainer(config, 'players').item(id, userId).read<StoredPaintGift>())
    return resource ? validatePaintGift(resource, userId, key) : undefined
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

function sameRequest(saved: PaintGiftRecord, request: ReturnType<typeof decodePaintGiftRequest>): PaintGiftRecord {
  if (saved.rewardKind !== request.rewardKind || saved.quantity !== request.quantity ||
      (saved.rewardKind === 'paint-can' && request.rewardKind === 'paint-can' && saved.color !== request.color))
    throw new HttpError(HTTP_STATUS.conflict, 'Gift identity was already used for another reward.')
  return saved
}

function applySelection(inventory: PaintInventory, gift: PaintGiftRecord): PaintInventory {
  if (paintTotal(inventory) > Number.MAX_SAFE_INTEGER - gift.quantity)
    throw new HttpError(HTTP_STATUS.conflict, 'Inventory limit reached.')
  const next = { ...inventory }
  for (const color of PAINT_IDS) next[color] += gift.selection[color] ?? 0
  return next
}

/** Internal owner-only issuance. The future route must authenticate the owner. */
export async function issuePaintGift(config: ApiConfig, userId: string, raw: unknown, now: number): Promise<PaintGiftRecord> {
  const request = decodePaintGiftRequest(raw)
  await requireAccountNotDeleting(config, userId)
  const existing = await readPaintGift(config, userId, request.key)
  if (existing) return sameRequest(existing, request)
  const record = createPaintGift(userId, request, now)
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const current = await requirePlayer(config, userId)
    const saved = await readPaintGift(config, userId, request.key)
    if (saved) return sameRequest(saved, request)
    const guard = { operationType: 'Patch' as const, id: current.id, ifMatch: current._etag, resourceBody: {
      condition: 'FROM c WHERE NOT IS_DEFINED(c.accountDeletionRequestedAt)',
      operations: [{ op: 'set' as const, path: '/revision', value: current.revision }],
    } }
    if (await writePlayerOwnerBatch(config, userId, [...transientPartitionFence('userId', userId, deletionJobId),
      guard, { operationType: 'Create', resourceBody: JSON.parse(JSON.stringify(record)) }])) return record
  }
  throw new HttpError(HTTP_STATUS.conflict, 'Gift issuance changed. Retry.')
}

/** Internal recipient-only claim. The future route must authenticate the recipient. */
export async function claimPaintGift(config: ApiConfig, userId: string, key: string, now: number): Promise<PaintGiftRecord> {
  await requireAccountNotDeleting(config, userId)
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const current = await ensurePaintLedger(config, userId, now)
    if (!current?._etag) throw new HttpError(HTTP_STATUS.conflict, 'Player inventory is not initialized.')
    if (current.accountDeletionRequestedAt !== undefined)
      throw new HttpError(HTTP_STATUS.gone, 'This Track Forge account is being deleted.')
    const gift = await readPaintGift(config, userId, key)
    if (!gift) throw new HttpError(HTTP_STATUS.notFound, 'Gift unavailable.')
    if (gift.status !== 'issued') return gift
    if (!Number.isSafeInteger(now) || now < gift.issuedAt || now >= gift.expiresAt)
      throw new HttpError(HTTP_STATUS.gone, 'Gift is no longer available.')
    const inventory = applySelection(current.ledger.inventory, gift)
    const claim = { operationType: 'Patch' as const, id: gift.id, ifMatch: gift._etag, resourceBody: {
      condition: 'FROM c WHERE c.status = "issued"',
      operations: [{ op: 'set' as const, path: '/status', value: 'claimed' }, { op: 'set' as const, path: '/claimedAt', value: now }],
    } }
    const operations = [...transientPartitionFence('userId', userId, deletionJobId),
      ...paintGiftOperations(current, inventory, key, now), claim]
    if (await writePlayerOwnerBatch(config, userId, operations)) return { ...gift, status: 'claimed', claimedAt: now }
  }
  throw new HttpError(HTTP_STATUS.conflict, 'Gift claim changed. Retry.')
}

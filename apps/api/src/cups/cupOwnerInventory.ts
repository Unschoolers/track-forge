import type { OperationInput } from '@azure/cosmos'
import type { ApiConfig } from '../infrastructure/config.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import { isNotFoundError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { transientPartitionFence } from '../infrastructure/partitionSessionFence.js'
import { deletionJobId } from '../account/accountDeletionContract.js'
import { writePlayerOwnerBatch } from '../infrastructure/playerOwnerBatch.js'
import { requireAccountNotDeleting } from '../account/accountDeletionStore.js'
import { readProgress } from '../progression/repository.js'
import { candidateId } from './cupBoardIdentity.js'
import { SOLO_CUP_DIFFICULTY } from '../../../../src/domain/race/cupLeaderboard.js'
import { usesCupPartition } from './cupStorageLocation.js'
import type { OrderedAttemptRef } from './cupOrderedAttempt.js'
import { HttpError } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'

export interface CupOwnerInventory {
  readonly id: string
  readonly kind: 'cup-owner-inventory'
  readonly userId: string
  readonly week: number
  readonly ttl: -1
  readonly erased?: true
  readonly erasureComplete?: true
  readonly completionDelivered?: true
  readonly completionCheckedAt?: number
  readonly _etag?: string
}

export function cupOwnerInventoryId(week: number): string {
  if (!usesCupPartition(week)) throw new Error('Invalid dedicated Cup owner inventory week.')
  return `cup-owner:${week}`
}

function validate(row: CupOwnerInventory, ref: OrderedAttemptRef): CupOwnerInventory {
  if (row.id !== cupOwnerInventoryId(ref.week) || row.kind !== 'cup-owner-inventory' ||
      row.userId !== ref.userId || row.week !== ref.week || row.ttl !== -1 || !row._etag ||
      (row.completionDelivered !== undefined && row.completionDelivered !== true) ||
      (row.completionCheckedAt !== undefined && (!Number.isSafeInteger(row.completionCheckedAt) || row.completionCheckedAt < 0)) ||
      (row.erased !== undefined && row.erased !== true) ||
      (row.erasureComplete !== undefined && (row.erasureComplete !== true || !row.erased)))
    throw new Error('Invalid Cup owner inventory.')
  return row
}

export async function readCupOwnerInventory(config: ApiConfig, ref: OrderedAttemptRef) {
  try {
    const result = await withCosmosRetry(() => cosmosContainer(config, 'players').item(cupOwnerInventoryId(ref.week), ref.userId).read<CupOwnerInventory>())
    return result.resource ? validate(result.resource, ref) : undefined
  } catch (error) { if (!isNotFoundError(error)) throw error }
}

function requireLive(row: CupOwnerInventory | undefined) {
  if (!row || row.erased) throw new HttpError(HTTP_STATUS.gone, 'Cup participation is no longer available.')
  return row
}

/** Inventory precedes every first Cup write. The account progress ETag is
 * observed before checking deletion and is patched in the same owner batch
 * as inventory creation. A deletion request changes that ETag atomically. */
export async function registerCupOwner(config: ApiConfig, ref: OrderedAttemptRef): Promise<void> {
  for (let retry = 0; retry < 5; retry++) {
    const saved = await readCupOwnerInventory(config, ref)
    if (saved) { requireLive(saved); return }
    const progress = await readProgress(config, ref.userId)
    if (!progress?._etag) throw new HttpError(HTTP_STATUS.conflict, 'Initialize your inventory first.')
    await requireAccountNotDeleting(config, ref.userId)
    const document: CupOwnerInventory = { id: cupOwnerInventoryId(ref.week), kind: 'cup-owner-inventory', ttl: -1, ...ref }
    const guard: OperationInput = { operationType: 'Patch', id: 'progress', ifMatch: progress._etag, resourceBody: {
      condition: 'FROM c WHERE NOT IS_DEFINED(c.accountDeletionRequestedAt)',
      operations: [{ op: 'set', path: '/revision', value: progress.revision }],
    } }
    const candidate = { id: candidateId(ref.week, SOLO_CUP_DIFFICULTY), userId: ref.userId,
      kind: 'cup-podium-candidate', week: ref.week, difficulty: SOLO_CUP_DIFFICULTY, status: 'pending' }
    if (await writePlayerOwnerBatch(config, ref.userId, [...transientPartitionFence('userId', ref.userId, deletionJobId), guard,
      { operationType: 'Create', resourceBody: JSON.parse(JSON.stringify(document)) },
      { operationType: 'Create', resourceBody: candidate }])) return
  }
  throw new HttpError(HTTP_STATUS.conflict, 'Cup owner inventory changed. Retry.')
}

/** Same-owner conditional fence for grants. The inventory is revoked before
 * erasing Cup data; a stale grant cannot survive the owner's purge. */
export async function cupOwnerRewardFence(config: ApiConfig, ref: OrderedAttemptRef): Promise<OperationInput> {
  const row = requireLive(await readCupOwnerInventory(config, ref))
  await requireAccountNotDeleting(config, ref.userId)
  return { operationType: 'Patch', id: row.id, ifMatch: row._etag, resourceBody: {
    condition: 'FROM c WHERE NOT IS_DEFINED(c.erased)',
    operations: [{ op: 'set', path: '/week', value: row.week }],
  } }
}

export async function markCupOwnerErasure(config: ApiConfig, ref: OrderedAttemptRef, complete = false) {
  for (let retry = 0; retry < 5; retry++) {
    const row = await readCupOwnerInventory(config, ref)
    if (!row) throw new Error('Missing durable Cup deletion inventory.')
    if (row.erasureComplete || (row.erased && !complete)) return
    const { _etag, ...document } = row
    const next = { ...document, erased: true, ...(complete ? { erasureComplete: true } : {}) }
    if (await writePlayerOwnerBatch(config, ref.userId, [{ operationType: 'Replace', id: row.id,
      ifMatch: _etag, resourceBody: JSON.parse(JSON.stringify(next)) }])) return
  }
  throw new Error('Cup owner erasure inventory changed repeatedly.')
}

export async function markCupCompletionChecked(config: ApiConfig, ref: OrderedAttemptRef, delivered: boolean, now: number) {
  for (let retry = 0; retry < 5; retry++) {
    const row = requireLive(await readCupOwnerInventory(config, ref))
    if (row.completionDelivered) return
    const { _etag, ...document } = row
    const next = { ...document, completionCheckedAt: Math.max(now, (row.completionCheckedAt ?? 0) + 1),
      ...(delivered ? { completionDelivered: true } : {}) }
    if (await writePlayerOwnerBatch(config, ref.userId, [{ operationType: 'Replace', id: row.id,
      ifMatch: _etag, resourceBody: JSON.parse(JSON.stringify(next)) }])) return
  }
  throw new Error('Cup completion inventory changed repeatedly.')
}


/** A Cup completed before Drift mastery shipped may already have had its
 * ordinary completion marked delivered. Reopen discovery before persisting
 * a new positive Drift result. A crash before the result is harmless. */
export async function reopenDriftCompletion(config: ApiConfig, ref: OrderedAttemptRef): Promise<void> {
  for (let retry = 0; retry < 5; retry++) {
    const row = requireLive(await readCupOwnerInventory(config, ref))
    if (!row.completionDelivered) return
    const { _etag, completionDelivered: _delivered, completionCheckedAt: _checked, ...document } = row
    if (await writePlayerOwnerBatch(config, ref.userId, [{ operationType: 'Replace', id: row.id,
      ifMatch: _etag, resourceBody: JSON.parse(JSON.stringify(document)) }])) return
  }
  throw new Error('Cup completion inventory changed repeatedly.')
}

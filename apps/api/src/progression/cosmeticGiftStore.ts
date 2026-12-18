import type { OperationInput } from '@azure/cosmos'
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
import type { PlayerProgress } from './progress.js'

const MAX_ATTEMPTS = 5

export interface GiftReceipt {
  readonly id: string
  readonly userId: string
  readonly key: string
  readonly issuedAt: number
  readonly expiresAt: number
  readonly status: 'issued' | 'claimed' | 'already-owned'
  readonly claimedAt?: number
}

type StoredGift<T extends GiftReceipt> = T & { readonly _etag: string }
type GiftRequest = { readonly key: string }
export interface CosmeticGiftAdapter<Request extends GiftRequest, Receipt extends GiftReceipt> {
  id(key: string): string
  decode(raw: unknown): Request
  validate(row: StoredGift<Receipt>, userId: string, key: string): StoredGift<Receipt>
  authorize(config: ApiConfig, userId: string, request: Request, now: number): Promise<Receipt>
  matches(saved: Receipt, request: Request): boolean
  owns(current: PlayerProgress, gift: Receipt): boolean
  grant(current: PlayerProgress, gift: Receipt): readonly GiftPatch[]
}

/** Cosmetic adapters can only mutate ownership/presentation fields, never XP or race results. */
export type GiftPatch = { readonly op: 'set'; readonly path: '/vintageSkin' | '/monsterTruckSkin' | '/ownedOutfits' | '/giftedAvatarRewards'; readonly value: unknown }

async function requirePlayer(config: ApiConfig, userId: string) {
  const current = await readProgress(config, userId)
  if (!current?._etag) throw new HttpError(HTTP_STATUS.conflict, 'Player inventory is not initialized.')
  if (current.accountDeletionRequestedAt !== undefined)
    throw new HttpError(HTTP_STATUS.gone, 'This Track Forge account is being deleted.')
  return { ...current, _etag: current._etag }
}

type ObservedPlayer = Awaited<ReturnType<typeof requirePlayer>>

function progressGuard(current: ObservedPlayer, patches: readonly GiftPatch[]): OperationInput {
  const revision = current.revision + Number(patches.length > 0)
  return { operationType: 'Patch', id: current.id, ifMatch: current._etag, resourceBody: {
    condition: 'FROM c WHERE NOT IS_DEFINED(c.accountDeletionRequestedAt)',
    operations: JSON.parse(JSON.stringify([{ op: 'set', path: '/revision', value: revision }, ...patches])),
  } }
}

function issueBatch(current: ObservedPlayer, record: GiftReceipt): OperationInput[] {
  return [...transientPartitionFence('userId', record.userId, deletionJobId), progressGuard(current, []),
    { operationType: 'Create', resourceBody: JSON.parse(JSON.stringify(record)) }]
}

function claimBatch(current: ObservedPlayer, gift: StoredGift<GiftReceipt>, patches: readonly GiftPatch[], now: number): OperationInput[] {
  const status = patches.length ? 'claimed' : 'already-owned'
  return [...transientPartitionFence('userId', gift.userId, deletionJobId), progressGuard(current, patches),
    { operationType: 'Patch', id: gift.id, ifMatch: gift._etag, resourceBody: {
      condition: 'FROM c WHERE c.status = "issued"',
      operations: [{ op: 'set', path: '/status', value: status }, { op: 'set', path: '/claimedAt', value: now }],
    } }]
}

function requireClaimWindow(gift: GiftReceipt, now: number): void {
  if (!Number.isSafeInteger(now) || now < gift.issuedAt || now >= gift.expiresAt)
    throw new HttpError(HTTP_STATUS.gone, 'Gift is no longer available.')
}

function claimPatches<Request extends GiftRequest, Receipt extends GiftReceipt>(adapter: CosmeticGiftAdapter<Request, Receipt>, current: PlayerProgress, gift: Receipt): readonly GiftPatch[] {
  if (adapter.owns(current, gift)) return []
  const patches = adapter.grant(current, gift)
  if (!patches.length) throw new Error('Gift adapter returned no ownership change.')
  return patches
}

/** One owner-partition transaction protocol for all unique cosmetic rewards.
 * Callers must independently authenticate the owner or the recipient before use. */
export function cosmeticGiftStore<Request extends GiftRequest, Receipt extends GiftReceipt>(adapter: CosmeticGiftAdapter<Request, Receipt>) {
  async function read(config: ApiConfig, userId: string, key: string): Promise<StoredGift<Receipt> | undefined> {
    const id = adapter.id(key)
    try {
      const { resource } = await withCosmosRetry(() => cosmosContainer(config, 'players').item(id, userId).read<StoredGift<Receipt>>())
      return resource ? adapter.validate(resource, userId, key) : undefined
    } catch (error) {
      if (!isNotFoundError(error)) throw error
    }
  }

  function checkRequest(saved: Receipt, request: Request): Receipt {
    if (!adapter.matches(saved, request))
      throw new HttpError(HTTP_STATUS.conflict, 'Gift identity was already used for another reward.')
    return saved
  }

  async function issue(config: ApiConfig, userId: string, raw: unknown, now: number): Promise<Receipt> {
    const request = adapter.decode(raw)
    await requireAccountNotDeleting(config, userId)
    const existing = await read(config, userId, request.key)
    if (existing) return checkRequest(existing, request)
    const record = await adapter.authorize(config, userId, request, now)
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      const current = await requirePlayer(config, userId)
      const saved = await read(config, userId, request.key)
      if (saved) return checkRequest(saved, request)
      if (adapter.owns(current, record))
        throw new HttpError(HTTP_STATUS.conflict, 'Player already owns this reward.')
      if (await writePlayerOwnerBatch(config, userId, issueBatch(current, record))) return record
    }
    throw new HttpError(HTTP_STATUS.conflict, 'Gift issuance changed. Retry.')
  }

  async function claim(config: ApiConfig, userId: string, key: string, now: number): Promise<Receipt> {
    await requireAccountNotDeleting(config, userId)
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      const current = await requirePlayer(config, userId)
      const gift = await read(config, userId, key)
      if (!gift) throw new HttpError(HTTP_STATUS.notFound, 'Gift unavailable.')
      if (gift.status !== 'issued') return gift
      requireClaimWindow(gift, now)
      const patches = claimPatches(adapter, current, gift)
      if (await writePlayerOwnerBatch(config, userId, claimBatch(current, gift, patches, now)))
        return { ...gift, status: patches.length ? 'claimed' : 'already-owned', claimedAt: now }
    }
    throw new HttpError(HTTP_STATUS.conflict, 'Gift claim changed. Retry.')
  }

  return { read, issue, claim }
}

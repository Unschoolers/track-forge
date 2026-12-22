import type { ShopWallet } from '../../../../src/domain/progression/shopWallet.js'
import { guestActivityFence } from '../auth/guestActivityFence.js'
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
import { requireRegisteredReward } from './rewardEligibility.js'
import { giftId, normalizeGiftMessage, requireGiftKind, type GiftReceipt } from './giftReceipt.js'

const MAX_ATTEMPTS = 5

type StoredGift<T extends GiftReceipt> = T & { readonly _etag: string }
export type GiftRequest = { readonly key: string }
export interface GiftTransactionAdapter<Request extends GiftRequest, Receipt extends GiftReceipt> {
  readonly kind: Receipt['kind']
  decode(raw: unknown): Request
  validate(row: StoredGift<Receipt>, userId: string, key: string): StoredGift<Receipt>
  authorize(config: ApiConfig, userId: string, request: Request, now: number): Promise<Receipt>
  matches(saved: Receipt, request: Request): boolean
  owns(current: ObservedPlayer, gift: Receipt): boolean
  planClaim(config: ApiConfig, current: ObservedPlayer, gift: Receipt, now: number): Promise<GiftClaimPlan>
}

export interface GiftClaimPlan {
  readonly status: 'claimed' | 'already-owned'
  readonly operations: readonly OperationInput[]
  readonly walletRevision?: number
}

/** Cosmetic adapters can only mutate ownership/presentation fields, never XP or race results. */
export type GiftPatch = { readonly op: 'set'; readonly path: '/vintageSkin' | '/monsterTruckSkin' | '/ownedOutfits' | '/giftedAvatarRewards' | '/driverProgress'; readonly value: unknown }

type ProgressPatch = GiftPatch | { readonly op: 'set'; readonly path: '/shop'; readonly value: ShopWallet }

export function requireObservedPlayer(current: Awaited<ReturnType<typeof readProgress>>) {
  if (!current?._etag) throw new HttpError(HTTP_STATUS.conflict, 'Player inventory is not initialized.')
  if (current.accountDeletionRequestedAt !== undefined)
    throw new HttpError(HTTP_STATUS.gone, 'This account is being deleted.')
  return { ...current, _etag: current._etag }
}

export type ObservedPlayer = ReturnType<typeof requireObservedPlayer>

async function requirePlayer(config: ApiConfig, userId: string): Promise<ObservedPlayer> {
  return requireObservedPlayer(await readProgress(config, userId))
}

export function progressGuard(current: ObservedPlayer, patches: readonly ProgressPatch[]): OperationInput {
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

function giftStatusPatch(gift: StoredGift<GiftReceipt>, status: GiftClaimPlan['status'] | 'revoked', now: number, walletRevision?: number): OperationInput {
  const timestamp = status === 'revoked' ? '/revokedAt' : '/claimedAt'
  return { operationType: 'Patch', id: gift.id, ifMatch: gift._etag, resourceBody: {
    condition: 'FROM c WHERE c.status = "issued"',
    operations: [
      { op: 'set', path: '/status', value: status }, { op: 'set', path: timestamp, value: now },
      ...(walletRevision === undefined ? [] : [{ op: 'set' as const, path: '/walletRevision', value: walletRevision }]),
    ],
  } }
}

function claimBatch(gift: StoredGift<GiftReceipt>, plan: GiftClaimPlan, now: number): OperationInput[] {
  return [...transientPartitionFence('userId', gift.userId, deletionJobId), ...plan.operations, giftStatusPatch(gift, plan.status, now, plan.walletRevision)]
}

function requireClaimWindow(gift: GiftReceipt, now: number): void {
  if (!Number.isSafeInteger(now) || now < gift.issuedAt || now >= gift.expiresAt)
    throw new HttpError(HTTP_STATUS.gone, 'Gift is no longer available.')
}

/** One fenced transaction protocol for cosmetic and paint rewards. Callers
 * authenticate the owner for issue and the recipient for claim before use. */
export function giftTransactionStore<Request extends GiftRequest, Receipt extends GiftReceipt>(adapter: GiftTransactionAdapter<Request, Receipt>) {
  async function read(config: ApiConfig, userId: string, key: string): Promise<StoredGift<Receipt> | undefined> {
    const id = giftId(key)
    try {
      const { resource } = await withCosmosRetry(() => cosmosContainer(config, 'players').item(id, userId).read<StoredGift<Receipt>>())
      if (!resource) return undefined
      requireGiftKind(resource, adapter.kind)
      return adapter.validate(resource, userId, key)
    } catch (error) {
      if (!isNotFoundError(error)) throw error
    }
  }

  function checkRequest(saved: Receipt, request: Request, message: string | undefined): Receipt {
    if (saved.message !== message || !adapter.matches(saved, request))
      throw new HttpError(HTTP_STATUS.conflict, 'Gift identity was already used for another reward.')
    return saved
  }

  async function issue(config: ApiConfig, userId: string, raw: unknown, now: number, ownerMessage?: string): Promise<Receipt> {
    const message = normalizeGiftMessage(ownerMessage)
    const request = adapter.decode(raw)
    if (adapter.kind === 'outfit-gift' || adapter.kind === 'vehicle-gift')
      await requireRegisteredReward(config, userId)
    await requireAccountNotDeleting(config, userId)
    const existing = await read(config, userId, request.key)
    if (existing) return checkRequest(existing, request, message)
    const authorized = await adapter.authorize(config, userId, request, now)
    const record = message === undefined ? authorized : { ...authorized, message }
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      const current = await requirePlayer(config, userId)
      const saved = await read(config, userId, request.key)
      if (saved) return checkRequest(saved, request, message)
      if (adapter.owns(current, record))
        throw new HttpError(HTTP_STATUS.conflict, 'Player already owns this reward.')
      if (await writePlayerOwnerBatch(config, userId, [...await guestActivityFence(config, userId), ...issueBatch(current, record)])) return record
    }
    throw new HttpError(HTTP_STATUS.conflict, 'Gift issuance changed. Retry.')
  }

  async function claim(config: ApiConfig, userId: string, key: string, now: number): Promise<Receipt> {
    if (adapter.kind === 'outfit-gift' || adapter.kind === 'vehicle-gift')
      await requireRegisteredReward(config, userId)
    await requireAccountNotDeleting(config, userId)
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      const current = await requirePlayer(config, userId)
      const gift = await read(config, userId, key)
      if (!gift) throw new HttpError(HTTP_STATUS.notFound, 'Gift unavailable.')
      if (gift.status === 'revoked') throw new HttpError(HTTP_STATUS.gone, 'Gift is no longer available.')
      if (gift.status !== 'issued') return gift
      requireClaimWindow(gift, now)
      const plan = await adapter.planClaim(config, current, gift, now)
      if (await writePlayerOwnerBatch(config, userId, [...await guestActivityFence(config, userId), ...claimBatch(gift, plan, now)]))
        return { ...gift, status: plan.status, claimedAt: now,
          ...(plan.walletRevision === undefined ? {} : { walletRevision: plan.walletRevision }) }
    }
    throw new HttpError(HTTP_STATUS.conflict, 'Gift claim changed. Retry.')
  }

  async function revoke(config: ApiConfig, userId: string, key: string, now: number): Promise<Receipt> {
    await requireAccountNotDeleting(config, userId)
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      const current = await requirePlayer(config, userId)
      const gift = await read(config, userId, key)
      if (!gift) throw new HttpError(HTTP_STATUS.notFound, 'Gift unavailable.')
      if (gift.status === 'revoked') return gift
      if (gift.status !== 'issued' || !Number.isSafeInteger(now) || now < gift.issuedAt ||
          now >= gift.expiresAt)
        throw new HttpError(HTTP_STATUS.conflict, 'Gift cannot be revoked.')
      const operations = [...await guestActivityFence(config, userId), ...transientPartitionFence('userId', userId, deletionJobId),
        progressGuard(current, []), giftStatusPatch(gift, 'revoked', now)]
      if (await writePlayerOwnerBatch(config, userId, operations)) return { ...gift, status: 'revoked', revokedAt: now }
    }
    throw new HttpError(HTTP_STATUS.conflict, 'Gift revocation changed. Retry.')
  }

  return { read, issue, claim, revoke }
}

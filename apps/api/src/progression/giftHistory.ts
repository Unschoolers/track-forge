import { decodeGiftView, GIFT_HISTORY_PAGE_SIZE, isGiftHistoryCursor, type GiftHistoryPage, type GiftView } from '../../../../src/domain/progression/giftWire.js'
import { requireAccountNotDeleting } from '../account/accountDeletionStore.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { HttpError } from '../http/http.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import { withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { validateGiftRecord, type GiftRecord } from './giftDispatch.js'
import { readProgress } from './repository.js'

export { isGiftHistoryCursor } from '../../../../src/domain/progression/giftWire.js'

function project(record: GiftRecord, now: number): unknown {
  const common = {
    key: record.key, issuedAt: record.issuedAt, expiresAt: record.expiresAt,
    status: record.status === 'issued' && now >= record.expiresAt ? 'expired' : record.status,
    ...(record.claimedAt === undefined ? {} : { claimedAt: record.claimedAt }),
    ...(record.revokedAt === undefined ? {} : { revokedAt: record.revokedAt }),
    ...(record.message === undefined ? {} : { message: record.message }),
  }
  switch (record.kind) {
    case 'vehicle-gift':
      return { ...common, rewardKind: 'vehicle-skin', skinId: record.skinId, releaseWeek: record.releaseWeek }
    case 'outfit-gift':
      return { ...common, rewardKind: record.rewardKind, rewardId: record.rewardId, release: record.release,
        reward: { outfitId: record.reward.outfitId, label: record.reward.label, rarity: record.reward.rarity } }
    case 'reaction-gift':
      return { ...common, rewardKind: 'reaction', reactionId: record.reactionId }
    case 'paint-gift':
      if (record.rewardKind === 'paint-can')
        return { ...common, rewardKind: record.rewardKind, color: record.color, quantity: record.quantity }
      return { ...common, rewardKind: record.rewardKind, quantity: record.quantity,
        ...(record.status === 'claimed' ? { selection: record.selection } : {}) }
  }
}

/** Public fields only. A stored random result is disclosed after a successful claim. */
export function publicGift(record: GiftRecord, now: number): GiftView {
  if (!Number.isSafeInteger(now) || now < 0) throw new Error('Invalid gift history time.')
  const view = decodeGiftView(project(record, now))
  if (!view) throw new Error('Invalid public gift.')
  return view
}

function rowKey(raw: unknown): string {
  if (!raw || typeof raw !== 'object' || !('key' in raw) || !isGiftHistoryCursor(raw.key))
    throw new Error('Invalid stored gift history key.')
  return raw.key
}

/** The immutable key provides a stable descending order without a composite index.
 * New gifts may appear before the current cursor; restart to see them. */
export function giftHistoryPage(rows: readonly unknown[], userId: string, now: number, cursor?: string): GiftHistoryPage {
  if (rows.length > GIFT_HISTORY_PAGE_SIZE + 1) throw new Error('Invalid gift history page.')
  let previous = cursor
  const views = rows.map(raw => {
    const key = rowKey(raw)
    if (previous !== undefined && key >= previous) throw new Error('Invalid gift history order.')
    previous = key
    return publicGift(validateGiftRecord(raw, userId, key), now)
  })
  const items = views.slice(0, GIFT_HISTORY_PAGE_SIZE)
  const last = items.at(-1)
  return { items, ...(views.length > GIFT_HISTORY_PAGE_SIZE && last ? { nextCursor: last.key } : {}) }
}

async function requireHistoryAccess(config: ApiConfig, userId: string) {
  await requireAccountNotDeleting(config, userId)
  const progress = await readProgress(config, userId)
  if (progress?.accountDeletionRequestedAt !== undefined)
    throw new HttpError(HTTP_STATUS.gone, 'This Track Forge account is being deleted.')
}

export async function listGiftHistory(config: ApiConfig, userId: string, now: number, cursor?: string): Promise<GiftHistoryPage> {
  if (cursor !== undefined && !isGiftHistoryCursor(cursor))
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid gift history cursor.')
  await requireHistoryAccess(config, userId)
  const upper = cursor === undefined ? 'gift;' : `gift:${cursor}`
  const result = await withCosmosRetry(() => cosmosContainer(config, 'players').items.query<unknown>({
    query: `SELECT TOP ${GIFT_HISTORY_PAGE_SIZE + 1} * FROM c WHERE c.id >= @lower AND c.id < @upper ORDER BY c.id DESC`,
    parameters: [{ name: '@lower', value: 'gift:' }, { name: '@upper', value: upper }],
  }, { partitionKey: userId, maxItemCount: GIFT_HISTORY_PAGE_SIZE + 1 }).fetchAll())
  const page = giftHistoryPage(result.resources, userId, now, cursor)
  await requireHistoryAccess(config, userId)
  return page
}

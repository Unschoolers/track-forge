import type { GiftIssueCommand } from '@/domain/progression/giftWire'
import { isGiftKey, isShopCoinGiftQuantity, shopGiftCatalogId, MAX_GIFT_MESSAGE_LENGTH, MAX_PAINT_GIFT_QUANTITY, type GiftCatalogPage, type GiftableReward, type GiftReleaseSource } from '@/domain/progression/gifting'
import { isCareerReactionId } from '@/domain/progression/careerReactions'
import { isPaintColor } from '@/domain/progression/carPaint'
import { isGiftableVehicleSkin } from '@/domain/progression/vehicleSkins'

export interface GiftOption {
  readonly candidate: GiftableReward
  readonly source?: GiftReleaseSource
}

export function giftOptions(page: GiftCatalogPage): GiftOption[] {
  return page.candidates.flatMap<GiftOption>(candidate => candidate.availability === 'available'
    ? [{ candidate }]
    : page.released.filter(source => source.kind === candidate.kind && source.id === candidate.id)
      .map(source => ({ candidate, source })))
}

export function createGiftCommand(option: GiftOption, key: string, quantity: number, message: string): GiftIssueCommand {
  const trimmed = message.trim()
  if (!isGiftKey(key) || trimmed.length > MAX_GIFT_MESSAGE_LENGTH) throw new Error('Invalid gift details.')
  const base = { key, ...(trimmed ? { message: trimmed } : {}) }
  const { candidate, source } = option
  const rewardKind = candidate.kind
  const id = candidate.id
  if (candidate.availability === 'after-release' && (!source || source.kind !== rewardKind || source.id !== id))
    throw new Error('Reward release is not verified.')
  return selectedReward(base, candidate, source, quantity)
}

function selectedReward(
  base: { key: string; message?: string },
  candidate: GiftableReward,
  source: GiftReleaseSource | undefined,
  quantity: number,
): GiftIssueCommand {
  const { kind: rewardKind, id } = candidate
  switch (rewardKind) {
    case 'shop-coins':
      if (id === 'coins' && isShopCoinGiftQuantity(quantity)) return { ...base, rewardKind, quantity }
      break
    case 'shop-cosmetic':
      if (source?.kind === rewardKind && shopGiftCatalogId(source.shopKey) === id)
        return { ...base, rewardKind, shopKey: source.shopKey }
      break
    case 'vehicle-skin':
    case 'racer-card':
    case 'avatar':
      return releasedGift(base, rewardKind, id, source)
    case 'reaction':
      if (isCareerReactionId(id)) return { ...base, rewardKind, reactionId: id }
      break
    case 'paint-can':
      if (isPaintColor(id)) return { ...base, rewardKind, color: id, quantity: paintQuantity(quantity) }
      break
    case 'random-spray-can':
      if (id === 'random') return { ...base, rewardKind, quantity: paintQuantity(quantity) }
      break
  }
  throw new Error('Invalid gift selection.')
}

function releasedGift(
  base: { key: string; message?: string },
  kind: 'vehicle-skin' | 'racer-card' | 'avatar',
  id: string,
  source: GiftReleaseSource | undefined,
): GiftIssueCommand {
  if (source?.kind !== kind) throw new Error('Invalid gift selection.')
  if (source.kind === 'vehicle-skin' && isGiftableVehicleSkin(id))
    return { ...base, rewardKind: 'vehicle-skin', skinId: id, releaseWeek: source.release }
  if (source.kind === 'racer-card') return { ...base, rewardKind: 'racer-card', rewardId: id, release: source.release }
  if (source.kind === 'avatar') return { ...base, rewardKind: 'avatar', rewardId: id, release: source.release }
  throw new Error('Invalid gift selection.')
}

function paintQuantity(quantity: number): number {
  if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > MAX_PAINT_GIFT_QUANTITY)
    throw new Error('Invalid paint quantity.')
  return quantity
}

import type { GiftIssueCommand } from '@/domain/progression/giftWire'
import { isGiftKey, MAX_GIFT_MESSAGE_LENGTH, MAX_PAINT_GIFT_QUANTITY, type GiftCatalogPage, type GiftableReward, type GiftReleaseSource } from '@/domain/progression/gifting'
import { isCareerReactionId } from '@/domain/progression/careerReactions'
import { isPaintColor } from '@/domain/progression/carPaint'
import { VEHICLE_SKINS, type VehicleSkinId } from '@/domain/progression/vehicleSkins'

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
  switch (rewardKind) {
    case 'vehicle-skin':
      if (source?.kind === rewardKind && Object.hasOwn(VEHICLE_SKINS, id))
        return { ...base, rewardKind, skinId: id as VehicleSkinId, releaseWeek: source.release }
      break
    case 'racer-card':
      if (source?.kind === rewardKind) return { ...base, rewardKind, rewardId: id, release: source.release }
      break
    case 'avatar':
      if (source?.kind === rewardKind) return { ...base, rewardKind, rewardId: id, release: source.release }
      break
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

function paintQuantity(quantity: number): number {
  if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > MAX_PAINT_GIFT_QUANTITY)
    throw new Error('Invalid paint quantity.')
  return quantity
}

import { decodeDriverProgress, type DriverProgressSnapshot } from '@/domain/progression/driverXp'
import { isCareerReactionId } from '@/domain/progression/careerReactions'
import { ownsReaction } from '@/domain/progression/reactionLoadout'
import { canonicalOutfit } from '@/domain/progression/outfits'
import { vehicleSkinSelection, VEHICLE_SKIN_SLOTS } from '@/domain/progression/vehicleSkins'
import { decodeShopWallet, ownsShopItem, type ShopWallet } from '@/domain/progression/shopWallet'
import type { GiftOption } from './giftSelection'

export interface GiftOwnership {
  readonly shop?: ShopWallet | undefined
  readonly skins: ReadonlySet<string>
  readonly outfits: ReadonlySet<string> | undefined
  readonly driver: DriverProgressSnapshot | undefined
}

/** A lookup snapshot is advisory. The server checks ownership again at claim time. */
export function decodeGiftOwnership(progress: Record<string, unknown>): GiftOwnership {
  const skins = new Set<string>()
  for (const key of Object.keys(VEHICLE_SKIN_SLOTS)) {
    const skin = vehicleSkinSelection(key)
    if (!skin) continue
    const state = progress[VEHICLE_SKIN_SLOTS[skin].field]
    if (state === 'owned' || state === 'equipped') skins.add(skin)
  }
  const outfits = Array.isArray(progress.ownedOutfits) && progress.ownedOutfits.every(id => typeof id === 'string')
    ? new Set<string>(progress.ownedOutfits.map(canonicalOutfit)) : undefined
  const shop = decodeShopWallet(progress.shop)
  if (!shop) throw new Error('Invalid Shop ownership snapshot.')
  return { skins, outfits, shop, driver: decodeDriverProgress(progress.driverProgress) }
}

export function giftAlreadyOwned(option: GiftOption, ownership?: GiftOwnership): boolean {
  if (!ownership) return false
  const { kind, id } = option.candidate
  switch (kind) {
    case 'shop-coins': return false
    case 'shop-cosmetic': return Boolean(ownership.shop && option.source?.kind === kind && ownsShopItem(ownership.shop, option.source.shopKey))
    case 'vehicle-skin': return ownership.skins.has(id)
    case 'racer-card':
    case 'avatar': return ownership.outfits?.has(canonicalOutfit(id)) ?? false
    case 'reaction': return Boolean(ownership.driver && isCareerReactionId(id) && ownsReaction(id, ownership.driver))
    case 'paint-can':
    case 'random-spray-can': return false
  }
}

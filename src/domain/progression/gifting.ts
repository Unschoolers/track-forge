import type { ShopKey } from './shopCatalog.js'

/** Every reward definition must explicitly choose its gifting policy.
 * Release eligibility is checked by the server, never inferred from bundled artwork. */
export type GiftingPolicy = 'available' | 'after-release' | 'not-giftable'
export type GiftAvailability = Exclude<GiftingPolicy, 'not-giftable'>

export type GiftProtocolVersion = 1 | 2
export type ShopGiftKind = 'shop-coins' | 'shop-cosmetic'
export type GiftRewardKind = 'vehicle-skin' | 'racer-card' | 'avatar' | 'paint-can' | 'random-spray-can' | 'reaction' | ShopGiftKind

export type ShopGiftReward =
  | { readonly rewardKind: 'shop-coins'; readonly quantity: number }
  | { readonly rewardKind: 'shop-cosmetic'; readonly shopKey: ShopKey }

export function isShopGiftKind(value: unknown): value is ShopGiftKind {
  return value === 'shop-coins' || value === 'shop-cosmetic'
}

export function shopGiftCatalogId(key: ShopKey): string {
  return `${key.car}:${key.item}`
}

/** A catalog entry identifies a reward, not permission to grant it. */
export interface GiftableReward {
  readonly kind: GiftRewardKind
  readonly id: string
  readonly availability: GiftAvailability
}

/** Admin-only read model. Candidates are definitions; released sources are independently verified. */
export type GiftReleaseSource =
  | { readonly kind: 'vehicle-skin' | 'racer-card'; readonly id: string; readonly release: number }
  | { readonly kind: 'avatar'; readonly id: string; readonly release: string;
    readonly preview?: { readonly label: string; readonly rarity: string } }

  | { readonly kind: 'shop-cosmetic'; readonly id: string; readonly release: number; readonly shopKey: ShopKey }

export interface GiftCatalogPage {
  readonly candidates: readonly GiftableReward[]
  readonly released: readonly GiftReleaseSource[]
  readonly nextWeek?: number
}

export const MAX_GIFT_MESSAGE_LENGTH = 500
export const MAX_PAINT_GIFT_QUANTITY = 100
export const MAX_SHOP_COIN_GIFT_QUANTITY = 1000

export function isShopCoinGiftQuantity(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 && value <= MAX_SHOP_COIN_GIFT_QUANTITY
}

const GIFT_KEY_PATTERN = /^[a-f0-9]{32}$/

export function isGiftKey(value: unknown): value is string {
  return typeof value === 'string' && GIFT_KEY_PATTERN.test(value)
}

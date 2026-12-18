/** Every reward definition must explicitly choose its gifting policy.
 * Release eligibility is checked by the server, never inferred from bundled artwork. */
export type GiftingPolicy = 'available' | 'after-release' | 'not-giftable'
export type GiftAvailability = Exclude<GiftingPolicy, 'not-giftable'>

export type GiftRewardKind = 'vehicle-skin' | 'racer-card' | 'avatar' | 'paint-can' | 'random-spray-can' | 'reaction'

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

export interface GiftCatalogPage {
  readonly candidates: readonly GiftableReward[]
  readonly released: readonly GiftReleaseSource[]
  readonly nextWeek?: number
}

export const MAX_GIFT_MESSAGE_LENGTH = 500
export const MAX_PAINT_GIFT_QUANTITY = 100
const GIFT_KEY_PATTERN = /^[a-f0-9]{32}$/

export function isGiftKey(value: unknown): value is string {
  return typeof value === 'string' && GIFT_KEY_PATTERN.test(value)
}

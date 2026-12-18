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

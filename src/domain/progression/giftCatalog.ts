import { CAR_IDS } from '../carId.js'
import { PAINT_IDS } from './carPaint.js'
import { seasonalFeatureRegistry } from './seasonalFeatureRegistry.js'
import type { GiftableReward, GiftingPolicy, GiftRewardKind } from './gifting.js'
import { racerCardOutfit } from './racerCards.js'
import { CAREER_REACTIONS } from './reactionLoadout.js'
import { visitSeasonalFeature, type SeasonalFeature, type SeasonalFeatureAdapters } from './seasonalFeature.js'

function candidate(kind: GiftRewardKind, id: string, policy: GiftingPolicy): GiftableReward[] {
  return policy === 'not-giftable' ? [] : [{ kind, id, availability: policy }]
}

/** Every seasonal feature kind must explicitly project its giftable rewards or exclude itself. */
const seasonalGiftAdapters = {
  'vehicle-skin': feature => candidate('vehicle-skin', feature.id, feature.gifting),
  'racer-card': feature => CAR_IDS.flatMap(car =>
    candidate('racer-card', racerCardOutfit(car, feature.definition.rarity), feature.gifting)),
  'seasonal-quest': feature => candidate('avatar', feature.definition.outfitId, feature.gifting),
  'weekly-cup': () => [],
  'weekly-rotation': () => [],
  'paint-boost': () => [],
  'forge-pass': () => [],
  'live-challenge': () => [],
  'season-championship': () => [],
} satisfies SeasonalFeatureAdapters<GiftableReward[]>

type NonSeasonalGiftKind = Exclude<GiftRewardKind, 'vehicle-skin' | 'racer-card' | 'avatar'>

const nonSeasonalGiftSources = {
  'paint-can': () => PAINT_IDS.flatMap(id => candidate('paint-can', id, 'available')),
  'random-spray-can': () => candidate('random-spray-can', 'random', 'available'),
  reaction: () => Object.keys(CAREER_REACTIONS).flatMap(id => candidate('reaction', id, 'available')),
} satisfies Record<NonSeasonalGiftKind, () => GiftableReward[]>

function uniqueCandidates(candidates: readonly GiftableReward[]): GiftableReward[] {
  const result = new Map<string, GiftableReward>()
  for (const reward of candidates) {
    const key = `${reward.kind}:${reward.id}`
    const previous = result.get(key)
    if (previous && previous.availability !== reward.availability)
      throw new Error(`Conflicting gifting policies: ${key}`)
    result.set(key, reward)
  }
  return [...result.values()]
}

/** Internal definition catalog only. A server-side release check and authorized grant
 * are mandatory before a candidate can be offered or delivered to a player. */
export function giftCandidates(quests: readonly SeasonalFeature<'seasonal-quest'>[] = []): GiftableReward[] {
  const seasonal = seasonalFeatureRegistry(quests).flatMap(feature =>
    visitSeasonalFeature<GiftableReward[]>(feature, seasonalGiftAdapters))
  const nonSeasonal = Object.values(nonSeasonalGiftSources).flatMap(source => source())
  return uniqueCandidates([...seasonal, ...nonSeasonal])
}

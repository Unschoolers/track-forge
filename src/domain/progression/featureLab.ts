import { WEEKLY_PAINT_BOOST_FEATURE } from './carPaint.js'
import { CAR_IDS } from '../carId.js'
import { RACER_CARD_FEATURES, RACER_CARD_RARITIES, racerCardOutfit } from './racerCards.js'
import { VEHICLE_SKIN_FEATURES, type VehicleSkinId } from './vehicleSkins.js'
import { WEEKLY_EVENT_FEATURES, WEEKLY_ROTATION_FEATURE } from '../race/weeklyEvents.js'
import { PODIUM_AVATAR_FEATURE } from './outfits.js'
import { RED_FURY_CHALLENGE, RED_FURY_CHALLENGE_ID } from './liveChallenge.js'
import type { SeasonalFeature, SeasonalFeatureKind } from './seasonalFeature.js'

const LIVE_CHALLENGE_FEATURES = [
  { kind: 'live-challenge', id: RED_FURY_CHALLENGE_ID, definition: RED_FURY_CHALLENGE, preview: { mode: 'read-only', title: 'Red Fury' } },
] as const satisfies readonly SeasonalFeature<'live-challenge'>[]

/** The registry assembles authoritative production definitions, not a second seasonal catalog. */
export function seasonalFeatureRegistry(quests: readonly SeasonalFeature<'seasonal-quest'>[] = []): readonly SeasonalFeature[] {
  const sources = {
    'vehicle-skin': Object.values(VEHICLE_SKIN_FEATURES),
    'racer-card': RACER_CARD_RARITIES.map(rarity => RACER_CARD_FEATURES[rarity]),
    'podium-avatar': [PODIUM_AVATAR_FEATURE],
    'weekly-cup': WEEKLY_EVENT_FEATURES,
    'weekly-rotation': [WEEKLY_ROTATION_FEATURE],
    'paint-boost': [WEEKLY_PAINT_BOOST_FEATURE],
    'seasonal-quest': quests,
    'live-challenge': LIVE_CHALLENGE_FEATURES,
  } satisfies { [K in SeasonalFeatureKind]: readonly SeasonalFeature<K>[] }
  const features: SeasonalFeature[] = Object.values(sources).flat()
  const ids = new Set<string>()
  for (const feature of features) {
    const key = feature.kind + ':' + feature.id
    if (ids.has(key)) throw new Error('Duplicate seasonal feature: ' + key)
    ids.add(key)
  }
  return features
}

export function featureLabCatalog() {
  return {
    cards: CAR_IDS.flatMap(car => RACER_CARD_RARITIES.map(rarity => ({
      id: racerCardOutfit(car, rarity), car, rarity, ...RACER_CARD_FEATURES[rarity].preview,
    }))),
    skins: (Object.keys(VEHICLE_SKIN_FEATURES) as VehicleSkinId[]).map(id => ({
      id: id as VehicleSkinId, ...VEHICLE_SKIN_FEATURES[id].definition, ...VEHICLE_SKIN_FEATURES[id].preview,
    })),
    weeklyEvents: WEEKLY_EVENT_FEATURES.map(feature => feature.definition),
    liveChallenges: LIVE_CHALLENGE_FEATURES.map(feature => feature.definition),
  }
}

export function isFeatureLabSkin(value: unknown): value is VehicleSkinId {
  return typeof value === 'string' && Object.hasOwn(VEHICLE_SKIN_FEATURES, value)
}

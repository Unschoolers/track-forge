import { SEASON_CHAMPIONSHIP } from './winterEdition.js'
import { FORGE_PASS } from './winterEdition.js'
import { seasonSlots, type SeasonDefinition } from './seasonDefinition.js'
import { backgroundDefinitionForReward, seasonBackgroundFeature, type SeasonBackgroundDefinition } from './seasonBackground.js'
import { WEEKLY_PAINT_BOOST_FEATURE } from './carPaint.js'
import { RACER_CARD_FEATURES, RACER_CARD_RARITIES } from './racerCards.js'
import { registeredStudioSkins, VEHICLE_SKIN_FEATURES } from './vehicleSkins.js'
import { WEEKLY_EVENT_FEATURES, WEEKLY_ROTATION_FEATURE } from '../race/weeklyEvents.js'
import { RED_FURY_CHALLENGE, RED_FURY_CHALLENGE_ID } from './liveChallenge.js'
import type { SeasonalFeature, SeasonalFeatureKind } from './seasonalFeature.js'

const LIVE_CHALLENGE_FEATURES = [
  { kind: 'live-challenge', gifting: 'not-giftable', id: RED_FURY_CHALLENGE_ID, definition: RED_FURY_CHALLENGE, preview: { mode: 'read-only', title: 'Red Fury' } },
] as const satisfies readonly SeasonalFeature<'live-challenge'>[]

export const SEASON_CHAMPIONSHIP_FEATURE = {
  id: SEASON_CHAMPIONSHIP.id, kind: 'season-championship', definition: SEASON_CHAMPIONSHIP,
  gifting: 'not-giftable', preview: { places: [1, 2, 3, 4] },
} as const satisfies SeasonalFeature<'season-championship'>

function backgroundFeatures(seasons: readonly SeasonDefinition[], pinned: readonly SeasonBackgroundDefinition[]) {
  const features = new Map(pinned.map(definition => {
    const feature = seasonBackgroundFeature(definition)
    return [feature.id, feature] as const
  }))
  for (const season of seasons) {
    for (const { reward } of seasonSlots(season)) {
      if (reward?.kind !== 'background') continue
      const feature = seasonBackgroundFeature(backgroundDefinitionForReward(season.id, reward))
      if (!features.has(feature.id)) features.set(feature.id, feature)
    }
  }
  return [...features.values()]
}

/** The registry assembles authoritative production definitions, not a second seasonal catalog. */
export function seasonalFeatureRegistry(quests: readonly SeasonalFeature<'seasonal-quest'>[] = [], seasons: readonly SeasonDefinition[] = [],
  backgrounds: readonly SeasonBackgroundDefinition[] = []): readonly SeasonalFeature[] {
  const sources = {
    'vehicle-skin': [...Object.values(VEHICLE_SKIN_FEATURES), ...registeredStudioSkins()],
    'racer-card': RACER_CARD_RARITIES.map(rarity => RACER_CARD_FEATURES[rarity]),
    'weekly-cup': WEEKLY_EVENT_FEATURES,
    'weekly-rotation': [WEEKLY_ROTATION_FEATURE],
    'paint-boost': [WEEKLY_PAINT_BOOST_FEATURE],
    'seasonal-quest': quests,
    'season-background': backgroundFeatures(seasons, backgrounds),
    'forge-pass': [{ kind: 'forge-pass', id: FORGE_PASS.id, definition: FORGE_PASS, gifting: 'not-giftable',
      preview: { mode: 'read-only', title: FORGE_PASS.title } },
      ...seasons.map(season => ({ kind: 'forge-pass' as const, id: season.id, definition: season, gifting: 'not-giftable' as const,
        preview: { mode: 'read-only' as const, title: season.title } })),
    ],
    'live-challenge': LIVE_CHALLENGE_FEATURES,
    'season-championship': [SEASON_CHAMPIONSHIP_FEATURE],
  } satisfies { [K in SeasonalFeatureKind]: readonly SeasonalFeature<K>[] }
  const features: SeasonalFeature[] = Object.values(sources).flat()
  const ids = new Set<string>()
  for (const feature of features) {
    const key = `${feature.kind}:${feature.id}`
    if (ids.has(key)) throw new Error(`Duplicate seasonal feature: ${key}`)
    ids.add(key)
  }
  return features
}

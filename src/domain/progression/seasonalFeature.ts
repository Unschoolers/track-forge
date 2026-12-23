import type { GiftingPolicy } from './gifting.js'
import type { CarId } from '../carId.js'
import type { WeeklyEventDefinition } from '../race/weeklyEventDefinition.js'
import type { QuestKind } from './questKinds.js'
import type { SEASON_CHAMPIONSHIP } from './winterEdition.js'
import type { LiveChallenge } from './liveChallengeDefinition.js'
import type { SeasonBackgroundDefinition } from './backgroundCollectible.js'

export const RACER_CARD_RARITIES = ['Common', 'Rare', 'Super Rare', 'Legendary'] as const
export type RacerCardRarity = typeof RACER_CARD_RARITIES[number]

export interface AvatarReward {
  readonly outfitId: string
  readonly label: string
  readonly rarity: RacerCardRarity
}

export interface SeasonalQuestDefinition {
  readonly id: string
  readonly title: string
  readonly startsAt: number
  readonly endsAt: number
  readonly activity: QuestKind
  readonly target: number
  readonly outfitId: string
  /** Legacy configurations use Common; rarity is presentation only. */
  readonly rarity?: RacerCardRarity
}

/** A new feature kind must define both its production data and its preview input. */
interface SeasonalFeatureTypes {
  'vehicle-skin': { definition: { readonly car: CarId; readonly label: string }; preview: { readonly description: string } }
  'racer-card': { definition: { readonly rarity: RacerCardRarity; readonly maxRank: number; readonly divisor: number | null }; preview: { readonly rank: number; readonly entrants: number } }
  'weekly-cup': { definition: WeeklyEventDefinition; preview: { readonly mode: 'placement' } }
  'weekly-rotation': { definition: { readonly startWeek: number; readonly firstCycle: readonly CarId[]; readonly cycle: readonly CarId[] }; preview: { readonly mode: 'calendar' } }
  'paint-boost': { definition: { readonly normal: readonly [number, number, number, number]; readonly featured: readonly [number, number, number, number] }; preview: { readonly mode: 'featured-car' } }
  'seasonal-quest': { definition: SeasonalQuestDefinition; preview: { readonly mode: 'activity' } }
  'season-background': { definition: SeasonBackgroundDefinition; preview: { readonly mode: 'background' } }
  'forge-pass': { definition: { readonly id: string; readonly title: string; readonly startsAt: number; readonly endsAt: number; readonly levels: number }; preview: { readonly mode: 'read-only'; readonly title: string } }
  'season-championship': {
    definition: typeof SEASON_CHAMPIONSHIP
    preview: { readonly places: readonly [number, number, number, number] }
  }
  'live-challenge': { definition: LiveChallenge; preview: { readonly mode: 'read-only'; readonly title: string } }
}
export type SeasonalFeatureKind = keyof SeasonalFeatureTypes
export type SeasonalFeature<K extends SeasonalFeatureKind = SeasonalFeatureKind> = {
  [P in K]: Readonly<{ kind: P; id: string; gifting: GiftingPolicy }> & Readonly<SeasonalFeatureTypes[P]>
}[K]

/** Exhaustive ports: adding a kind requires a corresponding adapter, not a default branch. */
export type SeasonalFeatureAdapters<Result> = {
  [K in SeasonalFeatureKind]: (feature: SeasonalFeature<K>) => Result
}

export function visitSeasonalFeature<Result>(feature: SeasonalFeature, adapters: SeasonalFeatureAdapters<Result>): Result {
  switch (feature.kind) {
    case 'vehicle-skin': return adapters['vehicle-skin'](feature)
    case 'racer-card': return adapters['racer-card'](feature)
    case 'weekly-cup': return adapters['weekly-cup'](feature)
    case 'weekly-rotation': return adapters['weekly-rotation'](feature)
    case 'paint-boost': return adapters['paint-boost'](feature)
    case 'seasonal-quest': return adapters['seasonal-quest'](feature)
    case 'season-background': return adapters['season-background'](feature)
    case 'forge-pass': return adapters['forge-pass'](feature)
    case 'live-challenge': return adapters['live-challenge'](feature)
    case 'season-championship': return adapters['season-championship'](feature)
  }
  const unsupported: never = feature
  throw new Error(`Unregistered seasonal feature: ${String(unsupported)}`)
}

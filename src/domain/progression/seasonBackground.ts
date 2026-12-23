import type { AssetRef } from '../contentStudio/cardBackground.js'
import { isSeasonId, type SeasonDefinition } from './seasonDefinition.js'
import type { SeasonalFeature } from './seasonalFeature.js'
import { backgroundRewardId, decodeBackgroundReward, type BackgroundReward, type SeasonBackgroundArt } from './backgroundCollectible.js'
export type { SeasonBackgroundArt } from './backgroundCollectible.js'

/** A seasonal welcome background is pinned to an exact published image or bundled theme. */
export interface SeasonBackgroundDefinition {
  readonly id: string
  readonly seasonId: string
  readonly title: string
  readonly artwork: SeasonBackgroundArt
}
export type SeasonBackgroundAward = SeasonBackgroundDefinition & { readonly acquiredAt: number }

// At most 65 releases, each with up to 40 levels, a configured and an automatic welcome.
const MAX_BACKGROUNDS = 65 * 42
const MAX_DATE_MS = 8_640_000_000_000_000

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function decodeSeasonBackgroundDefinition(value: unknown): SeasonBackgroundDefinition | undefined {
  if (!record(value)) return undefined
  const { id, seasonId, title, artwork, ...extra } = value
  if (Object.keys(extra).length || !isSeasonId(seasonId)) return undefined
  const reward = decodeBackgroundReward({ kind: 'background', title, artwork })
  if (!reward || id !== backgroundRewardId(reward.artwork)) return undefined
  return { id, seasonId, title: reward.title, artwork: reward.artwork }
}

export function decodeSeasonBackgroundAward(value: unknown): SeasonBackgroundAward | undefined {
  if (!record(value)) return undefined
  const { acquiredAt, ...definition } = value
  if (typeof acquiredAt !== 'number' || !Number.isSafeInteger(acquiredAt) || acquiredAt < 0 || acquiredAt > MAX_DATE_MS)
    return undefined
  const background = decodeSeasonBackgroundDefinition(definition)
  return background ? { ...background, acquiredAt } : undefined
}

function decodeBackgrounds<T extends SeasonBackgroundDefinition>(value: unknown, decode: (item: unknown) => T | undefined,
  key: (item: T) => string): T[] | undefined {
  if (!Array.isArray(value) || value.length > MAX_BACKGROUNDS) return undefined
  const result: T[] = []
  const seen = new Set<string>()
  for (const raw of value) {
    const item = decode(raw)
    if (!item || seen.has(key(item))) return undefined
    seen.add(key(item))
    result.push(item)
  }
  return result
}

export function decodeSeasonBackgroundAwards(value: unknown): SeasonBackgroundAward[] | undefined {
  return decodeBackgrounds(value, decodeSeasonBackgroundAward, item => item.id)
}

export function decodeSeasonBackgroundDefinitions(value: unknown): SeasonBackgroundDefinition[] | undefined {
  return decodeBackgrounds(value, decodeSeasonBackgroundDefinition, item => item.seasonId)
}

/** The welcome artwork is independent of every pass level, including its existing welcome slot. */
export function seasonBackgroundDefinition(season: SeasonDefinition, poster?: AssetRef): SeasonBackgroundDefinition {
  return backgroundDefinitionForReward(season.id, { kind: 'background', title: season.title, artwork: poster ?? season.theme })
}

export function backgroundDefinitionForReward(seasonId: string, reward: BackgroundReward): SeasonBackgroundDefinition {
  return { id: backgroundRewardId(reward.artwork), seasonId, title: reward.title, artwork: reward.artwork }
}

/** Earned only through the season or its automatic welcome; not issuable as an individual admin gift. */
export function seasonBackgroundFeature(definition: SeasonBackgroundDefinition): SeasonalFeature<'season-background'> {
  return { kind: 'season-background', id: `${definition.seasonId}:${definition.id}`, definition, gifting: 'not-giftable', preview: { mode: 'background' } }
}

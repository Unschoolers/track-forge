import { decodeAssetRef, type AssetRef } from '../contentStudio/cardBackground.js'
import { isSeasonId, type SeasonDefinition } from './seasonDefinition.js'
import type { SeasonalFeature } from './seasonalFeature.js'

/** A seasonal welcome background is pinned to an exact published image or bundled theme. */
export type SeasonBackgroundArt = AssetRef | SeasonDefinition['theme']
export interface SeasonBackgroundDefinition {
  readonly seasonId: string
  readonly title: string
  readonly artwork: SeasonBackgroundArt
}
export type SeasonBackgroundAward = SeasonBackgroundDefinition & { readonly acquiredAt: number }

const THEMES = ['winter', 'blue', 'red', 'green', 'yellow'] as const
const MAX_BACKGROUNDS = 65
const MAX_DATE_MS = 8_640_000_000_000_000
const MAX_TITLE = 80

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function artwork(value: unknown): SeasonBackgroundArt | undefined {
  return THEMES.find(theme => theme === value) ?? decodeAssetRef(value)
}

export function decodeSeasonBackgroundDefinition(value: unknown): SeasonBackgroundDefinition | undefined {
  if (!record(value) || Object.keys(value).length !== 3 || !isSeasonId(value.seasonId) ||
    typeof value.title !== 'string' || !value.title.trim() || value.title.length > MAX_TITLE) return undefined
  const art = artwork(value.artwork)
  return art ? { seasonId: value.seasonId, title: value.title, artwork: art } : undefined
}

export function decodeSeasonBackgroundAward(value: unknown): SeasonBackgroundAward | undefined {
  if (!record(value)) return undefined
  const { acquiredAt, ...definition } = value
  if (typeof acquiredAt !== 'number' || !Number.isSafeInteger(acquiredAt) || acquiredAt < 0 || acquiredAt > MAX_DATE_MS)
    return undefined
  const background = decodeSeasonBackgroundDefinition(definition)
  return background ? { ...background, acquiredAt } : undefined
}

function decodeBackgrounds<T extends SeasonBackgroundDefinition>(value: unknown, decode: (item: unknown) => T | undefined): T[] | undefined {
  if (!Array.isArray(value) || value.length > MAX_BACKGROUNDS) return undefined
  const result: T[] = []
  const seen = new Set<string>()
  for (const raw of value) {
    const item = decode(raw)
    if (!item || seen.has(item.seasonId)) return undefined
    seen.add(item.seasonId)
    result.push(item)
  }
  return result
}

export function decodeSeasonBackgroundAwards(value: unknown): SeasonBackgroundAward[] | undefined {
  return decodeBackgrounds(value, decodeSeasonBackgroundAward)
}

export function decodeSeasonBackgroundDefinitions(value: unknown): SeasonBackgroundDefinition[] | undefined {
  return decodeBackgrounds(value, decodeSeasonBackgroundDefinition)
}

/** The welcome artwork is independent of every pass level, including its existing welcome slot. */
export function seasonBackgroundDefinition(season: SeasonDefinition, poster?: AssetRef): SeasonBackgroundDefinition {
  return { seasonId: season.id, title: season.title, artwork: poster ?? season.theme }
}

/** Free on first eligible sync; not issuable as an individual admin gift. */
export function seasonBackgroundFeature(definition: SeasonBackgroundDefinition): SeasonalFeature<'season-background'> {
  return { kind: 'season-background', id: definition.seasonId, definition, gifting: 'not-giftable', preview: { mode: 'background' } }
}

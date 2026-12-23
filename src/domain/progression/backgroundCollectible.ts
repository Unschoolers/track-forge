import { decodeAssetRef, type AssetRef } from '../contentStudio/cardBackground.js'

const THEMES = ['winter', 'blue', 'red', 'green', 'yellow', 'hearth', 'circuit'] as const
const MAX_TITLE = 80
export type SeasonBackgroundArt = AssetRef | typeof THEMES[number]
/** Ownership refers to the exact collectible, with the season as attribution. */
export interface SeasonBackgroundDefinition {
  readonly id: string
  readonly seasonId: string
  readonly title: string
  readonly artwork: SeasonBackgroundArt
}

export interface BackgroundReward {
  readonly kind: 'background'
  readonly title: string
  readonly artwork: SeasonBackgroundArt
}

export function decodeBackgroundArtwork(value: unknown): SeasonBackgroundArt | undefined {
  return THEMES.find(theme => theme === value) ?? decodeAssetRef(value)
}

/** One exact art revision is one collectible, regardless of how many seasons award it. */
export function backgroundRewardId(artwork: SeasonBackgroundArt): string {
  return typeof artwork === 'string' ? `theme:${artwork}` : `asset:${artwork.id}@${artwork.revision}`
}

export function decodeBackgroundReward(value: unknown): BackgroundReward | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== 3) return undefined
  const { kind, title, artwork } = value as Record<string, unknown>
  if (kind !== 'background' || typeof title !== 'string' || !title.trim() || title.length > MAX_TITLE) return undefined
  const art = decodeBackgroundArtwork(artwork)
  return art ? { kind, title, artwork: art } : undefined
}

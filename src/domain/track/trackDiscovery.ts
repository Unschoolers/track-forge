/** Stable descriptive labels shared by track discovery surfaces. */
export const TRACK_TAGS = [
  { id: 'technical', label: 'Technical' },
  { id: 'high-speed', label: 'High Speed' },
  { id: 'jumps', label: 'Jumps' },
  { id: 'bridges', label: 'Bridges' },
  { id: 'off-road', label: 'Off-road' },
  { id: 'beginner-friendly', label: 'Beginner Friendly' },
] as const

/** Old tracks and listings can still carry the retired race tag. */
export type TrackTagId = TrackTag['id'] | 'drifting'
export type TrackTag = (typeof TRACK_TAGS)[number]
export const MAX_TRACK_TAGS = 3
export const TRACK_SHORT_CODE_LENGTH = 5
export const SHORT_GHOST_DURATION_SECONDS = 60
export const MEDIUM_GHOST_DURATION_SECONDS = 180
export const MAX_MARKETPLACE_SEARCH_CHARS = 128
export const MAX_MARKETPLACE_CURSOR_LENGTH = 8192

const TRACK_TAG_IDS: ReadonlySet<string> = new Set(TRACK_TAGS.map(({ id }) => id))

export function isTrackTag(value: unknown): value is TrackTag['id'] {
  return typeof value === 'string' && TRACK_TAG_IDS.has(value)
}

/** Preserve historical metadata on read. Only catalog tags are selectable. */
export function normalizeTrackTags(value: unknown): readonly TrackTagId[] | undefined {
  if (!Array.isArray(value) || value.length > MAX_TRACK_TAGS) return undefined
  const tags: TrackTagId[] = []
  for (const candidate of value) {
    if ((candidate !== 'drifting' && !isTrackTag(candidate)) || tags.includes(candidate)) return undefined
    tags.push(candidate)
  }
  return tags
}

export function normalizeTrackTagSelection(value: unknown): readonly TrackTag['id'][] | undefined {
  const tags = normalizeTrackTags(value)
  return tags?.every(isTrackTag) ? tags : undefined
}

export function trackTagLabels(tags: readonly TrackTagId[] = []): string {
  return tags.map(id => TRACK_TAGS.find(tag => tag.id === id)?.label).filter(Boolean).join(' · ')
}

export function isTrackShortCode(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9A-Z]{5}$/.test(value)
}

export type GhostDurationClass = 'short' | 'medium' | 'long' | 'unknown'

/** Classifies a creator ghost's duration in seconds. */
export function classifyGhostDuration(seconds: unknown): GhostDurationClass {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) return 'unknown'
  if (seconds < SHORT_GHOST_DURATION_SECONDS) return 'short'
  if (seconds <= MEDIUM_GHOST_DURATION_SECONDS) return 'medium'
  return 'long'
}

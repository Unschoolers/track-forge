/** Stable descriptive labels shared by track discovery surfaces. */
export const TRACK_TAGS = [
  { id: 'technical', label: 'Technical' },
  { id: 'high-speed', label: 'High Speed' },
  { id: 'drifting', label: 'Drifting' },
  { id: 'jumps', label: 'Jumps' },
  { id: 'bridges', label: 'Bridges' },
  { id: 'off-road', label: 'Off-road' },
  { id: 'beginner-friendly', label: 'Beginner Friendly' },
] as const

export type TrackTagId = (typeof TRACK_TAGS)[number]['id']
export type TrackTag = (typeof TRACK_TAGS)[number]
export const MAX_TRACK_TAGS = 3
export const TRACK_SHORT_CODE_LENGTH = 5
export const SHORT_GHOST_DURATION_SECONDS = 60
export const MEDIUM_GHOST_DURATION_SECONDS = 180
export const MAX_MARKETPLACE_SEARCH_CHARS = 128
export const MAX_MARKETPLACE_CURSOR_LENGTH = 8192

const TRACK_TAG_IDS: ReadonlySet<string> = new Set(TRACK_TAGS.map(({ id }) => id))

export function isTrackTag(value: unknown): value is TrackTagId {
  return typeof value === 'string' && TRACK_TAG_IDS.has(value)
}

/** Strictly validates optional authored tags; malformed data is rejected by the codec. */
export function normalizeTrackTags(value: unknown): readonly TrackTagId[] | undefined {
  if (!Array.isArray(value) || value.length > MAX_TRACK_TAGS) return undefined
  const tags: TrackTagId[] = []
  for (const candidate of value) {
    if (!isTrackTag(candidate) || tags.includes(candidate)) return undefined
    tags.push(candidate)
  }
  return tags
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

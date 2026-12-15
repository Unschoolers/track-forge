import { DEFAULT_WEATHER, isWeatherId, type WeatherId } from './weather.js'

export const DIFFICULTY_IDS = ['easy', 'normal', 'hard'] as const
export const LIGHTING_MODES = ['day', 'night'] as const
export type DifficultyId = (typeof DIFFICULTY_IDS)[number]
export type LightingMode = (typeof LIGHTING_MODES)[number]

export const GHOST_ORIGINS = ['personal', 'creator', 'friend', 'weekly'] as const
export type GhostOrigin = (typeof GHOST_ORIGINS)[number]
export function isGhostOrigin(value: unknown): value is GhostOrigin {
  return GHOST_ORIGINS.some(origin => origin === value)
}

export function isDifficultyId(value: unknown): value is DifficultyId {
  return DIFFICULTY_IDS.some(id => id === value)
}
export function isLightingMode(value: unknown): value is LightingMode {
  return LIGHTING_MODES.some(mode => mode === value)
}

export interface GhostRaceConditions {
  readonly difficulty: DifficultyId
  readonly lighting: LightingMode
  readonly weather: WeatherId
}

/** Older replays did not record these settings. */
export const LEGACY_GHOST_CONDITIONS: GhostRaceConditions = {
  difficulty: 'normal', lighting: 'day', weather: DEFAULT_WEATHER,
}

export function decodeGhostRaceConditions(value: unknown): GhostRaceConditions | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const raw = value as Record<string, unknown>
  if (!isDifficultyId(raw.difficulty) || !isLightingMode(raw.lighting) || !isWeatherId(raw.weather)) return undefined
  return { difficulty: raw.difficulty, lighting: raw.lighting, weather: raw.weather }
}

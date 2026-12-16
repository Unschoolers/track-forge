import { MAX_CUP_ROUNDS, validCupLineup } from './cupLineup.js'
import { isRaceLapCount, type RaceLapCount } from './raceLaps.js'
import { isLightingMode, type LightingMode } from './ghostRaceConditions.js'
import { DEFAULT_WEATHER, isWeatherId, type WeatherId } from './weather.js'

export const CUP_ROUND_CLIENT_CONTRACT = 1
// Authoring limit only. Historical published snapshots remain readable.
export const MAX_CUP_ROUND_LAPS = 5

export interface CupRoundSettings {
  readonly laps: RaceLapCount
  readonly lighting: LightingMode
  readonly weather: WeatherId
}

/** Absence is the original three-round contract. Explicit settings are ordered by round index. */
export function decodeCupRoundSettings(value: unknown, count: number): readonly CupRoundSettings[] | undefined {
  if (!Array.isArray(value) || count < 1 || count > MAX_CUP_ROUNDS || value.length !== count) return undefined
  const rounds: CupRoundSettings[] = []
  for (const raw of value as unknown[]) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
    const row = raw as Record<string, unknown>
    if (!isRaceLapCount(row.laps) || !isLightingMode(row.lighting) || !isWeatherId(row.weather)) return undefined
    rounds.push({ laps: row.laps, lighting: row.lighting, weather: row.weather })
  }
  return rounds
}

export function validWeeklyCupLineup(value: unknown, settings: unknown): value is string[] {
  if (!validCupLineup(value) || !value.length || new Set(value).size !== value.length ||
      !value.every(id => /^official-[a-z0-9-]+$/.test(id))) return false
  return settings === undefined ? value.length === 3 : decodeCupRoundSettings(settings, value.length) !== undefined
}

/** Reuse the same policy for published races and private practice, including legacy track lighting. */
export function cupRoundRaceSettings(settings: readonly CupRoundSettings[] | undefined, index: number, lighting: LightingMode): CupRoundSettings {
  if (settings === undefined) return { laps: 1, lighting, weather: DEFAULT_WEATHER }
  const round = settings[index]
  if (!round) throw new Error('Missing Cup round settings.')
  return round
}

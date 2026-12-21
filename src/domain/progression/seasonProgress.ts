import { decodeForgeProgress, FORGE_SPIN_BATCH_SIZE, forgeSpinSourceId, type ForgeProgress, type ForgeSpin } from './forgePass.js'
import { decodeSeasonDefinition, isSeasonId, validateSeason, winterSeason, type SeasonDefinition } from './seasonDefinition.js'

export type SeasonPass = { readonly season: SeasonDefinition; readonly progress: ForgeProgress }

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Parse the request shape before looking up the authoritative season and its slots. */
export function decodeSpinRequest(value: unknown): ForgeSpin | undefined {
  if (!record(value) || Object.keys(value).length !== 3 || !isSeasonId(value.seasonId) ||
    typeof value.day !== 'number' || !Number.isSafeInteger(value.day) || value.day < 1 || value.day > winterSeason.levels ||
    (value.lane !== 'free' && value.lane !== 'founder')) return undefined
  return { seasonId: value.seasonId, day: value.day, lane: value.lane }
}

export function decodeSpinBatchRequest(value: unknown): readonly ForgeSpin[] | undefined {
  if (!Array.isArray(value) || value.length !== FORGE_SPIN_BATCH_SIZE) return undefined
  const spins: ForgeSpin[] = []
  const sources = new Set<string>()
  for (const item of value) {
    const spin = decodeSpinRequest(item)
    if (!spin || sources.has(forgeSpinSourceId(spin)) || (spins[0] && spins[0].seasonId !== spin.seasonId)) return undefined
    sources.add(forgeSpinSourceId(spin))
    spins.push(spin)
  }
  return spins
}

export function decodeSeasonPasses(value: unknown): readonly SeasonPass[] | undefined {
  if (!Array.isArray(value)) return undefined
  const passes: SeasonPass[] = []
  const ids = new Set<string>()
  for (const item of value) {
    if (!record(item)) return undefined
    const season = decodeSeasonDefinition(item.season)
    if (!season || season.id === winterSeason.id || ids.has(season.id) || validateSeason(season).length) return undefined
    const progress = decodeForgeProgress(item.progress, false, season)
    if (!progress) return undefined
    ids.add(season.id)
    passes.push({ season, progress })
  }
  return passes
}

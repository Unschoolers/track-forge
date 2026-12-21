import { FORGE_PASS, isForgeActive } from '../../../../src/domain/progression/forgePass.js'
import { winterSeason, type SeasonDefinition } from '../../../../src/domain/progression/seasonDefinition.js'
import { publishedSeasons, seasonAt } from '../admin/seasons/registry.js'
import type { ApiConfig } from '../infrastructure/config.js'
import type { CompletionIntent } from './cupCompletionIntent.js'

/** Capture server time and the published identity when the final proof is accepted. */
export async function cupSeasonAcceptance(config: ApiConfig, receivedAt: number | undefined): Promise<Pick<CompletionIntent, 'forgeAcceptedAt' | 'forgeSeasonId'>> {
  if (receivedAt === undefined) return {}
  if (isForgeActive(receivedAt)) return { forgeAcceptedAt: receivedAt }
  if (receivedAt < FORGE_PASS.endsAt) return {}
  const season = await seasonAt(config, receivedAt)
  return season ? { forgeAcceptedAt: receivedAt, forgeSeasonId: season.id } : {}
}

/** Legacy receipts without an identity belong to Winter. Published definitions
 * remain immutable after launch, so delayed delivery uses the original rewards. */
export async function acceptedCupSeason(config: ApiConfig, intent: Pick<CompletionIntent, 'forgeAcceptedAt' | 'forgeSeasonId'>): Promise<SeasonDefinition | undefined> {
  const { forgeAcceptedAt, forgeSeasonId } = intent
  if (forgeAcceptedAt === undefined) {
    if (forgeSeasonId !== undefined) throw new Error('Missing Cup season acceptance time.')
    return undefined
  }
  if (!Number.isSafeInteger(forgeAcceptedAt)) throw new Error('Invalid Cup season acceptance time.')
  if (forgeSeasonId === undefined) {
    if (!isForgeActive(forgeAcceptedAt)) throw new Error('Invalid Winter Cup acceptance.')
    return winterSeason
  }
  const season = (await publishedSeasons(config)).find(item => item.id === forgeSeasonId)
  if (!season || forgeAcceptedAt < season.startsAt || forgeAcceptedAt >= season.endsAt)
    throw new Error('Invalid published Cup season acceptance.')
  return season
}

export async function cupHasSeason(config: ApiConfig, window: { startsAt: number; endsAt: number }) {
  if (window.startsAt < FORGE_PASS.endsAt && window.endsAt > FORGE_PASS.startsAt) return true
  return (await publishedSeasons(config)).some(season =>
    window.startsAt < season.endsAt && window.endsAt > season.startsAt)
}

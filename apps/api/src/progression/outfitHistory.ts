import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import { withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { canonicalOutfit, canonicalOwnedOutfits, isCollectibleOutfit, isRetiredParticipationOutfit } from '../../../../src/domain/progression/outfits.js'
import { isWeeklyCupId, weeklyCup } from '../../../../src/domain/race/cupLeaderboard.js'
import { MAX_HISTORY_CUPS, type CollectibleHistoryMetadata, type LegacyCupGrantHistory, type OutfitHistorySource, type VintageCupHistory } from '../../../../src/domain/progression/progressionHistory.js'
import { VINTAGE_SKIN_ID } from '../../../../src/domain/progression/vehicleSkins.js'
import { cupExtraReward } from '../../../../src/domain/race/weeklyCupConfiguration.js'
import { placementRewardForCup } from '../../../../src/domain/progression/weeklyPlacementReward.js'
import { racerCardRarity, type RacerCardAward } from '../../../../src/domain/progression/racerCards.js'
import { resolveCupConfiguration } from '../cups/weeklyCupResolution.js'
import type { PlayerProgress } from './progress.js'

interface OutfitGrant {
  readonly id: string
  readonly userId: string
  readonly kind: 'reward-grant'
  readonly entitlementId: string
  readonly outfitId: string
  readonly grantedAt: number
}

const MAX_VINTAGE_SOURCE_LOOKUPS = 8

function decodeGrant(row: OutfitGrant, owner: string): LegacyCupGrantHistory {
  const prefix = 'reward:cup:'
  const week = Number(row.entitlementId.slice(prefix.length))
  if (row.userId !== owner || row.kind !== 'reward-grant' || !isWeeklyCupId(week) ||
      row.entitlementId !== `${prefix}${week}` || row.id !== `grant:${row.entitlementId}` ||
      !Number.isSafeInteger(row.grantedAt) || row.grantedAt < 0 || !Number.isFinite(new Date(row.grantedAt).getTime()) ||
      !isRetiredParticipationOutfit(row.outfitId)) throw new Error('Invalid legacy outfit history receipt.')
  return { week, outfitId: row.outfitId, at: row.grantedAt }
}

/** Retired grants are historical facts, not current ownership or equip permission. */
export function projectOutfitHistory(progress: PlayerProgress, grants: readonly OutfitGrant[]): CollectibleHistoryMetadata {
  const owned = new Set(canonicalOwnedOutfits(progress.ownedOutfits).filter(isCollectibleOutfit))
  const sources = new Map<string, OutfitHistorySource>()
  for (const event of progress.seasonalProgress ?? []) {
    if (!event.completed || !event.rewardOutfitId) continue
    const outfitId = canonicalOutfit(event.rewardOutfitId)
    if (owned.has(outfitId)) sources.set(outfitId, { outfitId, eventId: event.id })
  }
  const legacyCupGrants = grants.map(grant => decodeGrant(grant, progress.userId)).sort((a, b) => b.at - a.at)
  if (new Set(legacyCupGrants.map(grant => grant.week)).size !== legacyCupGrants.length)
    throw new Error('Duplicate legacy outfit history receipt.')
  return { ...(sources.size ? { outfits: [...sources.values()] } : {}), ...(legacyCupGrants.length ? { legacyCupGrants } : {}) }
}

async function vintageCupForAward(config: ApiConfig, award: RacerCardAward): Promise<VintageCupHistory | null | undefined> {
  const configuration = award.cupRevision ? await resolveCupConfiguration(config, award.week) : undefined
  if (configuration && configuration.revision !== award.cupRevision) return undefined
  const cup = configuration ? { ...configuration.snapshot, extraReward: cupExtraReward(configuration) } : weeklyCup(award.week)
  if (cup.car !== award.car) return undefined
  if (placementRewardForCup(cup, award.rank, award.entrants).skinId !== VINTAGE_SKIN_ID) return null
  return { week: award.week, title: configuration?.displayTitle ?? cup.title }
}

async function readVintageCup(config: ApiConfig, progress: PlayerProgress): Promise<VintageCupHistory | undefined> {
  if (!progress.vintageSkin) return undefined
  const candidates = (progress.racerCards ?? []).filter(award => award.car === 'yellow' && racerCardRarity(award.rank, award.entrants) === 'Legendary')
  if (candidates.length > MAX_VINTAGE_SOURCE_LOOKUPS) return undefined
  const checked = await Promise.all(candidates.map(award => vintageCupForAward(config, award)))
  if (checked.includes(undefined)) return undefined
  const matches = checked.filter((cup): cup is VintageCupHistory => cup != null)
  return matches.length === 1 ? matches[0] : undefined
}

export async function readOutfitHistory(config: ApiConfig, progress: PlayerProgress | null): Promise<CollectibleHistoryMetadata> {
  if (!progress) return {}
  const [result, vintageCup] = await Promise.all([
    withCosmosRetry(() => cosmosContainer(config, 'players').items.query<OutfitGrant>({
      query: 'SELECT TOP @limit * FROM c WHERE c.kind = @kind AND c.userId = @owner',
      parameters: [{ name: '@limit', value: MAX_HISTORY_CUPS + 1 }, { name: '@kind', value: 'reward-grant' },
        { name: '@owner', value: progress.userId }],
    }, { partitionKey: progress.userId, maxItemCount: MAX_HISTORY_CUPS }).fetchAll()),
    readVintageCup(config, progress),
  ])
  if (result.resources.length > MAX_HISTORY_CUPS) throw new Error('Outfit history exceeds receipt limit.')
  return { ...projectOutfitHistory(progress, result.resources), ...(vintageCup ? { vintageCup } : {}) }
}

import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import { withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { canonicalOutfit, canonicalOwnedOutfits, isCollectibleOutfit, isRetiredParticipationOutfit, podiumOutfit, legendaryOutfit } from '../../../../src/domain/progression/outfits.js'
import { CAR_IDS } from '../../../../src/domain/carId.js'
import { isWeeklyCupId, weeklyCup } from '../../../../src/domain/race/cupLeaderboard.js'
import { MAX_HISTORY_CUPS, type OutfitHistorySource } from '../../../../src/domain/progression/progressionHistory.js'
import type { PlayerProgress } from './progress.js'

interface OutfitGrant {
  readonly id: string
  readonly userId: string
  readonly kind: 'reward-grant'
  readonly entitlementId: string
  readonly outfitId: string
  readonly grantedAt: number
}

function decodeGrant(row: OutfitGrant, owner: string, owned: ReadonlySet<string>): OutfitHistorySource | undefined {
  const prefix = 'reward:cup:'
  const week = Number(row.entitlementId.slice(prefix.length))
  if (row.userId !== owner || row.kind !== 'reward-grant' || !isWeeklyCupId(week) ||
      row.entitlementId !== `${prefix}${week}` || row.id !== `grant:${row.entitlementId}` ||
      !Number.isSafeInteger(row.grantedAt) || row.grantedAt < 0 || !Number.isFinite(new Date(row.grantedAt).getTime()) ||
      !isCollectibleOutfit(row.outfitId) || weeklyCup(week).reward !== row.outfitId) throw new Error('Invalid outfit history receipt.')
  const outfitId = canonicalOutfit(row.outfitId)
  if (isRetiredParticipationOutfit(row.outfitId) || !owned.has(outfitId)) return undefined
  return { outfitId, source: 'weekly-cup', week, at: row.grantedAt }
}

function receiptOutfits(owned: ReadonlySet<string>): string[] {
  const ids = [...owned]
  for (const car of CAR_IDS) {
    if (owned.has(legendaryOutfit(car))) ids.push(podiumOutfit(car))
  }
  return ids
}

/** The existing committed grant, rather than the mutable entitlement status, owns the date. */
export function projectOutfitHistory(progress: PlayerProgress, grants: readonly OutfitGrant[]): OutfitHistorySource[] {
  const owned = new Set(canonicalOwnedOutfits(progress.ownedOutfits).filter(isCollectibleOutfit))
  const sources = new Map<string, OutfitHistorySource>()
  for (const event of progress.seasonalProgress ?? []) {
    if (!event.completed || !event.rewardOutfitId) continue
    const outfitId = canonicalOutfit(event.rewardOutfitId)
    if (owned.has(outfitId)) sources.set(outfitId, { outfitId, source: 'seasonal-quest', eventId: event.id })
  }
  for (const grant of grants) {
    const source = decodeGrant(grant, progress.userId, owned)
    if (!source || source.source !== 'weekly-cup') continue
    const previous = sources.get(source.outfitId)
    if (previous?.source === 'weekly-cup' && previous.at <= source.at) continue
    sources.set(source.outfitId, source)
  }
  return [...sources.values()]
}

export async function readOutfitHistory(config: ApiConfig, progress: PlayerProgress | null): Promise<OutfitHistorySource[]> {
  if (!progress) return []
  const owned = new Set(canonicalOwnedOutfits(progress.ownedOutfits).filter(isCollectibleOutfit))
  if (!owned.size) return []
  const result = await withCosmosRetry(() => cosmosContainer(config, 'players').items.query<OutfitGrant>({
    query: 'SELECT TOP @limit * FROM c WHERE c.kind = @kind AND c.userId = @owner AND ARRAY_CONTAINS(@outfits, c.outfitId)',
    parameters: [{ name: '@limit', value: MAX_HISTORY_CUPS + 1 }, { name: '@kind', value: 'reward-grant' },
      { name: '@owner', value: progress.userId }, { name: '@outfits', value: receiptOutfits(owned) }],
  }, { partitionKey: progress.userId, maxItemCount: MAX_HISTORY_CUPS }).fetchAll())
  if (result.resources.length > MAX_HISTORY_CUPS) throw new Error('Outfit history exceeds receipt limit.')
  return projectOutfitHistory(progress, result.resources)
}

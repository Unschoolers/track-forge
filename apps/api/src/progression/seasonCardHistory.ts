import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import { withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { decodeRewardGrant, type RewardGrant } from '../../../../src/domain/progression/rewardGrant.js'
import { isSeasonId } from '../../../../src/domain/progression/seasonDefinition.js'
import type { SeasonCardAcquisitionDate } from '../../../../src/domain/progression/progressionHistory.js'
import { winterCard } from '../../../../src/domain/progression/winterCards.js'
import type { PlayerProgress } from './progress.js'

const MAX_SEASON_CARD_LOOKUPS = 8
const CARD_ITEM = { kind: 'card', quantity: 1 } as const

interface GrantScope {
  readonly testRunId?: string
}

function validGrant(raw: unknown, userId: string, outfitId: string, scope: GrantScope): RewardGrant {
  const grant = decodeRewardGrant(raw)
  const expectedTest = scope.testRunId !== undefined
  const prefix = grant?.seasonId ? `forge-slot:${grant.seasonId}:` : ''
  const sourceSuffix = prefix && grant?.sourceId.startsWith(prefix) ? grant.sourceId.slice(prefix.length) : ''
  if (!grant || grant.userId !== userId || grant.sourceType !== 'season-pass' ||
      !grant.seasonId || !isSeasonId(grant.seasonId) || !/^[1-9][0-9]*:(free|founder)$/.test(sourceSuffix) ||
      grant.isTest !== expectedTest ||
      (expectedTest ? grant.testRunId !== scope.testRunId : grant.testRunId !== undefined) ||
      !Number.isFinite(new Date(grant.grantedAt).getTime()) ||
      !grant.items.some(item => item.kind === 'card' && item.rewardId === outfitId && item.quantity === 1)) {
    throw new Error('Invalid season card provenance receipt.')
  }
  return grant
}

async function firstGrant(config: ApiConfig, userId: string, outfitId: string, scope: GrantScope): Promise<SeasonCardAcquisitionDate | undefined> {
  const isTest = scope.testRunId !== undefined
  const result = await withCosmosRetry(() => cosmosContainer(config, 'players').items.query<unknown>({
    query: 'SELECT TOP 1 * FROM c WHERE c.kind = @kind AND c.userId = @user AND c.sourceType = @source ' +
      'AND c.isTest = @isTest AND ARRAY_CONTAINS(c.items, @item, true)' +
      (isTest ? ' AND c.testRunId = @run' : '') + ' ORDER BY c.grantedAt ASC',
    parameters: [
      { name: '@kind', value: 'reward-provenance' },
      { name: '@user', value: userId },
      { name: '@source', value: 'season-pass' },
      { name: '@isTest', value: isTest },
      { name: '@item', value: { ...CARD_ITEM, rewardId: outfitId } },
      ...(isTest ? [{ name: '@run', value: scope.testRunId }] : []),
    ],
  }, { partitionKey: userId, maxItemCount: 1 }).fetchAll())
  const rows = result.resources
  if (rows.length > 1) throw new Error('Season card provenance query exceeded its limit.')
  if (!rows.length) return undefined
  const grant = validGrant(rows[0], userId, outfitId, scope)
  return { outfitId, at: grant.grantedAt }
}

/** Return first recorded season-pass grant times for currently owned Winter Legends cards. */
export async function readSeasonCardDates(config: ApiConfig, progress: PlayerProgress | null | undefined,
  scope: GrantScope = {}): Promise<SeasonCardAcquisitionDate[] | undefined> {
  if (!progress) return undefined
  const outfits = [...new Set(progress.ownedOutfits.filter(outfitId => winterCard(outfitId)))]
  if (outfits.length > MAX_SEASON_CARD_LOOKUPS) throw new Error('Season card date lookup exceeded its limit.')
  const dates = await Promise.all(outfits.map(outfitId => firstGrant(config, progress.userId, outfitId, scope)))
  const recorded = dates.filter((date): date is SeasonCardAcquisitionDate => date !== undefined)
  return recorded.length ? recorded : undefined
}

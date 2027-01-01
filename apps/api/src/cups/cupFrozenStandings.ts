import { HTTP_STATUS } from '../http/httpStatus.js'
import { HttpError } from '../http/http.js'
import { SOLO_CUP_DIFFICULTY } from '../../../../src/domain/race/cupLeaderboard.js'
import { validFrozenCupTimes, MAX_FROZEN_CUP_TIMES } from '../../../../src/domain/race/cupLifecycle.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { requirePartitionSession } from '../infrastructure/partitionSessionFence.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import { withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { weeklyBoardPartition, WITHDRAWN_CUP_RANK } from './cupPodium.js'

export async function freezeCupStandings(config: ApiConfig, week: number, car: string): Promise<readonly number[]> {
  const records = cosmosContainer(config, 'records')
  const partitionKey = weeklyBoardPartition(week, SOLO_CUP_DIFFICULTY)
  const sessionToken = await requirePartitionSession(records, 'leaderboardId', partitionKey)
  const result = await withCosmosRetry(() => records.items.query<number>({
    query: `SELECT TOP ${MAX_FROZEN_CUP_TIMES + 1} VALUE c.timeMs FROM c WHERE (c.kind = @live OR c.kind = @withdrawn) AND c.car = @car ORDER BY c.timeMs ASC`,
    parameters: [{ name: '@live', value: 'casual-cup-best' }, { name: '@withdrawn', value: WITHDRAWN_CUP_RANK }, { name: '@car', value: car }],
  }, { partitionKey, sessionToken }).fetchAll())
  if (!validFrozenCupTimes(result.resources) || !result.resources.every(Number.isSafeInteger))
    throw new HttpError(HTTP_STATUS.conflict, 'Standings exceed the supported closure limit or contain invalid times.')
  return result.resources
}

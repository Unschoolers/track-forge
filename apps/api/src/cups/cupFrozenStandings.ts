import type { Container, FeedOptions } from '@azure/cosmos'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { HttpError } from '../http/http.js'
import { SOLO_CUP_DIFFICULTY } from '../../../../src/domain/race/cupLeaderboard.js'
import { validFrozenCupTimes, MAX_FROZEN_CUP_TIMES } from '../../../../src/domain/race/cupLifecycle.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { authorityReadOptions } from '../infrastructure/cosmosAuthority.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import { withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { weeklyBoardPartition, WITHDRAWN_CUP_RANK } from './cupPodium.js'

/** Validate indexed query compatibility before taking the board snapshot. */
async function standingsReadOptions(config: ApiConfig, container: Container, board: string): Promise<FeedOptions> {
  const options = await authorityReadOptions(config, 'records', board)
  if (options.consistencyLevel === 'Session') {
    const { resource } = await container.read()
    if (resource?.partitionKey?.paths?.length !== 1 || resource.partitionKey.paths[0] !== '/leaderboardId' ||
        resource.indexingPolicy?.indexingMode !== 'consistent' || resource.indexingPolicy.automatic !== true)
      throw new Error('Cup standings partition or indexing policy is incompatible.')
  }
  return { ...options, partitionKey: board }
}

export async function freezeCupStandings(config: ApiConfig, week: number, car: string): Promise<readonly number[]> {
  const container = cosmosContainer(config, 'records')
  const board = weeklyBoardPartition(week, SOLO_CUP_DIFFICULTY)
  const options = await standingsReadOptions(config, container, board)
  const result = await withCosmosRetry(() => container.items.query<number>({
    query: `SELECT TOP ${MAX_FROZEN_CUP_TIMES + 1} VALUE c.timeMs FROM c WHERE c.leaderboardId = @board AND (c.kind = @live OR c.kind = @withdrawn) AND c.car = @car ORDER BY c.timeMs ASC`,
    parameters: [{ name: '@board', value: board }, { name: '@live', value: 'casual-cup-best' }, { name: '@withdrawn', value: WITHDRAWN_CUP_RANK }, { name: '@car', value: car }],
  }, { ...options }).fetchAll())
  if (!validFrozenCupTimes(result.resources)) throw new HttpError(HTTP_STATUS.conflict, 'Standings exceed the supported closure limit or contain invalid times.')
  return result.resources
}

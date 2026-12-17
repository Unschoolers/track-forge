import { randomUUID } from 'node:crypto'
import type { Container, FeedOptions } from '@azure/cosmos'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { HttpError } from '../http/http.js'
import { SOLO_CUP_DIFFICULTY } from '../../../../src/domain/race/cupLeaderboard.js'
import { validFrozenCupTimes, MAX_FROZEN_CUP_TIMES } from '../../../../src/domain/race/cupLifecycle.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { cosmosAccountTopology, cosmosContainer } from '../infrastructure/cloudCosmos.js'
import { withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { weeklyBoardPartition, WITHDRAWN_CUP_RANK } from './cupPodium.js'

const FENCE_ID = 'cup-standings-read-fence-v1'

/** A successful write to this exact board partition advances the session
 * watermark after all earlier acknowledged board writes in a single region.
 * The lifecycle ETag, held separately, still detects a concurrent writer.
 * The marker is one identity-free record per board, excluded by score kind. */
async function standingsReadOptions(config: ApiConfig, container: Container, board: string): Promise<FeedOptions> {
  const account = await cosmosAccountTopology(config)
  if (account.consistency === 'Strong') return { partitionKey: board, consistencyLevel: 'Strong' }
  if (account.consistency !== 'Session' || !account.singleRegion)
    throw new HttpError(HTTP_STATUS.conflict, 'Cup standings require Strong or single-region Session consistency.')
  const { resource } = await container.read()
  if (resource?.partitionKey?.paths?.length !== 1 || resource.partitionKey.paths[0] !== '/leaderboardId' ||
      resource.indexingPolicy?.indexingMode !== 'consistent' || resource.indexingPolicy.automatic !== true)
    throw new Error('Cup standings partition or indexing policy is incompatible.')
  const { headers } = await withCosmosRetry(() => container.items.upsert({
    id: FENCE_ID, leaderboardId: board, kind: FENCE_ID, nonce: randomUUID(),
  }))
  const sessionToken = headers['x-ms-session-token']
  if (typeof sessionToken !== 'string' || sessionToken.length === 0)
    throw new Error('Missing Cup standings session watermark.')
  return { partitionKey: board, consistencyLevel: 'Session', sessionToken }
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

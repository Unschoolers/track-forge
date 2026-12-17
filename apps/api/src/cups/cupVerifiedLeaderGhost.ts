import type { ApiConfig } from '../infrastructure/config.js'
import { authorityQueryOptions, authorityReadOptions } from '../infrastructure/cosmosAuthority.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import { isNotFoundError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { HttpError } from '../http/httpError.js'
import { creatorSafetyKey, cosmosPublicContentSafety } from '../moderation/publicContentSafety.js'
import { isDigest, digest } from '../tracks/trackBackup.js'
import { isVerifiedCup, type WeeklyCupConfiguration } from '../../../../src/domain/race/weeklyCupConfiguration.js'
import { validCupName } from '../../../../src/domain/race/cupLeaderboard.js'
import { cupIdentityHidden, type CupContent } from './cupContentSafety.js'
import { weeklyBoardPartition } from './cupPodium.js'
import { verifiedCupScoreAddress } from './cupVerifiedScoreRetirement.js'
import { readCupProofAdmission } from './cupProofAdmissionStore.js'
import { readVerifiedCupRoundGhost } from './cupVerifiedRoundStore.js'
import { validCupRoundReceipt } from './cupProofVerification.js'
import { sameCupRoundReceipt, verifiedCupRoundTimeMs, type VerifiedCupScore } from './cupVerifiedScore.js'

type Leader = VerifiedCupScore & CupContent & { readonly leaderboardId: string; readonly userId: string }
interface LeaderRequest {
  readonly viewer: string
  readonly configuration: WeeklyCupConfiguration
  readonly roundIndex: number
  readonly expectedProjectionId?: string
}

function validLeaderIdentity(row: Leader, configuration: WeeklyCupConfiguration): boolean {
  const cup = configuration.snapshot
  if (row.kind !== 'casual-cup-best' || !row._etag || !isDigest(row.projectionId) ||
      row.revision !== configuration.revision || row.car !== cup.car ||
      !/^[0-9]{1,128}$/.test(row.userId) || row.creatorKey !== creatorSafetyKey(row.userId) ||
      !validCupName(row.name) || row.points !== cup.trackIds.length * 10 ||
      !Array.isArray(row.rounds) || row.rounds.length !== cup.trackIds.length) return false
  const address = verifiedCupScoreAddress(row.userId, cup.week)
  return address.id === row.id && address.leaderboardId === row.leaderboardId
}

function validLeader(row: Leader, configuration: WeeklyCupConfiguration): boolean {
  return validLeaderIdentity(row, configuration) && row.rounds.every(entry => isDigest(entry?.jobId) && validCupRoundReceipt(entry.receipt)) &&
    row.timeMs === row.rounds.reduce((sum, entry) => sum + verifiedCupRoundTimeMs(entry.receipt.timeMicros), 0)
}

async function hidden(config: ApiConfig, viewer: string, row: Leader): Promise<boolean> {
  const safety = cosmosPublicContentSafety(config)
  const [blocked, suspended] = await Promise.all([safety.blocked(viewer), safety.suspendedAmong(row.creatorKey ? [row.creatorKey] : [])])
  return cupIdentityHidden(row, new Set(blocked.map(creator => creator.key)), suspended)
}

async function readLeader(config: ApiConfig, configuration: WeeklyCupConfiguration): Promise<Leader | undefined> {
  const cup = configuration.snapshot
  const board = weeklyBoardPartition(cup.week, 'normal')
  const options = await authorityQueryOptions(config, 'records', board)
  const result = await withCosmosRetry(() => cosmosContainer(config, 'records').items.query<Leader>({
    query: 'SELECT TOP 1 * FROM c WHERE c.kind = @kind AND c.car = @car ORDER BY c.timeMs ASC',
    parameters: [{ name: '@kind', value: 'casual-cup-best' }, { name: '@car', value: cup.car }],
  }, { ...options, maxItemCount: 1 }).fetchAll())
  const row = result.resources[0]
  if (row && !validLeader(row, configuration)) throw new Error('Invalid verified Cup leader.')
  return row
}

async function leaderStillPublic(config: ApiConfig, viewer: string, row: Leader): Promise<boolean> {
  const options = await authorityReadOptions(config, 'records', row.leaderboardId)
  try {
    const { resource } = await withCosmosRetry(() => cosmosContainer(config, 'records')
      .item(row.id, row.leaderboardId).read<Leader>({ ...options }))
    return !!resource && resource.kind === row.kind && resource._etag === row._etag &&
      resource.projectionId === row.projectionId && !await hidden(config, viewer, resource)
  } catch (error) { if (isNotFoundError(error)) return false; throw error }
}

async function resolveRound(config: ApiConfig, row: Leader, input: LeaderRequest): Promise<string> {
  const entry = row.rounds[input.roundIndex]
  const course = input.configuration.snapshot.trackIds[input.roundIndex]
  if (!entry || !course) throw new Error('Missing verified Cup leader round.')
  const job = await readCupProofAdmission(config, { userId: row.userId, jobId: entry.jobId })
  const context = job?.session.setup.cup
  if (job?.verification?.kind !== 'verified' || job.resolution?.kind !== 'projected' ||
      job.week !== input.configuration.snapshot.week || context?.attemptId !== row.attemptId ||
      context.revision !== row.revision || context.roundIndex !== input.roundIndex ||
      job.session.trackId !== digest(JSON.stringify(['weekly-cup-course', course])) ||
      !sameCupRoundReceipt(job.verification.receipt, entry.receipt))
    throw new Error('Verified leader ghost no longer matches its published receipt.')
  return readVerifiedCupRoundGhost(config, job, entry.receipt)
}

/** Select on the server; never accept a player ID or proof/ghost document ID.
 * Each response contains a single bounded replay, with an optional projection
 * identity pin so successive round downloads cannot mix different leaders. */
export async function readVerifiedLeaderGhost(config: ApiConfig, input: LeaderRequest) {
  const { configuration, roundIndex, expectedProjectionId, viewer } = input
  if (!isVerifiedCup(configuration.snapshot) || !Number.isSafeInteger(roundIndex) ||
      roundIndex < 0 || roundIndex >= configuration.snapshot.trackIds.length ||
      (expectedProjectionId !== undefined && !isDigest(expectedProjectionId)))
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid verified Cup ghost request.')
  const row = await readLeader(config, configuration)
  if (!row || await hidden(config, viewer, row)) return null
  if (expectedProjectionId !== undefined && row.projectionId !== expectedProjectionId)
    throw new HttpError(HTTP_STATUS.conflict, 'Cup leader changed. Refresh and retry.')
  const content = await resolveRound(config, row, input)
  if (!await leaderStillPublic(config, viewer, row)) return null
  return { name: row.name, timeMs: row.timeMs, projectionId: row.projectionId,
    revision: row.revision, roundIndex, trackId: configuration.snapshot.trackIds[roundIndex], content }
}

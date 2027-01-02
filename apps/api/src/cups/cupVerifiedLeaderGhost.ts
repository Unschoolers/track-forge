import type { QueryIterator, SqlQuerySpec } from '@azure/cosmos'
import { availableFriendByRelationship } from '../social/friendService.js'
import { isPlayerId } from '../../../../src/domain/progression/playerIdentity.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { readCurrentPartitionItem, requirePartitionSession } from '../infrastructure/partitionSessionFence.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import { isNotFoundError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { HttpError } from '../http/httpError.js'
import { creatorSafetyKey, cosmosPublicContentSafety } from '../moderation/publicContentSafety.js'
import { isDigest, digest } from '../tracks/trackBackup.js'
import { isVerifiedCup, type WeeklyCupConfiguration } from '../../../../src/domain/race/weeklyCupConfiguration.js'
import { CUP_POINTS, validCupName } from '../../../../src/domain/race/cupLeaderboard.js'
import { sameCupPlayerTuning } from '../../../../src/domain/race/replayContract.js'
import { validCupAttemptTuning } from './cupAttempt.js'
import { cupIdentityHidden, type CupContent } from './cupContentSafety.js'
import { weeklyBoardPartition } from './cupPodium.js'
import { verifiedCupScoreAddress } from './cupVerifiedScoreRetirement.js'
import { usesCupPartition } from './cupStorageLocation.js'
import { createCupRepository } from './cupPartitionRepository.js'
import { WITHDRAWN_CUP_RANK } from './cupScoreRecordKinds.js'
import { readPartitionedCupGate } from './cupPartitionSchedule.js'
import { readPartitionProof, requirePartitionGate } from './cupPartitionParticipant.js'
import { readCupProofAdmission, type CupProofAdmissionJob } from './cupProofAdmissionStore.js'
import { readVerifiedCupRoundGhost, validatedCupRoundGhost, type GhostRow } from './cupVerifiedRoundStore.js'
import { validCupRoundReceipt, type CupRoundReceipt } from './cupProofVerification.js'
import { sameCupRoundReceipt, verifiedRaceCupTimeMs, type VerifiedCupScore } from './cupVerifiedScore.js'
import { publicCupTime } from './cupScoreTime.js'

type Leader = VerifiedCupScore & CupContent & { readonly leaderboardId: string; readonly userId: string }
export type VerifiedCupRival =
  | { readonly mode: 'leader' | 'nearest' | 'personal' }
  | { readonly mode: 'friend'; readonly relationship: string }

interface LeaderRequest {
  readonly viewer: string
  readonly configuration: WeeklyCupConfiguration
  readonly roundIndex: number
  readonly expectedProjectionId?: string
  readonly rival?: VerifiedCupRival
  readonly now?: number
}

function validLeaderRounds(row: Leader, count: number): boolean {
  return row.points === count * CUP_POINTS[0] && Array.isArray(row.rounds) && row.rounds.length === count
}

function validLeaderIdentity(row: Leader, configuration: WeeklyCupConfiguration): boolean {
  const cup = configuration.snapshot
  if (row.kind !== 'casual-cup-best' || !row._etag || !isDigest(row.projectionId) ||
      row.revision !== configuration.revision || row.car !== cup.car ||
      !isPlayerId(row.userId) || row.creatorKey !== creatorSafetyKey(row.userId) ||
      !validCupName(row.name) || !validLeaderRounds(row, cup.trackIds.length)) return false
  const address = verifiedCupScoreAddress(row.userId, cup.week)
  return address.id === row.id && address.leaderboardId === row.leaderboardId
}

function validLeader(row: Leader, configuration: WeeklyCupConfiguration): boolean {
  const { timing } = configuration.snapshot
  return validLeaderIdentity(row, configuration) && row.timing === timing && validCupAttemptTuning(configuration.snapshot, row.playerTuning) &&
    row.rounds.every(entry => isDigest(entry?.jobId) && validCupRoundReceipt(entry.receipt)) &&
    row.timeMs === verifiedRaceCupTimeMs(row.rounds, timing)
}

async function rivalVisibility(config: ApiConfig, input: LeaderRequest, rows: readonly Leader[]) {
  const { viewer, rival } = input
  const safety = cosmosPublicContentSafety(config)
  const creators = [...new Set(rows.flatMap(row => row.creatorKey ? [row.creatorKey] : []))]
  const [blocks, suspended] = await Promise.all([safety.blocked(viewer), safety.suspendedAmong(creators)])
  const blocked = new Set(blocks.map(creator => creator.key))
  const viewerKey = creatorSafetyKey(viewer)
  return async (row: Leader): Promise<boolean> => {
    if (cupIdentityHidden(row, blocked, suspended)) return false
    if (rival === undefined || viewer === row.userId) return true
    return !(await safety.blocked(row.userId)).some(creator => creator.key === viewerKey)
  }
}

async function hidden(config: ApiConfig, input: LeaderRequest, row: Leader): Promise<boolean> {
  return !await (await rivalVisibility(config, input, [row]))(row)
}

async function readLeader(config: ApiConfig, configuration: WeeklyCupConfiguration): Promise<Leader | undefined> {
  const cup = configuration.snapshot
  const records = cosmosContainer(config, 'records')
  const partitionKey = weeklyBoardPartition(cup.week, 'normal')
  const sessionToken = await requirePartitionSession(records, 'leaderboardId', partitionKey)
  const result = await withCosmosRetry(() => records.items.query<Leader>({
    query: 'SELECT TOP 1 * FROM c WHERE c.kind = @kind AND c.car = @car ORDER BY c.timeMs ASC',
    parameters: [{ name: '@kind', value: 'casual-cup-best' }, { name: '@car', value: cup.car }],
  }, { partitionKey, sessionToken, maxItemCount: 1 }).fetchAll())
  const row = result.resources[0]
  if (row && !validLeader(row, configuration)) throw new Error('Invalid verified Cup leader.')
  return row
}

async function leaderStillPublic(config: ApiConfig, input: LeaderRequest, row: Leader): Promise<boolean> {
  try {
    const { resource } = await readCurrentPartitionItem<Leader>(cosmosContainer(config, 'records'), 'leaderboardId', row.leaderboardId, row.id)
    return !!resource && resource.kind === row.kind && resource._etag === row._etag &&
      resource.projectionId === row.projectionId && !await hidden(config, input, resource)
  } catch (error) { if (isNotFoundError(error)) return false; throw error }
}

interface LeaderStorage {
  read(): Promise<Leader | undefined>
  best(owner: string): Promise<Leader | undefined>
  faster(timeMs: number): AsyncIterable<readonly Leader[]>
  stillPublic(row: Leader): Promise<boolean>
  proof(userId: string, jobId: string): Promise<CupProofAdmissionJob | undefined>
  ghost(job: CupProofAdmissionJob, receipt: CupRoundReceipt): Promise<string>
}

async function resolveRound(storage: LeaderStorage, row: Leader, input: LeaderRequest): Promise<string> {
  const entry = row.rounds[input.roundIndex]
  const course = input.configuration.snapshot.trackIds[input.roundIndex]
  if (!entry || !course) throw new Error('Missing verified Cup leader round.')
  const job = await storage.proof(row.userId, entry.jobId)
  if (job?.verification?.kind !== 'verified' || job.resolution?.kind !== 'projected' ||
      !matchesLeaderRound(job, row, input, course) || !sameCupRoundReceipt(job.verification.receipt, entry.receipt))
    throw new Error('Verified leader ghost no longer matches its published receipt.')
  return storage.ghost(job, entry.receipt)
}

function matchesLeaderRound(job: CupProofAdmissionJob, row: Leader, input: LeaderRequest, course: string): boolean {
  const context = job.session.setup.cup
  return job.week === input.configuration.snapshot.week && context?.attemptId === row.attemptId &&
    context.revision === row.revision && context.roundIndex === input.roundIndex &&
    job.session.trackId === digest(JSON.stringify(['weekly-cup-course', course])) &&
    sameCupPlayerTuning(job.session.setup.playerTuning, row.playerTuning)
}

const RIVAL_PAGE_SIZE = 16
const RIVAL_MAX_PAGES = 8

function fasterQuery(configuration: WeeklyCupConfiguration, timeMs: number): SqlQuerySpec {
  return {
    query: 'SELECT * FROM c WHERE c.kind = @kind AND c.car = @car AND c.timeMs < @time ORDER BY c.timeMs DESC',
    parameters: [{ name: '@kind', value: 'casual-cup-best' }, { name: '@car', value: configuration.snapshot.car }, { name: '@time', value: timeMs }],
  }
}

async function* fasterPages(iterator: QueryIterator<Leader>, configuration: WeeklyCupConfiguration): AsyncIterable<readonly Leader[]> {
  let pageCount = 0
  while (iterator.hasMoreResults()) {
    if (pageCount === RIVAL_MAX_PAGES)
      throw new HttpError(HTTP_STATUS.serviceUnavailable, 'Cup rival lookup could not finish. Try again.')
    pageCount++
    const result = await withCosmosRetry(() => iterator.fetchNext())
    const rows = result.resources ?? []
    if (rows.some(row => !validLeader(row, configuration))) throw new Error('Invalid verified Cup rival.')
    if (rows.length) yield rows
  }
}

function verifiedBest(row: Leader | undefined, configuration: WeeklyCupConfiguration, owner: string): Leader | undefined {
  if (row?.kind !== 'casual-cup-best' || row.revision !== configuration.revision) return
  if (row.userId !== owner || !validLeader(row, configuration)) throw new Error('Invalid verified Cup personal best.')
  return row
}

async function readLegacyBest(config: ApiConfig, configuration: WeeklyCupConfiguration, owner: string): Promise<Leader | undefined> {
  const { id, leaderboardId } = verifiedCupScoreAddress(owner, configuration.snapshot.week)
  try {
    const { resource } = await readCurrentPartitionItem<Leader>(cosmosContainer(config, 'records'), 'leaderboardId', leaderboardId, id)
    return verifiedBest(resource, configuration, owner)
  } catch (error) { if (!isNotFoundError(error)) throw error }
}

function legacyLeaderStorage(config: ApiConfig, input: LeaderRequest): LeaderStorage {
  const { configuration } = input
  return {
    read: () => readLeader(config, configuration),
    best: owner => readLegacyBest(config, configuration, owner),
    async *faster(timeMs) {
      const records = cosmosContainer(config, 'records')
      const partitionKey = weeklyBoardPartition(configuration.snapshot.week, 'normal')
      const sessionToken = await requirePartitionSession(records, 'leaderboardId', partitionKey)
      yield* fasterPages(records.items.query<Leader>(fasterQuery(configuration, timeMs),
        { partitionKey, sessionToken, maxItemCount: RIVAL_PAGE_SIZE }), configuration)
    },
    stillPublic: row => leaderStillPublic(config, input, row),
    proof: (userId, jobId) => readCupProofAdmission(config, { userId, jobId }),
    ghost: (job, receipt) => readVerifiedCupRoundGhost(config, job, receipt),
  }
}

async function partitionedLeaderStorage(config: ApiConfig, input: LeaderRequest): Promise<LeaderStorage> {
  const { configuration } = input
  const { week, car } = configuration.snapshot
  const repository = createCupRepository(config, week)
  const gate = await requirePartitionGate(repository, week)
  if (gate.document.revision !== configuration.revision) throw new HttpError(HTTP_STATUS.conflict, 'Cup selection changed.')
  const token = gate.sessionToken
  return {
    async read() {
      const [row] = await repository.query<Leader>({
        query: 'SELECT TOP 1 * FROM c WHERE c.kind = @kind AND c.car = @car ORDER BY c.timeMs ASC',
        parameters: [{ name: '@kind', value: 'casual-cup-best' }, { name: '@car', value: car }],
      }, { sessionToken: token, maxItemCount: 1 })
      if (!row) return
      if (!validLeader(row, configuration)) throw new Error('Invalid verified Cup leader.')
      const faster = await repository.query<number>({
        query: 'SELECT TOP 1 VALUE c.timeMs FROM c WHERE c.kind = @kind AND c.car = @car AND c.timeMs < @time',
        parameters: [{ name: '@kind', value: WITHDRAWN_CUP_RANK }, { name: '@car', value: car }, { name: '@time', value: row.timeMs }],
      }, { sessionToken: token, maxItemCount: 1 })
      if (!faster.length) return row
    },
    async best(owner) {
      const { id } = verifiedCupScoreAddress(owner, week)
      return verifiedBest((await repository.read<Leader>(id, token))?.document, configuration, owner)
    },
    faster: timeMs => fasterPages(repository.queryIterator<Leader>(fasterQuery(configuration, timeMs),
      { sessionToken: token, maxItemCount: RIVAL_PAGE_SIZE }), configuration),
    async stillPublic(row) {
      const currentGate = await readPartitionedCupGate(repository, week, token)
      if (!currentGate || currentGate.document.revision !== row.revision) return false
      const current = await repository.read<Leader>(row.id, currentGate.sessionToken)
      return !!current && current.document.kind === row.kind && current.etag === row._etag &&
        current.document.projectionId === row.projectionId && !await hidden(config, input, current.document)
    },
    async proof(userId, jobId) {
      return (await readPartitionProof(repository, { userId, week }, jobId, token))?.job
    },
    async ghost(job, receipt) {
      const stored = await repository.read<GhostRow>(receipt.ghostId, token)
      return validatedCupRoundGhost(stored?.document, job, receipt)
    },
  }
}

function preferredTiedRival(current: Leader | undefined, candidate: Leader): Leader {
  // Cosmos orders the query by time; an ID comparison breaks equal-time ties.
  return !current || candidate.id < current.id ? candidate : current
}

async function nearestTarget(config: ApiConfig, input: LeaderRequest, pages: AsyncIterable<readonly Leader[]>) {
  let closest: Leader | undefined
  for await (const rows of pages) {
    const visible = await rivalVisibility(config, input, rows)
    for (const row of rows) {
      if (closest && row.timeMs < closest.timeMs) return closest
      if (!await visible(row)) continue
      if (row.projectionId === input.expectedProjectionId) return row
      closest = preferredTiedRival(closest, row)
    }
  }
  return closest
}

async function findTarget(config: ApiConfig, storage: LeaderStorage, input: LeaderRequest): Promise<Leader | undefined> {
  const { rival, viewer } = input
  switch (rival?.mode) {
    case 'friend': {
      const friend = await availableFriendByRelationship(config, viewer, rival.relationship, input.now ?? Date.now())
      return friend ? storage.best(friend) : undefined
    }
    case 'personal': return storage.best(viewer)
    case 'nearest': {
      const best = await storage.best(viewer)
      return best ? nearestTarget(config, input, storage.faster(best.timeMs)) : undefined
    }
    default: return storage.read()
  }
}

async function friendStillAvailable(config: ApiConfig, input: LeaderRequest, userId: string): Promise<boolean> {
  const { rival, viewer } = input
  return rival?.mode !== 'friend' ||
    await availableFriendByRelationship(config, viewer, rival.relationship, input.now ?? Date.now()) === userId
}

function validateLeaderRequest(input: LeaderRequest): void {
  const { configuration, roundIndex, expectedProjectionId } = input
  if (!isVerifiedCup(configuration.snapshot) || !Number.isSafeInteger(roundIndex) ||
      roundIndex < 0 || roundIndex >= configuration.snapshot.trackIds.length ||
      (expectedProjectionId !== undefined && !isDigest(expectedProjectionId)))
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid verified Cup ghost request.')
}

/** Select on the server; never accept a player ID or proof/ghost document ID.
 * Each response contains a single bounded replay, with an optional projection
 * identity pin so successive round downloads cannot mix different rivals. */
export async function readVerifiedLeaderGhost(config: ApiConfig, input: LeaderRequest) {
  validateLeaderRequest(input)
  const { configuration, roundIndex, expectedProjectionId } = input
  if (configuration.snapshot.calibration) return null
  const storage = usesCupPartition(configuration.snapshot.week) ? await partitionedLeaderStorage(config, input) : legacyLeaderStorage(config, input)
  const row = await findTarget(config, storage, input)
  if (!row || await hidden(config, input, row)) return null
  if (expectedProjectionId !== undefined && row.projectionId !== expectedProjectionId)
    throw new HttpError(HTTP_STATUS.conflict, 'Cup rival changed. Refresh and retry.')
  const content = await resolveRound(storage, row, input)
  if (!await storage.stillPublic(row) || !await friendStillAvailable(config, input, row.userId)) return null
  return { name: row.name, timeMs: publicCupTime(row.timeMs, configuration.snapshot.timing).timeMs, projectionId: row.projectionId,
    revision: row.revision, roundIndex, trackId: configuration.snapshot.trackIds[roundIndex], content }
}

import { profileReadFailure } from '../infrastructure/httpFailureTelemetry.js'
import { relationshipId } from '../../../../src/domain/progression/friends.js'
import { readVerifiedLeaderGhost, type VerifiedCupRival } from './cupVerifiedLeaderGhost.js'
import { isVerifiedCup } from '../../../../src/domain/race/weeklyCupConfiguration.js'
import type { CupTiming } from '../../../../src/domain/race/cupTiming.js'
import { cupScoreCeiling, isScoredCup, type ScoredCup, MIXED_ROUND_UNITS } from '../../../../src/domain/race/mixedCup.js'
import { retireOfficialCupAttempt } from './cupOrderedAttemptRetirement.js'
import { isRetiredCupScore } from './cupScoreRecordKinds.js'
import { MAX_CUP_ROUNDS } from '../../../../src/domain/race/cupLineup.js'
import { registerHttp } from '../infrastructure/monitoredFunctions.js'
import { logBackendException } from '../infrastructure/backendException.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { matchesRemoteCupGhostRevisions } from '../../../../src/domain/race/cupPractice.js'
import { decodeCupSubmissionGhosts, decodeFixedLeaderGhost, decodeWeeklyLeaderGhost, MAX_WEEKLY_GHOST_JSON, type WeeklyRoundGhost } from '../../../../src/domain/race/weeklyCupGhost.js'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import type { SqlQuerySpec } from '@azure/cosmos'
import { admitGoogleCupParticipation } from '../auth/guestLink.js'
import { cupBoardPartition, playerRecord } from './cupBoardIdentity.js'
import { gameUser, registeredGameUser } from '../auth/auth.js'
import { admitConfiguredCupResult, cupConfigurationResolver, requireLegacyCupPublication, resolveCupConfiguration } from './weeklyCupResolution.js'
import { getConfig } from '../infrastructure/config.js'
import { allowedOrigin, HttpError, readBody, response } from '../http/http.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import { isConflictError, isNotFoundError, isPreconditionFailedError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { COMMUNITY_POLICY_VERSION } from '../../../../src/domain/community/publicContentPolicy.js'
import { cosmosPublicContentSafety, creatorSafetyKey, reportSubmission } from '../moderation/publicContentSafety.js'
import { cupIdentityHidden, cupRevision, legacyCupCreator, readCupContent, type CupContent } from './cupContentSafety.js'
import { isDigest } from '../tracks/trackBackup.js'
import { cupPlayerName } from '../auth/playerNames.js'
import { awardWeeklyCupCompletion, registerPodiumCandidate, settlePodium, WITHDRAWN_CUP_RANK } from './cupPodium.js'
import { CUP_POINTS, CUP_RANKING, cupScore, decodeCupSubmission, isCupBoard, isCupDifficulty, validCupName, isWeeklyCupId, weeklyCupId, MAX_ROUND_MS, PODIUM_CUP_START, SOLO_WEEKLY_BOARD, SOLO_CUP_DIFFICULTY, isSoloFixedCupBoard, isWeeklyCupBoard, type CupBoard, type CupSubmission, type CupBoardEntry } from '../../../../src/domain/race/cupLeaderboard.js'
import { isCarId } from '../../../../src/domain/carId.js'
import { decodeCupPlayerTuning, type PlayerTuning } from '../../../../src/domain/race/replayContract.js'
import { cupLeaderboardAvatars } from './cupLeaderboardAvatars.js'
import { activeCupWeek } from './cupEffectiveSchedule.js'
import { usesCupPartition } from './cupStorageLocation.js'
import { createCupRepository } from './cupPartitionRepository.js'
import { requirePartitionGate } from './cupPartitionParticipant.js'
import { withdrawPartitionedCup } from './cupPartitionOutcome.js'
import { withCupScoreWriter, type CupRecordWrite } from './cupScoreWriter.js'
import { publicCupTime, validStoredCupTime } from './cupScoreTime.js'

interface CupRecord extends CupContent {
  leaderboardId: string
  userId?: string
  kind: 'casual-cup-best'
  name: string
  car: CupSubmission['car']
  points: number
  timeMs: number
  rankKey: number
  scoring?: ScoredCup
  ghosts?: readonly WeeklyRoundGhost[]
  playerTuning?: PlayerTuning
  _etag?: string
}
type CupStandingRecord = CupRecord | (Pick<CupRecord, 'car' | 'timeMs'> & { kind: typeof WITHDRAWN_CUP_RANK })
type CupRankRecord = Omit<Pick<CupRecord, 'id' | 'leaderboardId' | 'kind' | 'car' | 'timeMs' | '_etag'>, 'kind'> & { kind: string }
const MAX_CUP_METADATA_JSON = 16_384
const MAX_CUP_BODY_WITH_GHOSTS = MAX_WEEKLY_GHOST_JSON + MAX_CUP_METADATA_JSON
const projection = 'c.id, c.kind, c.name, c.creatorKey, c.userId, c.moderated, c._etag, c.car, c.points, c.timeMs, c.playerTuning, c.scoring'
function entry(row: CupRecord, id: string, hidden: boolean, board: ScoreBoard, avatar?: CupBoardEntry['avatar']): CupBoardEntry {
  const mine = row.id === id
  const playerTuning = decodeCupPlayerTuning(row.playerTuning)
  if (row.playerTuning !== undefined && !playerTuning) throw new Error('Invalid Cup leaderboard tuning.')
  return { name: hidden ? 'Hidden racer' : row.name, car: row.car, ...publicCupTime(row.timeMs, board.timing), mine, ...entryPoints(row, board),
    ...(!hidden && avatar ? { avatar } : {}), ...(!hidden && playerTuning ? { playerTuning } : {}),
    ...(!mine && !hidden && row._etag ? { moderation: { entryId: row.id, revision: cupRevision(row) } } : {}) }
}

interface ScoreBoard { readonly scoring?: ScoredCup; readonly timing: CupTiming | undefined; readonly rounds: number }

function mixedPointsFromSortKey(timeMs: number, board: ScoreBoard): number {
  if (!board.scoring) throw new Error('Missing Cup scoring contract.')
  const points = cupScoreCeiling(board.scoring) + 1 - timeMs
  if (!Number.isSafeInteger(points) || points < 0 || points > board.rounds * MIXED_ROUND_UNITS) throw new Error('Invalid mixed Cup sort key.')
  return points
}

function entryPoints(row: CupRecord, board: ScoreBoard) {
  if (row.scoring !== board.scoring) throw new Error('Wrong Cup scoring contract.')
  if (!board.scoring) return { points: row.points }
  const mixedPoints = mixedPointsFromSortKey(row.timeMs, board)
  if (row.points !== mixedPoints) throw new Error('Mixed Cup score and sort key differ.')
  return { points: board.rounds * CUP_POINTS[0], mixedPoints }
}

function anonymousEntry(row: Pick<CupRecord, 'car' | 'timeMs'>, board: ScoreBoard): CupBoardEntry {
  return { name: 'Anonymous racer', car: row.car, points: 0, ...publicCupTime(row.timeMs, board.timing), mine: false,
    ...(board.scoring ? { mixedPoints: mixedPointsFromSortKey(row.timeMs, board) } : {}) }
}
function requireCupDifficulty(board: CupBoard, difficulty: CupSubmission['difficulty']) {
  if (difficulty === SOLO_CUP_DIFFICULTY) return
  if (board === SOLO_WEEKLY_BOARD) throw new HttpError(HTTP_STATUS.badRequest, 'Weekly World Cup has no difficulty categories.')
  if (isSoloFixedCupBoard(board)) throw new HttpError(HTTP_STATUS.badRequest, 'Solo Cups have no difficulty categories.')
}

async function readCupCategory(config: ReturnType<typeof getConfig>, query: HttpRequest['query'], now: number) {
  const board = query.get('board')
  const difficulty = query.get('difficulty')
  if (!isCupBoard(board) || !isCupDifficulty(difficulty)) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid Cup category.')
  requireCupDifficulty(board, difficulty)
  const currentWeek = isWeeklyCupBoard(board) ? await activeCupWeek(config, now) : weeklyCupId(now)
  const rawWeek = query.get('week')
  const week = rawWeek === null ? undefined : Number(rawWeek)
  if (isWeeklyCupBoard(board) ? (!isWeeklyCupId(week) || week > currentWeek || String(week) !== rawWeek) : rawWeek !== null)
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid Cup week.')
  const configuration = week === undefined ? undefined : await resolveCupConfiguration(config, week)
  const requiredCar = board === SOLO_WEEKLY_BOARD ? configuration?.snapshot.car : undefined
  return { board, difficulty, currentWeek, week, requiredCar, configuration }
}

type CupCategory = Awaited<ReturnType<typeof readCupCategory>>
type RawCupRecord = Omit<CupRecord, 'kind'> & { kind: string }
interface BoardReader {
  queryRows<T>(spec: SqlQuerySpec, maxItemCount?: number): Promise<readonly T[]>
  readRaw(id: string): Promise<RawCupRecord | null>
  readContent(id: string): Promise<CupContent | undefined>
}

function boardAddress(category: CupCategory, userId: string) {
  const { board, difficulty, week } = category
  const leaderboardId = cupBoardPartition(board, difficulty, week)
  return { leaderboardId, id: playerRecord(leaderboardId, userId) }
}

function createCupReadStore(config: ReturnType<typeof getConfig>, userId: string, now: number, category: CupCategory, reader: BoardReader) {
  const { board, difficulty, currentWeek, week, requiredCar, configuration } = category
  const snapshot = board === SOLO_WEEKLY_BOARD ? configuration?.snapshot : undefined
  const ranking = isScoredCup(snapshot?.scoring) ? snapshot.scoring : CUP_RANKING
  const timing = snapshot?.timing
  const eligible = <T extends { car: CupSubmission['car'] }>(row: T | null): row is T => row !== null && (requiredCar === undefined || row.car === requiredCar)
  const eligibilityClause = requiredCar === undefined ? '' : ' AND c.car = @car'
  const eligibilityParameters = requiredCar === undefined ? [] : [{ name: '@car', value: requiredCar }]
  // Dedicated Cup settlement retains withdrawn and erased finish times.
  const includeAnonymousRanks = week !== undefined && usesCupPartition(week)
  const standingsClause = (includeAnonymousRanks ? '(c.kind = @kind OR c.kind = @withdrawn)' : 'c.kind = @kind') + eligibilityClause
  const standingsParameters = [{ name: '@kind', value: 'casual-cup-best' }, ...eligibilityParameters,
    ...(includeAnonymousRanks ? [{ name: '@withdrawn', value: WITHDRAWN_CUP_RANK }] : [])]
  const { leaderboardId, id } = boardAddress(category, userId)
  const safety = cosmosPublicContentSafety(config)
  const hiddenForViewer = async (rows: readonly CupContent[]) => {
    const keys = [...new Set(rows.flatMap(row => row.creatorKey ? [row.creatorKey] : []))]
    const [blocks, suspended] = await Promise.all([safety.blocked(userId), safety.suspendedAmong(keys)])
    const blocked = new Set(blocks.map(creator => creator.key))
    return (row: CupContent) => cupIdentityHidden(row, blocked, suspended)
  }
  const read = async () => {
    const row = await reader.readRaw(id)
    if (isRetiredCupScore(row)) return null
    if (row && (row.kind !== 'casual-cup-best' || row.id !== id || row.leaderboardId !== leaderboardId || !row._etag)) throw new Error('Invalid Cup record.')
    return row as CupRecord | null
  }
  const readRankRecord = async (): Promise<CupRankRecord | null> => {
    const [row] = await reader.queryRows<CupRankRecord>({
      query: `SELECT TOP 1 c.id, c.leaderboardId, c.kind, c._etag, c.car, c.timeMs FROM c WHERE c.id = @id AND (c.kind = @kind OR c.kind = @withdrawnKind)${eligibilityClause}`,
      parameters: [{ name: '@id', value: id }, { name: '@kind', value: 'casual-cup-best' },
        { name: '@withdrawnKind', value: WITHDRAWN_CUP_RANK }, ...eligibilityParameters],
    }, 1)
    if (!row || row.kind === WITHDRAWN_CUP_RANK) return null
    if (row.kind !== 'casual-cup-best' || row.id !== id || row.leaderboardId !== leaderboardId || !row._etag ||
        !isCarId(row.car) || !validStoredCupTime(row.timeMs, timing) || row.timeMs > MAX_CUP_ROUNDS * MAX_ROUND_MS) {
      throw new Error('Invalid Cup record.')
    }
    return row
  }
  const count = async (before?: number): Promise<number> => {
    const [total] = await reader.queryRows<number>({
      query: `SELECT VALUE COUNT(1) FROM c WHERE ${standingsClause}${before === undefined ? '' : ' AND c.timeMs < @time'}`,
      parameters: [...standingsParameters, ...(before === undefined ? [] : [{ name: '@time', value: before }])],
    })
    if (typeof total !== 'number' || !Number.isSafeInteger(total) || total < 0) throw new Error('Invalid Cup count.')
    return total
  }
  return { config, userId, now, board, difficulty, currentWeek, week, configuration, ranking, timing, eligible, eligibilityClause, eligibilityParameters,
    leaderboardId, id, safety, hiddenForViewer, read, readRankRecord, count, standingsClause, standingsParameters, queryRows: reader.queryRows, readContent: reader.readContent }
}

function createCupStore(config: ReturnType<typeof getConfig>, userId: string, now: number, category: CupCategory) {
  const { leaderboardId, id } = boardAddress(category, userId)
  const container = cosmosContainer(config, 'records')
  const item = container.item(id, leaderboardId)
  const reader: BoardReader = {
    queryRows: async <T>(spec: SqlQuerySpec, maxItemCount?: number) =>
      (await withCosmosRetry(() => container.items.query<T>(spec, { partitionKey: leaderboardId, ...(maxItemCount === undefined ? {} : { maxItemCount }) }).fetchAll())).resources,
    readRaw: async () => {
      try { return (await withCosmosRetry(() => item.read<RawCupRecord>())).resource ?? null }
      catch (error) { if (isNotFoundError(error)) return null; throw error }
    },
    readContent: entryId => readCupContent(container, leaderboardId, entryId),
  }
  return { ...createCupReadStore(config, userId, now, category, reader), container, item }
}

async function createPartitionedCupReadStore(config: ReturnType<typeof getConfig>, userId: string, now: number, category: CupCategory) {
  const { week, board, configuration } = category
  if (week === undefined || board !== SOLO_WEEKLY_BOARD || !configuration || !isVerifiedCup(configuration.snapshot))
    throw new HttpError(HTTP_STATUS.conflict, 'Verified solo Cup required.')
  const repository = createCupRepository(config, week)
  const gate = await requirePartitionGate(repository, week)
  if (gate.document.revision !== configuration.revision) throw new HttpError(HTTP_STATUS.conflict, 'Cup selection changed.')
  const token = gate.sessionToken
  const reader: BoardReader = {
    queryRows: <T>(spec: SqlQuerySpec, maxItemCount?: number) => repository.query<T>(spec, { sessionToken: token, ...(maxItemCount === undefined ? {} : { maxItemCount }) }),
    readRaw: async id => (await repository.read<RawCupRecord>(id, token))?.document ?? null,
    readContent: async id => {
      const row = (await repository.read<CupContent>(id, token))?.document
      return row?.kind === 'casual-cup-best' ? row : undefined
    },
  }
  return createCupReadStore(config, userId, now, category, reader)
}
type CupStore = ReturnType<typeof createCupStore>
type CupReadStore = ReturnType<typeof createCupReadStore>

async function readRank(store: CupReadStore, origin: string | undefined) {
  const { eligible, readRankRecord, count, ranking } = store
  const mine = await readRankRecord()
  const rank = eligible(mine) ? (await count(mine.timeMs)) + 1 : null
  return response(HTTP_STATUS.ok, { ranking, rank }, origin)
}

async function readLeaderGhost(store: CupReadStore, origin: string | undefined) {
  const { board, week, currentWeek, queryRows, eligibilityClause, eligibilityParameters, hiddenForViewer, configuration } = store
  const fixed = isSoloFixedCupBoard(board)
  if (!fixed && (board !== SOLO_WEEKLY_BOARD || week !== currentWeek))
    throw new HttpError(HTTP_STATUS.badRequest, 'Current Weekly Cup required.')
  if (isVerifiedCup(configuration?.snapshot)) return response(HTTP_STATUS.ok, { leader: null }, origin)
  const [row] = await queryRows<CupContent & Pick<CupRecord, 'car'>>({
    query: `SELECT TOP 1 c.id, c.kind, c.name, c.creatorKey, c.moderated, c.car, c.timeMs, c.ghosts FROM c WHERE c.kind = @kind${eligibilityClause} ORDER BY c.timeMs ASC`,
    parameters: [{ name: '@kind', value: 'casual-cup-best' }, ...eligibilityParameters],
  }, 1)
  if (!row?.ghosts || (await hiddenForViewer([row]))(row)) return response(HTTP_STATUS.ok, { leader: null }, origin)
  const value = { name: row.name, timeMs: row.timeMs, rounds: row.ghosts }
  const leader = fixed ? decodeFixedLeaderGhost(value, board, row.car)
    : decodeWeeklyLeaderGhost(value, currentWeek, cupConfigurationResolver(configuration))
  if (!leader || !matchesRemoteCupGhostRevisions(leader.rounds)) throw new Error('Invalid stored leader replay.')
  return response(HTTP_STATUS.ok, { leader }, origin)
}

function requestedRival(query: HttpRequest['query']): VerifiedCupRival | undefined {
  const mode = query.get('rival')
  const friend = query.get('friendId')
  if (mode === 'friend' && relationshipId(friend)) return { mode, relationship: friend }
  if (friend === null) {
    if (mode === null) return
    if (mode === 'leader' || mode === 'nearest' || mode === 'personal') return { mode }
  }
  throw new HttpError(HTTP_STATUS.badRequest, 'Invalid verified Cup rival.')
}

async function readVerifiedGhostRound(store: CupReadStore, query: HttpRequest['query'], origin: string | undefined) {
  const { board, week, currentWeek, configuration, config, userId, now } = store
  const rawRound = query.get('round')
  const roundIndex = Number(rawRound)
  const expectedProjectionId = query.get('projection')
  if (board !== SOLO_WEEKLY_BOARD || week === undefined || week !== currentWeek || !configuration ||
      rawRound === null || String(roundIndex) !== rawRound)
    throw new HttpError(HTTP_STATUS.badRequest, 'Current verified Cup round required.')
  const rival = requestedRival(query)
  const leader = await readVerifiedLeaderGhost(config, { viewer: userId, configuration, roundIndex, now,
    ...(rival ? { rival } : {}), ...(expectedProjectionId !== null ? { expectedProjectionId } : {}) })
  return response(HTTP_STATUS.ok, { leader, ...(rival ? { rival: rival.mode } : {}) }, origin)
}

async function reportOrBlock(store: CupReadStore, body: Record<string, unknown>, origin: string | undefined) {
  const { id, readContent, leaderboardId, safety, userId, now, week } = store
  if (body.action !== 'report' && body.action !== 'block') return undefined
  if (!isDigest(body.entryId) || body.entryId === id || !isDigest(body.revision)) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid Cup entry.')
  const target = await readContent(body.entryId)
  if (!target || target.moderated || cupRevision(target) !== body.revision) throw new HttpError(HTTP_STATUS.conflict, 'This Cup entry changed. Refresh the leaderboard.')
  const creatorKey = target.creatorKey ?? legacyCupCreator(target)
  if (body.action === 'block') await safety.setBlock(userId, { key: creatorKey, name: target.name })
  else await safety.report(userId, target.id, creatorKey, {
    ...reportSubmission({ kind: body.kind, reason: body.reason, revision: body.revision }, 'cup-entry'),
    cupBoardId: leaderboardId, ...(week !== undefined && usesCupPartition(week) ? { cupWeek: week } : {}),
    ...(target.creatorKey ? {} : { cupLegacy: true }),
  }, now)
  return response(HTTP_STATUS.noContent, undefined, origin)
}

async function withdrawVerifiedCup(store: CupStore): Promise<void> {
  const { board, week, config, userId, read } = store
  if (board !== SOLO_WEEKLY_BOARD || week === undefined)
    throw new HttpError(HTTP_STATUS.badRequest, 'Verified Cup requires the solo leaderboard.')
  const retired = await retireOfficialCupAttempt(config, { userId, week })
  if (!retired && await read()) throw new Error('Verified Cup score has no ordered attempt.')
}

async function withdrawCup(store: CupStore) {
  if (isVerifiedCup(store.configuration?.snapshot)) return withdrawVerifiedCup(store)
  const { board, week, currentWeek, read, config, userId, difficulty, now, item, id, leaderboardId } = store
  if (board === SOLO_WEEKLY_BOARD && week !== undefined && week >= PODIUM_CUP_START && week < currentWeek) {
    const previous = await read()
    if (previous) {
      await settlePodium(config, userId, week, difficulty, now)
      await item.replace({ id, leaderboardId, kind: WITHDRAWN_CUP_RANK, car: previous.car, timeMs: previous.timeMs },
        { accessCondition: { type: 'IfMatch', condition: previous._etag ?? '' } })
    }
    return
  }
  await withCupScoreWriter(config, week === currentWeek ? week : undefined, async write => {
    try {
      const previous = await read()
      if (previous) await write(() => item.delete({ accessCondition: { type: 'IfMatch', condition: previous._etag ?? '' } }))
    } catch (error) { if (!isNotFoundError(error)) throw error }
  })
}

async function claimCupReward(store: CupReadStore) {
  const { week, currentWeek, board, config, userId, difficulty, now } = store
  if (week === undefined) throw new HttpError(HTTP_STATUS.conflict, 'Weekly Cup required.')
  if (week === currentWeek) throw new HttpError(HTTP_STATUS.conflict, 'Weekly Cup reward unlocks after the season ends.')
  if (board !== SOLO_WEEKLY_BOARD || week < PODIUM_CUP_START) throw new HttpError(HTTP_STATUS.conflict, 'Participation and legacy AI rewards have been retired.')
  const weeklyReward = (await settlePodium(config, userId, week, difficulty, now)) ?? undefined
  if (!weeklyReward) throw new HttpError(HTTP_STATUS.conflict, 'Publish a valid Weekly Cup finish to earn a racer card.')
  return weeklyReward
}

async function commitCupCandidate({ item, container }: CupStore, previous: CupRecord | null, candidate: CupRecord): Promise<void> {
  if (!previous) {
    await container.items.create(candidate)
    return
  }
  const updated = previous.moderated && previous.name === candidate.name ? { ...candidate, moderated: true } : candidate
  if (!previous._etag) throw new Error('Cup record missing ETag.')
  await item.replace(updated, { accessCondition: { type: 'IfMatch', condition: previous._etag } })
}

async function saveCupCandidate(store: CupStore, candidate: CupRecord, write: CupRecordWrite) {
  const { read, board, week, eligible, config } = store
  let saved = false
  for (let attempt = 0; attempt < 4; attempt++) {
    const previous = await read()
    if (isWeeklyCupBoard(board) && week !== await activeCupWeek(config, Date.now())) throw new HttpError(HTTP_STATUS.conflict, 'This weekly Cup has ended.')
    if (eligible(previous) && (previous.timeMs < candidate.timeMs || (previous.timeMs === candidate.timeMs && (previous.ghosts || !candidate.ghosts)))) {
      saved = true
      break
    }
    try {
      await write(() => commitCupCandidate(store, previous, candidate))
      saved = true
      break
    } catch (error) {
      if (!isConflictError(error) && !isPreconditionFailedError(error) && !isNotFoundError(error)) throw error
    }
  }
  if (!saved) throw new HttpError(HTTP_STATUS.conflict, 'Cup result changed. Retry publication.')
}

function readPublicationRun(store: CupStore, body: Record<string, unknown>) {
  const { board, difficulty, week, configuration } = store
  if (!body.run || typeof body.run !== 'object' || !('board' in body.run) || body.run.board !== board ||
      ('week' in body.run ? body.run.week : undefined) !== week) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid Cup result.')
  const run = decodeCupSubmission(body.run, cupConfigurationResolver(configuration))
  const name = body.name
  if (body.action !== 'publish' || !run || run.board !== board || run.difficulty !== difficulty || !validCupName(name)) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid Cup result.')
  if (body.policyVersion !== COMMUNITY_POLICY_VERSION) throw new HttpError(HTTP_STATUS.conflict, 'Accept the current community rules in the latest version of the game before publishing.')
  return { run, name }
}

function requireCupPublicationRevision(store: CupStore, revision: unknown, hasGhosts: boolean) {
  const { board, configuration } = store
  if (!configuration) return
  if (configuration.source === 'published') {
    if (board !== SOLO_WEEKLY_BOARD || !hasGhosts)
      throw new HttpError(HTTP_STATUS.badRequest, 'Published Cups require complete solo ghost recordings.')
    if (revision === undefined)
      throw new HttpError(HTTP_STATUS.upgradeRequired, 'Cup revision changed. Refresh the Cup.')
  }
  if (revision !== undefined && revision !== configuration.revision)
    throw new HttpError(HTTP_STATUS.conflict, 'Cup revision changed. Refresh the Cup.')
}

function publicationGhosts(store: CupStore, body: Record<string, unknown>, run: CupSubmission) {
  const ghosts = body.ghosts === undefined ? undefined : decodeCupSubmissionGhosts(body.ghosts, run, cupConfigurationResolver(store.configuration))
  if (body.ghosts !== undefined && (!ghosts || !matchesRemoteCupGhostRevisions(ghosts))) {
    const message = isSoloFixedCupBoard(store.board) ? 'Invalid solo Cup ghost recordings.' : 'Invalid Weekly Cup ghost recordings.'
    throw new HttpError(HTTP_STATUS.badRequest, message)
  }
  requireCupPublicationRevision(store, body.cupRevision, ghosts !== undefined)
  return ghosts
}

async function requireWeeklyCupParticipation(store: CupStore) {
  const { config, userId, week } = store
  if (week === undefined) return
  if (await activeCupWeek(config, Date.now()) !== week) throw new HttpError(HTTP_STATUS.conflict, 'This weekly Cup has ended.')
  await admitGoogleCupParticipation(config, userId, week)
}

async function publishCup(store: CupStore, body: Record<string, unknown>) {
  const { board, difficulty, userId, safety, week, currentWeek, config, id, leaderboardId, now, configuration } = store
  requireLegacyCupPublication(configuration)
  const { run, name } = readPublicationRun(store, body)
  const creatorKey = creatorSafetyKey(userId)
  if (await safety.suspended(creatorKey)) throw new HttpError(HTTP_STATUS.forbidden, 'Public publishing is suspended.')
  if (run.week !== week) throw new HttpError(HTTP_STATUS.badRequest, 'Cup week does not match.')
  if (isWeeklyCupBoard(board) && week !== currentWeek) throw new HttpError(HTTP_STATUS.conflict, 'This weekly Cup has ended.')
  const ghosts = publicationGhosts(store, body, run)
  await requireWeeklyCupParticipation(store)
  const registeredName = await cupPlayerName(config, userId, name)
  const candidate: CupRecord = { id, leaderboardId, userId, kind: 'casual-cup-best', creatorKey, name: registeredName, car: run.car, ...cupScore(run), ...(ghosts ? { ghosts } : {}) }
  await withCupScoreWriter(config, week, async write => {
    if (configuration) await admitConfiguredCupResult(config, configuration, body.cupRevision, now)
    // Register discovery before publishing so a successful result cannot lose its settlement path.
    if (board === SOLO_WEEKLY_BOARD && week !== undefined && week >= PODIUM_CUP_START) await registerPodiumCandidate(config, userId, week, difficulty)
    await saveCupCandidate(store, candidate, write)
  })
  // Grant only after durable publication; settlement recovers a missing completion receipt.
  return board === SOLO_WEEKLY_BOARD && week !== undefined ? awardWeeklyCupCompletion(config, userId, week) : undefined
}

function boardRules(store: CupReadStore): ScoreBoard {
  return { rounds: store.configuration?.snapshot.trackIds.length ?? 0, timing: store.timing,
    ...(isScoredCup(store.ranking) ? { scoring: store.ranking } : {}) }
}

async function listLeaderboard(store: CupReadStore, origin: string | undefined, context: InvocationContext, weeklyReward?: string) {
  const { queryRows, standingsClause, standingsParameters, leaderboardId, read, eligible, count, hiddenForViewer, config, userId, id } = store
  const [top, mine] = await Promise.all([
    queryRows<CupStandingRecord>({
      query: `SELECT TOP 25 ${projection} FROM c WHERE ${standingsClause} ORDER BY c.timeMs ASC`,
      parameters: standingsParameters,
    }, 25),
    read().then(row => eligible(row) ? row : null),
  ])
  const [totalPlayers, faster] = await Promise.all([count(), mine ? count(mine.timeMs) : Promise.resolve(null)])
  const personalRank = faster === null ? null : faster + 1
  let nearby: CupStandingRecord[] = []
  if (mine && personalRank !== null && personalRank > 3) {
    const adjacent = (fasterSide: boolean) => queryRows<CupStandingRecord>({
      query: `SELECT TOP 2 ${projection} FROM c WHERE ${standingsClause} AND c.timeMs ${fasterSide ? '<' : '>'} @time ORDER BY c.timeMs ${fasterSide ? 'DESC' : 'ASC'}`,
      parameters: [...standingsParameters, { name: '@time', value: mine.timeMs }],
    }, 2)
    const [before, after] = await Promise.all([adjacent(true), adjacent(false)])
    nearby = [...before].reverse().concat(after)
  }
  const visibleRows = [...top, ...nearby, ...(mine ? [mine] : [])].filter(row => row.kind === 'casual-cup-best')
  const hidden = await hiddenForViewer(visibleRows)
  const avatars = await cupLeaderboardAvatars(config, visibleRows.filter(row => !hidden(row)), leaderboardId, userId,
    profileReadFailure(context, 'Cup leaderboard avatar unavailable.'))
  const scoreBoard = boardRules(store)
  const publicEntry = (row: CupStandingRecord): CupBoardEntry => row.kind === WITHDRAWN_CUP_RANK
    ? anonymousEntry(row, scoreBoard)
    : entry(row, id, hidden(row), scoreBoard, avatars.get(row.id))
  const ranks = new Map<number, Promise<number>>()
  for (const row of nearby) if (!ranks.has(row.timeMs)) ranks.set(row.timeMs, count(row.timeMs))
  const neighbors = await Promise.all(nearby.map(async row => {
    const rank = ranks.get(row.timeMs)
    if (!rank) throw new Error('Missing leaderboard rank.')
    return { ...publicEntry(row), rank: (await rank) + 1 }
  }))
  return response(HTTP_STATUS.ok, { ranking: store.ranking, entries: top.map(publicEntry), personalBest: mine ? publicEntry(mine) : null,
    personalRank, totalPlayers, neighbors, ...(weeklyReward ? { weeklyReward } : {}) }, origin)
}

type CupMutation =
  | { response: ReturnType<typeof response> }
  | { action: 'withdraw' }
  | { action: 'publish'; cupXp?: number }
  | { action: 'claim-reward'; weeklyReward: string }

async function processCupPost(store: CupStore, request: HttpRequest, origin: string | undefined): Promise<CupMutation> {
  const supportsGhosts = store.board === SOLO_WEEKLY_BOARD || isSoloFixedCupBoard(store.board)
  const body = await readBody(request, supportsGhosts ? MAX_CUP_BODY_WITH_GHOSTS : MAX_CUP_METADATA_JSON)
  const moderationResponse = await reportOrBlock(store, body, origin)
  if (moderationResponse) return { response: moderationResponse }
  if (body.action === 'withdraw') {
    await withdrawCup(store)
    return { action: 'withdraw' }
  }
  if (body.action === 'claim-reward') return { action: 'claim-reward', weeklyReward: await claimCupReward(store) }
  const cupXp = await publishCup(store, body)
  return { action: 'publish', ...(cupXp === undefined ? {} : { cupXp }) }
}

function serveCupGet(store: CupReadStore, request: HttpRequest, origin: string | undefined, context: InvocationContext) {
  const mode = request.query.get('response')
  if (mode === 'rank') return readRank(store, origin)
  if (mode === 'leader-ghost') return readLeaderGhost(store, origin)
  if (mode === 'verified-leader-ghost') return readVerifiedGhostRound(store, request.query, origin)
  return listLeaderboard(store, origin, context)
}

async function servePartitionedRewardClaim(store: CupReadStore, request: HttpRequest, origin: string | undefined, context: InvocationContext) {
  const weeklyReward = await claimCupReward(store)
  if (request.query.get('response') === 'ack')
    return response(HTTP_STATUS.ok, { accepted: true, action: 'claim-reward', weeklyReward }, origin)
  return listLeaderboard(store, origin, context, weeklyReward)
}

async function servePartitionedCupRequest(store: CupReadStore, category: CupCategory, request: HttpRequest, origin: string | undefined, context: InvocationContext) {
  if (request.method === 'GET') return serveCupGet(store, request, origin, context)
  const body = await readBody(request, MAX_CUP_BODY_WITH_GHOSTS)
  const moderation = await reportOrBlock(store, body, origin)
  if (moderation) return moderation
  if (body.action === 'claim-reward') return servePartitionedRewardClaim(store, request, origin, context)
  if (body.action !== 'withdraw') throw new HttpError(HTTP_STATUS.upgradeRequired, 'This Cup requires server-verified race proofs.')
  const { config, userId, week, now } = store
  if (week === undefined) throw new Error('Missing partitioned Cup week.')
  const retired = await withdrawPartitionedCup(config, { userId, week })
  if (!retired && await store.read()) throw new Error('Verified Cup score has no ordered attempt.')
  if (request.query.get('response') === 'ack') return response(HTTP_STATUS.ok, { accepted: true, action: 'withdraw' }, origin)
  return listLeaderboard(await createPartitionedCupReadStore(config, userId, now, category), origin, context)
}

async function serveCupRequest(store: CupStore, request: HttpRequest, origin: string | undefined, context: InvocationContext) {
  if (request.method === 'GET') return serveCupGet(store, request, origin, context)
  const mutation = await processCupPost(store, request, origin)
  if ('response' in mutation) return mutation.response
  const weeklyReward = 'weeklyReward' in mutation ? mutation.weeklyReward : undefined
  const cupXp = 'cupXp' in mutation ? mutation.cupXp : undefined
  // New clients can acknowledge a durable mutation independently of leaderboard preview queries.
  if (request.query.get('response') === 'ack') {
    return response(HTTP_STATUS.ok, { accepted: true, action: mutation.action, ...(weeklyReward ? { weeklyReward } : {}), ...(cupXp === undefined ? {} : { cupXp }) }, origin)
  }
  return listLeaderboard(store, origin, context, weeklyReward)
}

export async function cupLeaderboardHandler(request: HttpRequest, context: InvocationContext) {
  let origin: string | undefined
  try {
    origin = allowedOrigin(request)
    if (request.method === 'OPTIONS') return response(HTTP_STATUS.noContent, undefined, origin)
    if (process.env.TRACKFORGE_ENABLED !== 'true') return response(HTTP_STATUS.serviceUnavailable, { error: 'Cloud service temporarily unavailable.' }, origin)
    if (request.method !== 'GET' && request.method !== 'POST') throw new HttpError(HTTP_STATUS.methodNotAllowed, 'Method not allowed.')
    const config = getConfig()
    const userId = await (request.method === 'GET' ? gameUser : registeredGameUser)(request, config.googleClientId)
    const now = Date.now()
    const category = await readCupCategory(config, request.query, now)
    if (category.week !== undefined && usesCupPartition(category.week))
      return await servePartitionedCupRequest(await createPartitionedCupReadStore(config, userId, now, category), category, request, origin, context)
    const store = createCupStore(config, userId, now, category)
    return await serveCupRequest(store, request, origin, context)
  } catch (error) {
    if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
    logBackendException(context, 'Cup leaderboard unavailable', error)
    return response(HTTP_STATUS.serviceUnavailable, { error: 'Cup leaderboard unavailable.' }, origin)
  }
}
registerHttp('trackForgeCupLeaderboard', {
  methods: ['GET', 'POST', 'OPTIONS'], authLevel: 'anonymous', route: 'trackforge/cup-leaderboard', handler: cupLeaderboardHandler,
})


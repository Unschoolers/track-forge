import { readVerifiedLeaderGhost } from './cupVerifiedLeaderGhost.js'
import { isVerifiedCup } from '../../../../src/domain/race/weeklyCupConfiguration.js'
import { retireOfficialCupAttempt } from './cupOrderedAttemptRetirement.js'
import { isRetiredCupScore } from './cupScoreRecordKinds.js'
import { MAX_CUP_ROUNDS } from '../../../../src/domain/race/cupLineup.js'
import { registerHttp } from '../infrastructure/monitoredFunctions.js'
import { logBackendException } from '../infrastructure/backendException.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { matchesRemoteCupGhostRevisions } from '../../../../src/domain/race/cupPractice.js'
import { decodeWeeklySubmissionGhosts, decodeWeeklyLeaderGhost, MAX_WEEKLY_GHOST_JSON, type WeeklyRoundGhost } from '../../../../src/domain/race/weeklyCupGhost.js'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { gameUser } from '../auth/auth.js'
import { admitConfiguredCupResult, cupConfigurationResolver, requireLegacyCupPublication, resolveCupConfiguration } from './weeklyCupResolution.js'
import { getConfig } from '../infrastructure/config.js'
import { allowedOrigin, HttpError, readBody, response } from '../http/http.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import { isConflictError, isNotFoundError, isPreconditionFailedError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { COMMUNITY_POLICY_VERSION } from '../../../../src/domain/community/publicContentPolicy.js'
import { cosmosPublicContentSafety, creatorSafetyKey, reportSubmission } from '../moderation/publicContentSafety.js'
import { cupIdentityHidden, cupRevision, legacyCupCreator, readCupContent, type CupContent } from './cupContentSafety.js'
import { digest, isDigest } from '../tracks/trackBackup.js'
import { cupPlayerName } from '../auth/playerNames.js'
import { awardWeeklyCupCompletion, registerPodiumCandidate, settlePodium, WITHDRAWN_CUP_RANK } from './cupPodium.js'
import { CUP_RANKING, cupScore, decodeCupSubmission, isCupBoard, isCupDifficulty, validCupName, isWeeklyCupId, weeklyCupId, PODIUM_CUP_START, SOLO_WEEKLY_BOARD, SOLO_CUP_DIFFICULTY, isWeeklyCupBoard, type CupSubmission, type CupBoardEntry } from '../../../../src/domain/race/cupLeaderboard.js'
import { isCarId } from '../../../../src/domain/carId.js'
import { cupLeaderboardAvatars } from './cupLeaderboardAvatars.js'
import { activeCupWeek } from './cupEffectiveSchedule.js'
import { requireLegacyCupCompetition } from './cupStorageLocation.js'
import { withCupScoreWriter, type CupRecordWrite } from './cupScoreWriter.js'

interface CupRecord extends CupContent {
  leaderboardId: string
  userId?: string
  kind: 'casual-cup-best'
  name: string
  car: CupSubmission['car']
  points: number
  timeMs: number
  rankKey: number
  ghosts?: readonly WeeklyRoundGhost[]
  _etag?: string
}
type CupRankRecord = Omit<Pick<CupRecord, 'id' | 'leaderboardId' | 'kind' | 'car' | 'timeMs' | '_etag'>, 'kind'> & { kind: string }
const projection = 'c.id, c.kind, c.name, c.creatorKey, c.userId, c.moderated, c._etag, c.car, c.points, c.timeMs'
function entry(row: CupRecord, id: string, hidden: boolean, avatar?: CupBoardEntry['avatar']): CupBoardEntry {
  const mine = row.id === id
  return { name: hidden ? 'Hidden racer' : row.name, car: row.car, points: row.points, timeMs: row.timeMs, mine,
    ...(!hidden && avatar ? { avatar } : {}),
    ...(!mine && !hidden && row._etag ? { moderation: { entryId: row.id, revision: cupRevision(row) } } : {}) }
}
async function readCupCategory(config: ReturnType<typeof getConfig>, query: HttpRequest['query'], now: number) {
  const board = query.get('board')
  const difficulty = query.get('difficulty')
  if (!isCupBoard(board) || !isCupDifficulty(difficulty)) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid Cup category.')
  if (board === SOLO_WEEKLY_BOARD && difficulty !== SOLO_CUP_DIFFICULTY) throw new HttpError(HTTP_STATUS.badRequest, 'Weekly World Cup has no difficulty categories.')
  const currentWeek = isWeeklyCupBoard(board) ? await activeCupWeek(config, now) : weeklyCupId(now)
  const rawWeek = query.get('week')
  const week = rawWeek === null ? undefined : Number(rawWeek)
  if (isWeeklyCupBoard(board) ? (!isWeeklyCupId(week) || week > currentWeek || String(week) !== rawWeek) : rawWeek !== null)
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid Cup week.')
  const configuration = week === undefined ? undefined : await resolveCupConfiguration(config, week)
  const requiredCar = board === SOLO_WEEKLY_BOARD ? configuration?.snapshot.car : undefined
  return { board, difficulty, currentWeek, week, requiredCar, configuration }
}

function createCupStore(config: ReturnType<typeof getConfig>, userId: string, now: number, category: Awaited<ReturnType<typeof readCupCategory>>) {
  const { board, difficulty, currentWeek, week, requiredCar, configuration } = category
  const eligible = <T extends { car: CupSubmission['car'] }>(row: T | null): row is T => row !== null && (requiredCar === undefined || row.car === requiredCar)
  const eligibilityClause = requiredCar === undefined ? '' : ' AND c.car = @car'
  const eligibilityParameters = requiredCar === undefined ? [] : [{ name: '@car', value: requiredCar }]
  const leaderboardId = digest(JSON.stringify(['casual-cup', board, difficulty, ...(week === undefined ? [] : [week])]))
  const id = digest(JSON.stringify(['casual-cup-best', leaderboardId, userId]))
  const container = cosmosContainer(config, 'records')
  const item = container.item(id, leaderboardId)
  const safety = cosmosPublicContentSafety(config)
  const hiddenForViewer = async (rows: readonly CupRecord[]) => {
    const keys = [...new Set(rows.flatMap(row => row.creatorKey ? [row.creatorKey] : []))]
    const [blocks, suspended] = await Promise.all([safety.blocked(userId), safety.suspendedAmong(keys)])
    const blocked = new Set(blocks.map(creator => creator.key))
    return (row: CupRecord) => cupIdentityHidden(row, blocked, suspended)
  }
  const read = async () => {
    try {
      const row = (await withCosmosRetry(() => item.read<Omit<CupRecord, 'kind'> & { kind: string }>())).resource ?? null
      if (isRetiredCupScore(row)) return null
      if (row && (row.kind !== 'casual-cup-best' || row.id !== id || row.leaderboardId !== leaderboardId || !row._etag)) throw new Error('Invalid Cup record.')
      return row as CupRecord | null
    } catch (error) { if (isNotFoundError(error)) return null; throw error }
  }
  const readRankRecord = async (): Promise<CupRankRecord | null> => {
    const result = await withCosmosRetry(() => container.items.query<CupRankRecord>({
      query: `SELECT TOP 1 c.id, c.leaderboardId, c.kind, c._etag, c.car, c.timeMs FROM c WHERE c.id = @id AND (c.kind = @kind OR c.kind = @withdrawnKind)${eligibilityClause}`,
      parameters: [{ name: '@id', value: id }, { name: '@kind', value: 'casual-cup-best' },
        { name: '@withdrawnKind', value: WITHDRAWN_CUP_RANK }, ...eligibilityParameters],
    }, { partitionKey: leaderboardId, maxItemCount: 1 }).fetchAll())
    const row = result.resources[0]
    if (!row || row.kind === WITHDRAWN_CUP_RANK) return null
    if (row.kind !== 'casual-cup-best' || row.id !== id || row.leaderboardId !== leaderboardId || !row._etag ||
        !isCarId(row.car) || !Number.isSafeInteger(row.timeMs) || row.timeMs < 1 || row.timeMs > MAX_CUP_ROUNDS * 3_600_000) {
      throw new Error('Invalid Cup record.')
    }
    return row
  }
  const count = async (before?: number): Promise<number> => {
    const result = await withCosmosRetry(() => container.items.query<number>({
      query: `SELECT VALUE COUNT(1) FROM c WHERE c.kind = @kind${eligibilityClause}${before === undefined ? '' : ' AND c.timeMs < @time'}`,
      parameters: [{ name: '@kind', value: 'casual-cup-best' }, ...eligibilityParameters, ...(before === undefined ? [] : [{ name: '@time', value: before }])],
    }, { partitionKey: leaderboardId }).fetchAll())
    const total = result.resources[0]
    if (typeof total !== 'number' || !Number.isSafeInteger(total) || total < 0) throw new Error('Invalid Cup count.')
    return total
  }
  return { config, userId, now, board, difficulty, currentWeek, week, configuration, eligible, eligibilityClause, eligibilityParameters, leaderboardId, id, container, item, safety, hiddenForViewer, read, readRankRecord, count }
}
type CupStore = ReturnType<typeof createCupStore>

async function readRank(store: CupStore, origin: string | undefined) {
  const { eligible, readRankRecord, count } = store
  const mine = await readRankRecord()
  const rank = eligible(mine) ? (await count(mine.timeMs)) + 1 : null
  return response(HTTP_STATUS.ok, { ranking: CUP_RANKING, rank }, origin)
}

async function readLeaderGhost(store: CupStore, origin: string | undefined) {
  const { board, week, currentWeek, container, eligibilityClause, eligibilityParameters, leaderboardId, hiddenForViewer, configuration } = store
  if (board !== SOLO_WEEKLY_BOARD || week === undefined || week !== currentWeek) throw new HttpError(HTTP_STATUS.badRequest, 'Current Weekly Cup required.')
  if (isVerifiedCup(configuration?.snapshot)) return response(HTTP_STATUS.ok, { leader: null }, origin)
  const top = await withCosmosRetry(() => container.items.query<CupRecord>({
    query: `SELECT TOP 1 c.id, c.kind, c.name, c.creatorKey, c.moderated, c.timeMs, c.ghosts FROM c WHERE c.kind = @kind${eligibilityClause} ORDER BY c.timeMs ASC`,
    parameters: [{ name: '@kind', value: 'casual-cup-best' }, ...eligibilityParameters],
  }, { partitionKey: leaderboardId, maxItemCount: 1 }).fetchAll())
  const row = top.resources[0]
  if (row?.ghosts && (await hiddenForViewer([row]))(row)) return response(HTTP_STATUS.ok, { leader: null }, origin)
  const leader = row?.ghosts ? decodeWeeklyLeaderGhost({ name: row.name, timeMs: row.timeMs, rounds: row.ghosts }, week, cupConfigurationResolver(configuration)) : null
  if (row?.ghosts && (!leader || !matchesRemoteCupGhostRevisions(leader.rounds))) throw new Error('Invalid stored leader replay.')
  return response(HTTP_STATUS.ok, { leader }, origin)
}

async function readVerifiedGhostRound(store: CupStore, query: HttpRequest['query'], origin: string | undefined) {
  const { board, week, currentWeek, configuration, config, userId } = store
  const rawRound = query.get('round')
  const roundIndex = Number(rawRound)
  const expectedProjectionId = query.get('projection')
  if (board !== SOLO_WEEKLY_BOARD || week === undefined || week !== currentWeek || !configuration ||
      rawRound === null || String(roundIndex) !== rawRound)
    throw new HttpError(HTTP_STATUS.badRequest, 'Current verified Cup round required.')
  const leader = await readVerifiedLeaderGhost(config, { viewer: userId, configuration, roundIndex,
    ...(expectedProjectionId !== null ? { expectedProjectionId } : {}) })
  return response(HTTP_STATUS.ok, { leader }, origin)
}

async function reportOrBlock(store: CupStore, body: Record<string, unknown>, origin: string | undefined) {
  const { id, container, leaderboardId, safety, userId, now } = store
  if (body.action !== 'report' && body.action !== 'block') return undefined
  if (!isDigest(body.entryId) || body.entryId === id || !isDigest(body.revision)) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid Cup entry.')
  const target = await readCupContent(container, leaderboardId, body.entryId)
  if (!target || target.moderated || cupRevision(target) !== body.revision) throw new HttpError(HTTP_STATUS.conflict, 'This Cup entry changed. Refresh the leaderboard.')
  const creatorKey = target.creatorKey ?? legacyCupCreator(target)
  if (body.action === 'block') await safety.setBlock(userId, { key: creatorKey, name: target.name })
  else await safety.report(userId, target.id, creatorKey, {
    ...reportSubmission({ kind: body.kind, reason: body.reason, revision: body.revision }, 'cup-entry'),
    cupBoardId: leaderboardId, ...(target.creatorKey ? {} : { cupLegacy: true }),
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

async function claimCupReward(store: CupStore) {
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
  if (body.policyVersion !== COMMUNITY_POLICY_VERSION) throw new HttpError(HTTP_STATUS.conflict, 'Accept the current community rules in the latest Track Forge before publishing.')
  return { run, name }
}

async function publishCup(store: CupStore, body: Record<string, unknown>) {
  const { board, difficulty, userId, safety, week, currentWeek, config, id, leaderboardId, now, configuration } = store
  requireLegacyCupPublication(configuration)
  const { run, name } = readPublicationRun(store, body)
  const creatorKey = creatorSafetyKey(userId)
  if (await safety.suspended(creatorKey)) throw new HttpError(HTTP_STATUS.forbidden, 'Public publishing is suspended.')
  if (run.week !== week) throw new HttpError(HTTP_STATUS.badRequest, 'Cup week does not match.')
  if (isWeeklyCupBoard(board) && week !== currentWeek) throw new HttpError(HTTP_STATUS.conflict, 'This weekly Cup has ended.')
  const ghosts = body.ghosts === undefined ? undefined : decodeWeeklySubmissionGhosts(body.ghosts, run, cupConfigurationResolver(configuration))
  if (body.ghosts !== undefined && (!ghosts || !matchesRemoteCupGhostRevisions(ghosts))) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid Weekly Cup ghost recordings.')
  if (configuration?.source === 'published' && (board !== SOLO_WEEKLY_BOARD || !ghosts))
    throw new HttpError(HTTP_STATUS.badRequest, 'Published Cups require complete solo ghost recordings.')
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

async function listLeaderboard(store: CupStore, origin: string | undefined, weeklyReward?: string) {
  const { container, eligibilityClause, eligibilityParameters, leaderboardId, read, eligible, count, hiddenForViewer, config, userId, id } = store
  const [top, mine] = await Promise.all([
    container.items.query<CupRecord>({
      query: `SELECT TOP 25 ${projection} FROM c WHERE c.kind = @kind${eligibilityClause} ORDER BY c.timeMs ASC`,
      parameters: [{ name: '@kind', value: 'casual-cup-best' }, ...eligibilityParameters],
    }, { partitionKey: leaderboardId, maxItemCount: 25 }).fetchAll(),
    read().then(row => eligible(row) ? row : null),
  ])
  const [totalPlayers, faster] = await Promise.all([count(), mine ? count(mine.timeMs) : Promise.resolve(null)])
  const personalRank = faster === null ? null : faster + 1
  let nearby: CupRecord[] = []
  if (mine && personalRank !== null && personalRank > 3) {
    const adjacent = (fasterSide: boolean) => withCosmosRetry(() => container.items.query<CupRecord>({
      query: 'SELECT TOP 2 ' + projection + ' FROM c WHERE c.kind = @kind' + eligibilityClause + ' AND c.timeMs ' +
        (fasterSide ? '<' : '>') + ' @time ORDER BY c.timeMs ' + (fasterSide ? 'DESC' : 'ASC'),
      parameters: [{ name: '@kind', value: 'casual-cup-best' }, ...eligibilityParameters, { name: '@time', value: mine.timeMs }],
    }, { partitionKey: leaderboardId, maxItemCount: 2 }).fetchAll())
    const [before, after] = await Promise.all([adjacent(true), adjacent(false)])
    nearby = [...before.resources.reverse(), ...after.resources]
  }
  const visibleRows = [...top.resources, ...nearby, ...(mine ? [mine] : [])]
  const hidden = await hiddenForViewer(visibleRows)
  const avatars = await cupLeaderboardAvatars(config, visibleRows.filter(row => !hidden(row)), leaderboardId, userId)
  const publicEntry = (row: CupRecord) => entry(row, id, hidden(row), avatars.get(row.id))
  const ranks = new Map<number, Promise<number>>()
  for (const row of nearby) if (!ranks.has(row.timeMs)) ranks.set(row.timeMs, count(row.timeMs))
  const neighbors = await Promise.all(nearby.map(async row => {
    const rank = ranks.get(row.timeMs)
    if (!rank) throw new Error('Missing leaderboard rank.')
    return { ...publicEntry(row), rank: (await rank) + 1 }
  }))
  return response(HTTP_STATUS.ok, { ranking: CUP_RANKING, entries: top.resources.map(publicEntry), personalBest: mine ? publicEntry(mine) : null,
    personalRank, totalPlayers, neighbors, ...(weeklyReward ? { weeklyReward } : {}) }, origin)
}

type CupMutation =
  | { response: ReturnType<typeof response> }
  | { action: 'withdraw' }
  | { action: 'publish'; cupXp?: number }
  | { action: 'claim-reward'; weeklyReward: string }

async function processCupPost(store: CupStore, request: HttpRequest, origin: string | undefined): Promise<CupMutation> {
  const body = await readBody(request, store.board === SOLO_WEEKLY_BOARD ? MAX_WEEKLY_GHOST_JSON + 16384 : 16384)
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

async function serveCupRequest(store: CupStore, request: HttpRequest, origin: string | undefined) {
  if (request.method === 'GET') {
    const mode = request.query.get('response')
    if (mode === 'rank') return readRank(store, origin)
    if (mode === 'leader-ghost') return readLeaderGhost(store, origin)
    if (mode === 'verified-leader-ghost') return readVerifiedGhostRound(store, request.query, origin)
    return listLeaderboard(store, origin)
  }
  const mutation = await processCupPost(store, request, origin)
  if ('response' in mutation) return mutation.response
  const weeklyReward = 'weeklyReward' in mutation ? mutation.weeklyReward : undefined
  const cupXp = 'cupXp' in mutation ? mutation.cupXp : undefined
  // New clients can acknowledge a durable mutation independently of leaderboard preview queries.
  if (request.query.get('response') === 'ack') {
    return response(HTTP_STATUS.ok, { accepted: true, action: mutation.action, ...(weeklyReward ? { weeklyReward } : {}), ...(cupXp === undefined ? {} : { cupXp }) }, origin)
  }
  return listLeaderboard(store, origin, weeklyReward)
}

export async function cupLeaderboardHandler(request: HttpRequest, context: InvocationContext) {
  let origin: string | undefined
  try {
    origin = allowedOrigin(request)
    if (request.method === 'OPTIONS') return response(HTTP_STATUS.noContent, undefined, origin)
    if (process.env.TRACKFORGE_ENABLED !== 'true') return response(HTTP_STATUS.serviceUnavailable, { error: 'Cloud service temporarily unavailable.' }, origin)
    if (request.method !== 'GET' && request.method !== 'POST') throw new HttpError(HTTP_STATUS.methodNotAllowed, 'Method not allowed.')
    const config = getConfig()
    const userId = await gameUser(request, config.googleClientId)
    const now = Date.now()
    const category = await readCupCategory(config, request.query, now)
    // Until the dedicated board adapter is integrated, never read or mutate
    // legacy records for a selected new-epoch Cup.
    if (category.week !== undefined) requireLegacyCupCompetition(category.week)
    const store = createCupStore(config, userId, now, category)
    return await serveCupRequest(store, request, origin)
  } catch (error) {
    if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
    logBackendException(context, 'Cup leaderboard unavailable', error)
    return response(HTTP_STATUS.serviceUnavailable, { error: 'Cup leaderboard unavailable.' }, origin)
  }
}
registerHttp('trackForgeCupLeaderboard', {
  methods: ['GET', 'POST', 'OPTIONS'], authLevel: 'anonymous', route: 'trackforge/cup-leaderboard', handler: cupLeaderboardHandler,
})

import { decodeWeeklySubmissionGhosts, decodeWeeklyLeaderGhost, MAX_WEEKLY_GHOST_JSON, type WeeklyRoundGhost } from '../../../src/domain/race/weeklyCupGhost.js'
import { app, type HttpRequest, type InvocationContext } from '@azure/functions'
import { gameUser } from './auth.js'
import { getConfig } from './config.js'
import { allowedOrigin, HttpError, readBody, response } from './http.js'
import { cosmosContainer } from './cloudCosmos.js'
import { isConflictError, isNotFoundError, isPreconditionFailedError, withCosmosRetry } from './cosmosErrors.js'
import { COMMUNITY_POLICY_VERSION } from '../../../src/domain/community/publicContentPolicy.js'
import { cosmosPublicContentSafety, creatorSafetyKey, reportSubmission } from './publicContentSafety.js'
import { cupIdentityHidden, cupRevision, legacyCupCreator, readCupContent, type CupContent } from './cupContentSafety.js'
import { digest, isDigest } from './trackBackup.js'
import { cupPlayerName } from './playerNames.js'
import { registerPodiumCandidate, settlePodium, WITHDRAWN_CUP_RANK } from './cupPodium.js'
import { CUP_RANKING, cupScore, decodeCupSubmission, isCupBoard, isCupDifficulty, validCupName, isWeeklyCupId, weeklyCupId, weeklyCup, PODIUM_CUP_START, SOLO_WEEKLY_BOARD, SOLO_CUP_DIFFICULTY, isWeeklyCupBoard, type CupSubmission, type CupBoardEntry } from '../../../src/domain/race/cupLeaderboard.js'
import { isCarId } from '../../../src/domain/carId.js'
import { cupLeaderboardAvatars } from './cupLeaderboardAvatars.js'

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
function readCupCategory(query: HttpRequest['query'], now: number) {
  const board = query.get('board')
  const difficulty = query.get('difficulty')
  if (!isCupBoard(board) || !isCupDifficulty(difficulty)) throw new HttpError(400, 'Invalid Cup category.')
  if (board === SOLO_WEEKLY_BOARD && difficulty !== SOLO_CUP_DIFFICULTY) throw new HttpError(400, 'Weekly World Cup has no difficulty categories.')
  const currentWeek = weeklyCupId(now)
  const rawWeek = query.get('week')
  const week = rawWeek === null ? undefined : Number(rawWeek)
  if (isWeeklyCupBoard(board) ? (!isWeeklyCupId(week) || week > currentWeek || String(week) !== rawWeek) : rawWeek !== null)
    throw new HttpError(400, 'Invalid Cup week.')
  const requiredCar = board === SOLO_WEEKLY_BOARD && week !== undefined ? weeklyCup(week).car : undefined
  return { board, difficulty, currentWeek, week, requiredCar }
}

export async function cupLeaderboardHandler(request: HttpRequest, context: InvocationContext) {
  let origin: string | undefined
  try {
    origin = allowedOrigin(request)
    if (request.method === 'OPTIONS') return response(204, undefined, origin)
    if (process.env.TRACKFORGE_ENABLED !== 'true') return response(503, { error: 'Cloud service temporarily unavailable.' }, origin)
    if (request.method !== 'GET' && request.method !== 'POST') throw new HttpError(405, 'Method not allowed.')
    const config = getConfig()
    const userId = await gameUser(request, config.googleClientId)
    const now = Date.now()
    const { board, difficulty, currentWeek, week, requiredCar } = readCupCategory(request.query, now)
    const eligible = <T extends { car: CupSubmission['car'] }>(row: T | null): row is T => row !== null && (requiredCar === undefined || row.car === requiredCar)
    const eligibilityClause = requiredCar === undefined ? '' : ' AND c.car = @car'
    const eligibilityParameters = requiredCar === undefined ? [] : [{ name: '@car', value: requiredCar }]
    const leaderboardId = digest(JSON.stringify(['casual-cup', board, difficulty, ...(week === undefined ? [] : [week])]))
    const acknowledgementRequested = request.method === 'POST' && request.query.get('response') === 'ack'
    let weeklyReward: string | undefined
    let mutationAction: 'publish' | 'withdraw' | 'claim-reward' | undefined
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
        if (row?.kind === WITHDRAWN_CUP_RANK) return null
        if (row && (row.kind !== 'casual-cup-best' || row.id !== id || row.leaderboardId !== leaderboardId || !row._etag)) throw new Error('Invalid Cup record.')
        return row as CupRecord | null
      } catch (error) { if (isNotFoundError(error)) return null; throw error }
    }
    const readRankRecord = async (): Promise<CupRankRecord | null> => {
      const result = await withCosmosRetry(() => container.items.query<CupRankRecord>({
        query: 'SELECT TOP 1 c.id, c.leaderboardId, c.kind, c._etag, c.car, c.timeMs FROM c WHERE c.id = @id AND (c.kind = @kind OR c.kind = @withdrawnKind)' + eligibilityClause,
        parameters: [{ name: '@id', value: id }, { name: '@kind', value: 'casual-cup-best' },
          { name: '@withdrawnKind', value: WITHDRAWN_CUP_RANK }, ...eligibilityParameters],
      }, { partitionKey: leaderboardId, maxItemCount: 1 }).fetchAll())
      const row = result.resources[0]
      if (!row || row.kind === WITHDRAWN_CUP_RANK) return null
      if (row.kind !== 'casual-cup-best' || row.id !== id || row.leaderboardId !== leaderboardId || !row._etag ||
          !isCarId(row.car) || !Number.isSafeInteger(row.timeMs) || row.timeMs < 1 || row.timeMs > 4 * 3_600_000) {
        throw new Error('Invalid Cup record.')
      }
      return row
    }
    const count = async (before?: number): Promise<number> => {
      const result = await withCosmosRetry(() => container.items.query<number>({
        query: 'SELECT VALUE COUNT(1) FROM c WHERE c.kind = @kind' + eligibilityClause + (before === undefined ? '' : ' AND c.timeMs < @time'),
        parameters: [{ name: '@kind', value: 'casual-cup-best' }, ...eligibilityParameters, ...(before === undefined ? [] : [{ name: '@time', value: before }])],
      }, { partitionKey: leaderboardId }).fetchAll())
      const total = result.resources[0]
      if (typeof total !== 'number' || !Number.isSafeInteger(total) || total < 0) throw new Error('Invalid Cup count.')
      return total
    }
    const readRank = async () => {
      const mine = await readRankRecord()
      const rank = eligible(mine) ? (await count(mine.timeMs)) + 1 : null
      return response(200, { ranking: CUP_RANKING, rank }, origin)
    }
    const readLeaderGhost = async () => {
      if (board !== SOLO_WEEKLY_BOARD || week === undefined || week !== currentWeek) throw new HttpError(400, 'Current Weekly Cup required.')
      const top = await withCosmosRetry(() => container.items.query<CupRecord>({
        query: 'SELECT TOP 1 c.id, c.kind, c.name, c.creatorKey, c.moderated, c.timeMs, c.ghosts FROM c WHERE c.kind = @kind' + eligibilityClause + ' ORDER BY c.timeMs ASC',
        parameters: [{ name: '@kind', value: 'casual-cup-best' }, ...eligibilityParameters],
      }, { partitionKey: leaderboardId, maxItemCount: 1 }).fetchAll())
      const row = top.resources[0]
      if (row?.ghosts && (await hiddenForViewer([row]))(row)) return response(200, { leader: null }, origin)
      const leader = row?.ghosts ? decodeWeeklyLeaderGhost({ name: row.name, timeMs: row.timeMs, rounds: row.ghosts }, week) : null
      if (row?.ghosts && !leader) throw new Error('Invalid stored leader replay.')
      return response(200, { leader }, origin)
    }
    const reportOrBlock = async (body: Record<string, unknown>) => {
      if (body.action !== 'report' && body.action !== 'block') return undefined
      if (!isDigest(body.entryId) || body.entryId === id || !isDigest(body.revision)) throw new HttpError(400, 'Invalid Cup entry.')
      const target = await readCupContent(container, leaderboardId, body.entryId)
      if (!target || target.moderated || cupRevision(target) !== body.revision) throw new HttpError(409, 'This Cup entry changed. Refresh the leaderboard.')
      const creatorKey = target.creatorKey ?? legacyCupCreator(target)
      if (body.action === 'block') await safety.setBlock(userId, { key: creatorKey, name: target.name })
      else await safety.report(userId, target.id, creatorKey, {
        ...reportSubmission({ kind: body.kind, reason: body.reason, revision: body.revision }, 'cup-entry'),
        cupBoardId: leaderboardId, ...(target.creatorKey ? {} : { cupLegacy: true }),
      }, now)
      return response(204, undefined, origin)
    }
    const withdrawCup = async () => {
      mutationAction = 'withdraw'
      if (board === SOLO_WEEKLY_BOARD && week !== undefined && week >= PODIUM_CUP_START && week < currentWeek) {
        const previous = await read()
        if (previous) {
          await settlePodium(config, userId, week, difficulty, now)
          await item.replace({ id, leaderboardId, kind: WITHDRAWN_CUP_RANK, car: previous.car, timeMs: previous.timeMs },
            { accessCondition: { type: 'IfMatch', condition: previous._etag ?? '' } })
        }
        return
      }
      try {
        const previous = await read()
        if (previous) await item.delete({ accessCondition: { type: 'IfMatch', condition: previous._etag ?? '' } })
      } catch (error) { if (!isNotFoundError(error)) throw error }
    }
    const claimCupReward = async () => {
      mutationAction = 'claim-reward'
      if (week === undefined) throw new HttpError(409, 'Weekly Cup required.')
      if (week === currentWeek) throw new HttpError(409, 'Weekly Cup reward unlocks after the season ends.')
      if (board !== SOLO_WEEKLY_BOARD || week < PODIUM_CUP_START) throw new HttpError(409, 'Participation and legacy AI rewards have been retired.')
      weeklyReward = (await settlePodium(config, userId, week, difficulty, now)) ?? undefined
      if (!weeklyReward) throw new HttpError(409, 'Publish a valid Weekly Cup finish to earn a racer card.')
    }
    const saveCupCandidate = async (candidate: CupRecord) => {
      let saved = false
      for (let attempt = 0; attempt < 4; attempt++) {
        const previous = await read()
        if (isWeeklyCupBoard(board) && week !== weeklyCupId(Date.now())) throw new HttpError(409, 'This weekly Cup has ended.')
        if (eligible(previous) && (previous.timeMs < candidate.timeMs || (previous.timeMs === candidate.timeMs && (previous.ghosts || !candidate.ghosts)))) {
          saved = true
          break
        }
        try {
          if (previous) {
            const updated = previous.moderated && previous.name === candidate.name ? { ...candidate, moderated: true } : candidate
            if (!previous._etag) throw new Error('Cup record missing ETag.')
            await item.replace(updated, { accessCondition: { type: 'IfMatch', condition: previous._etag } })
          } else await container.items.create(candidate)
          saved = true
          break
        } catch (error) {
          if (!isConflictError(error) && !isPreconditionFailedError(error) && !isNotFoundError(error)) throw error
        }
      }
      if (!saved) throw new HttpError(409, 'Cup result changed. Retry publication.')
    }
    const publishCup = async (body: Record<string, unknown>) => {
      const run = decodeCupSubmission(body.run)
      const name = body.name
      if (body.action !== 'publish' || !run || run.board !== board || run.difficulty !== difficulty || !validCupName(name)) throw new HttpError(400, 'Invalid Cup result.')
      if (body.policyVersion !== COMMUNITY_POLICY_VERSION) throw new HttpError(409, 'Accept the current community rules in the latest Track Forge before publishing.')
      const creatorKey = creatorSafetyKey(userId)
      if (await safety.suspended(creatorKey)) throw new HttpError(403, 'Public publishing is suspended.')
      if (run.week !== week) throw new HttpError(400, 'Cup week does not match.')
      if (isWeeklyCupBoard(board) && week !== currentWeek) throw new HttpError(409, 'This weekly Cup has ended.')
      const ghosts = body.ghosts === undefined ? undefined : decodeWeeklySubmissionGhosts(body.ghosts, run)
      if (body.ghosts !== undefined && !ghosts) throw new HttpError(400, 'Invalid Weekly Cup ghost recordings.')
      // Register discovery before publishing so a successful result cannot lose its settlement path.
      if (board === SOLO_WEEKLY_BOARD && week !== undefined && week >= PODIUM_CUP_START) await registerPodiumCandidate(config, userId, week, difficulty)
      const registeredName = await cupPlayerName(config, userId, name)
      const candidate: CupRecord = { id, leaderboardId, userId, kind: 'casual-cup-best', creatorKey, name: registeredName, car: run.car, ...cupScore(run), ...(ghosts ? { ghosts } : {}) }
      await saveCupCandidate(candidate)
      mutationAction = 'publish'
      // Eligibility is durable; cosmetics unlock after rollover through reward reconciliation.
    }
    const listLeaderboard = async () => {
      const [top, mine] = await Promise.all([
        container.items.query<CupRecord>({
          query: 'SELECT TOP 25 ' + projection + ' FROM c WHERE c.kind = @kind' + eligibilityClause + ' ORDER BY c.timeMs ASC',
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
      return response(200, { ranking: CUP_RANKING, entries: top.resources.map(publicEntry), personalBest: mine ? publicEntry(mine) : null,
        personalRank, totalPlayers, neighbors, ...(weeklyReward ? { weeklyReward } : {}) }, origin)
    }
    const readSpecialResponse = async () => {
      if (request.method !== 'GET') return undefined
      const mode = request.query.get('response')
      if (mode === 'rank') return readRank()
      if (mode === 'leader-ghost') return readLeaderGhost()
      return undefined
    }
    const processPost = async () => {
      if (request.method !== 'POST') return undefined
      const body = await readBody(request, board === SOLO_WEEKLY_BOARD ? MAX_WEEKLY_GHOST_JSON + 16384 : 16384)
      const moderationResponse = await reportOrBlock(body)
      if (moderationResponse) return moderationResponse
      if (body.action === 'withdraw') await withdrawCup()
      else if (body.action === 'claim-reward') await claimCupReward()
      else await publishCup(body)
      return undefined
    }
    const readResponse = await readSpecialResponse()
    if (readResponse) return readResponse
    const mutationResponse = await processPost()
    if (mutationResponse) return mutationResponse
    // New clients can acknowledge a durable mutation without coupling success to
    // the independent leaderboard preview queries below. The combined response
    // remains the default for older clients.
    if (acknowledgementRequested && mutationAction) {
      return response(200, { accepted: true, action: mutationAction, ...(weeklyReward ? { weeklyReward } : {}) }, origin)
    }
    return await listLeaderboard()
  } catch (error) {
    if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
    context.error('Cup leaderboard unavailable', error instanceof Error ? error.name : 'Unknown error')
    return response(503, { error: 'Cup leaderboard unavailable.' }, origin)
  }
}
app.http('trackForgeCupLeaderboard', {
  methods: ['GET', 'POST', 'OPTIONS'], authLevel: 'anonymous', route: 'trackforge/cup-leaderboard', handler: cupLeaderboardHandler,
})

import { decodeWeeklySubmissionGhosts, decodeWeeklyLeaderGhost, MAX_WEEKLY_GHOST_JSON, type WeeklyRoundGhost } from '../../../src/domain/race/weeklyCupGhost.js'
import { app, type HttpRequest, type InvocationContext } from '@azure/functions'
import { gameUser } from './auth.js'
import { getConfig } from './config.js'
import { allowedOrigin, HttpError, readBody, response } from './http.js'
import { cosmosContainer } from './cloudCosmos.js'
import { isConflictError, isNotFoundError, isPreconditionFailedError, withCosmosRetry } from './cosmosErrors.js'
import { digest } from './trackBackup.js'
import { cupPlayerName } from './playerNames.js'
import { registerPodiumCandidate, settlePodium, WITHDRAWN_CUP_RANK } from './cupPodium.js'
import { CUP_RANKING, cupScore, decodeCupSubmission, isCupBoard, isCupDifficulty, validCupName, isWeeklyCupId, weeklyCupId, weeklyCup, PODIUM_CUP_START, SOLO_WEEKLY_BOARD, SOLO_CUP_DIFFICULTY, isWeeklyCupBoard, type CupSubmission, type CupBoardEntry } from '../../../src/domain/race/cupLeaderboard.js'

interface CupRecord {
  id: string
  leaderboardId: string
  kind: 'casual-cup-best'
  name: string
  car: CupSubmission['car']
  points: number
  timeMs: number
  rankKey: number
  ghosts?: readonly WeeklyRoundGhost[]
  _etag?: string
}
function entry(row: CupRecord, id: string): CupBoardEntry {
  return { name: row.name, car: row.car, points: row.points, timeMs: row.timeMs, mine: row.id === id }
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
    const board = request.query.get('board')
    const difficulty = request.query.get('difficulty')
    if (!isCupBoard(board) || !isCupDifficulty(difficulty)) throw new HttpError(400, 'Invalid Cup category.')
    if (board === SOLO_WEEKLY_BOARD && difficulty !== SOLO_CUP_DIFFICULTY) throw new HttpError(400, 'Weekly World Cup has no difficulty categories.')
    const now = Date.now()
    const currentWeek = weeklyCupId(now)
    const rawWeek = request.query.get('week')
    const week = rawWeek === null ? undefined : Number(rawWeek)
    if (isWeeklyCupBoard(board) ? (!isWeeklyCupId(week) || week > currentWeek || String(week) !== rawWeek) : rawWeek !== null)
      throw new HttpError(400, 'Invalid Cup week.')
    const requiredCar = board === SOLO_WEEKLY_BOARD && week !== undefined ? weeklyCup(week).car : undefined
    const eligible = (row: CupRecord | null): row is CupRecord => row !== null && (requiredCar === undefined || row.car === requiredCar)
    const eligibilityClause = requiredCar === undefined ? '' : ' AND c.car = @car'
    const eligibilityParameters = requiredCar === undefined ? [] : [{ name: '@car', value: requiredCar }]
    const leaderboardId = digest(JSON.stringify(['casual-cup', board, difficulty, ...(week === undefined ? [] : [week])]))
    const acknowledgementRequested = request.method === 'POST' && request.query.get('response') === 'ack'
    let weeklyReward: string | undefined
    let mutationAction: 'publish' | 'withdraw' | 'claim-reward' | undefined
    const id = digest(JSON.stringify(['casual-cup-best', leaderboardId, userId]))
    const container = cosmosContainer(config, 'records')
    const item = container.item(id, leaderboardId)
    const read = async () => {
      try {
        const row = (await withCosmosRetry(() => item.read<Omit<CupRecord, 'kind'> & { kind: string }>())).resource ?? null
        if (row?.kind === WITHDRAWN_CUP_RANK) return null
        if (row && (row.kind !== 'casual-cup-best' || row.id !== id || row.leaderboardId !== leaderboardId || !row._etag)) throw new Error('Invalid Cup record.')
        return row as CupRecord | null
      } catch (error) { if (isNotFoundError(error)) return null; throw error }
    }
    if (request.method === 'GET' && request.query.get('response') === 'leader-ghost') {
      if (board !== SOLO_WEEKLY_BOARD || week === undefined || week !== currentWeek) throw new HttpError(400, 'Current Weekly Cup required.')
      const top = await withCosmosRetry(() => container.items.query<CupRecord>({
        query: 'SELECT TOP 1 c.name, c.timeMs, c.ghosts FROM c WHERE c.kind = @kind' + eligibilityClause + ' ORDER BY c.timeMs ASC',
        parameters: [{ name: '@kind', value: 'casual-cup-best' }, ...eligibilityParameters],
      }, { partitionKey: leaderboardId, maxItemCount: 1 }).fetchAll())
      const row = top.resources[0]
      const leader = row?.ghosts ? decodeWeeklyLeaderGhost({ name: row.name, timeMs: row.timeMs, rounds: row.ghosts }, week) : null
      if (row?.ghosts && !leader) throw new Error('Invalid stored leader replay.')
      return response(200, { leader }, origin)
    }
    if (request.method === 'POST') {
      const body = await readBody(request, board === SOLO_WEEKLY_BOARD ? MAX_WEEKLY_GHOST_JSON + 16384 : 16384)
      if (body.action === 'withdraw') {
        mutationAction = 'withdraw'
        if (board === SOLO_WEEKLY_BOARD && week !== undefined && week >= PODIUM_CUP_START && week < currentWeek) {
          const previous = await read()
          if (previous) {
            await settlePodium(config, userId, week, difficulty, now)
            await item.replace({ id, leaderboardId, kind: WITHDRAWN_CUP_RANK, car: previous.car, timeMs: previous.timeMs },
              { accessCondition: { type: 'IfMatch', condition: previous._etag ?? '' } })
          }
        } else {
          try {
            const previous = await read()
            if (previous) await item.delete({ accessCondition: { type: 'IfMatch', condition: previous._etag ?? '' } })
          } catch (error) { if (!isNotFoundError(error)) throw error }
        }
      } else if (body.action === 'claim-reward') {
        mutationAction = 'claim-reward'
        if (week === undefined) throw new HttpError(409, 'Weekly Cup required.')
        if (week === currentWeek) throw new HttpError(409, 'Weekly Cup reward unlocks after the season ends.')
        if (board !== SOLO_WEEKLY_BOARD || week < PODIUM_CUP_START) throw new HttpError(409, 'Participation and legacy AI rewards have been retired.')
        weeklyReward = (await settlePodium(config, userId, week, difficulty, now)) ?? undefined
        if (!weeklyReward) throw new HttpError(409, 'Publish a valid Weekly Cup finish to earn a racer card.')
      } else {
        const run = decodeCupSubmission(body.run)
        const name = body.name
        if (body.action !== 'publish' || !run || run.board !== board || run.difficulty !== difficulty || !validCupName(name)) throw new HttpError(400, 'Invalid Cup result.')
        if (run.week !== week) throw new HttpError(400, 'Cup week does not match.')
        if (isWeeklyCupBoard(board) && week !== currentWeek) throw new HttpError(409, 'This weekly Cup has ended.')
        const ghosts = body.ghosts === undefined ? undefined : decodeWeeklySubmissionGhosts(body.ghosts, run)
        if (body.ghosts !== undefined && !ghosts) throw new HttpError(400, 'Invalid Weekly Cup ghost recordings.')
        // Register discovery before publishing so a successful result cannot lose its settlement path.
        if (board === SOLO_WEEKLY_BOARD && week !== undefined && week >= PODIUM_CUP_START) await registerPodiumCandidate(config, userId, week, difficulty)
        const registeredName = await cupPlayerName(config, userId, name)
        const candidate: CupRecord = { id, leaderboardId, kind: 'casual-cup-best', name: registeredName, car: run.car, ...cupScore(run), ...(ghosts ? { ghosts } : {}) }
        let saved = false
        for (let attempt = 0; attempt < 4; attempt++) {
          const previous = await read()
          if (isWeeklyCupBoard(board) && week !== weeklyCupId(Date.now())) throw new HttpError(409, 'This weekly Cup has ended.')
          if (eligible(previous) && (previous.timeMs < candidate.timeMs || (previous.timeMs === candidate.timeMs && (previous.ghosts || !candidate.ghosts)))) { saved = true; break }
          try {
            if (previous) {
              if (!previous._etag) throw new Error('Cup record missing ETag.')
              await item.replace(candidate, { accessCondition: { type: 'IfMatch', condition: previous._etag } })
            } else await container.items.create(candidate)
            saved = true
            break
          } catch (error) {
            if (!isConflictError(error) && !isPreconditionFailedError(error) && !isNotFoundError(error)) throw error
          }
        }
        if (!saved) throw new HttpError(409, 'Cup result changed. Retry publication.')
        mutationAction = 'publish'
        // Eligibility is durable, but cosmetics unlock only after rollover via reward reconciliation.
        // Legacy claim requests remain supported for closed seasons.
      }
    }
    // New clients can acknowledge a durable mutation without coupling success to
    // the independent leaderboard preview queries below. The combined response
    // remains the default for older clients.
    if (acknowledgementRequested && mutationAction) {
      return response(200, { accepted: true, action: mutationAction, ...(weeklyReward ? { weeklyReward } : {}) }, origin)
    }
    const [top, mine] = await Promise.all([
      container.items.query<CupRecord>({
        query: 'SELECT TOP 25 c.id, c.name, c.car, c.points, c.timeMs FROM c WHERE c.kind = @kind' + eligibilityClause + ' ORDER BY c.timeMs ASC',
        parameters: [{ name: '@kind', value: 'casual-cup-best' }, ...eligibilityParameters],
      }, { partitionKey: leaderboardId, maxItemCount: 25 }).fetchAll(),
      read().then(row => eligible(row) ? row : null),
    ])
    const count = async (before?: number): Promise<number> => {
      const result = await withCosmosRetry(() => container.items.query<number>({
        query: 'SELECT VALUE COUNT(1) FROM c WHERE c.kind = @kind' + eligibilityClause + (before === undefined ? '' : ' AND c.timeMs < @time'),
        parameters: [{ name: '@kind', value: 'casual-cup-best' }, ...eligibilityParameters, ...(before === undefined ? [] : [{ name: '@time', value: before }])],
      }, { partitionKey: leaderboardId }).fetchAll())
      const total = result.resources[0]
      if (typeof total !== 'number' || !Number.isSafeInteger(total) || total < 0) throw new Error('Invalid Cup count.')
      return total
    }
    const [totalPlayers, faster] = await Promise.all([count(), mine ? count(mine.timeMs) : Promise.resolve(null)])
    const personalRank = faster === null ? null : faster + 1
    const neighbors: (CupBoardEntry & { rank: number })[] = []
    if (mine && personalRank !== null && personalRank > 3) {
      const adjacent = (fasterSide: boolean) => withCosmosRetry(() => container.items.query<CupRecord>({
        query: 'SELECT TOP 2 c.id, c.name, c.car, c.points, c.timeMs FROM c WHERE c.kind = @kind' + eligibilityClause + ' AND c.timeMs ' +
          (fasterSide ? '<' : '>') + ' @time ORDER BY c.timeMs ' + (fasterSide ? 'DESC' : 'ASC'),
        parameters: [{ name: '@kind', value: 'casual-cup-best' }, ...eligibilityParameters, { name: '@time', value: mine.timeMs }],
      }, { partitionKey: leaderboardId, maxItemCount: 2 }).fetchAll())
      const [before, after] = await Promise.all([adjacent(true), adjacent(false)])
      const nearby = [...before.resources.reverse(), ...after.resources]
      const ranks = new Map<number, Promise<number>>()
      for (const row of nearby) {
        if (!ranks.has(row.timeMs)) ranks.set(row.timeMs, count(row.timeMs))
      }
      neighbors.push(...await Promise.all(nearby.map(async row => ({
        ...entry(row, id), rank: (await ranks.get(row.timeMs)!) + 1,
      }))))
    }
    return response(200, { ranking: CUP_RANKING, entries: top.resources.map(row => entry(row, id)), personalBest: mine ? entry(mine, id) : null,
      personalRank, totalPlayers, neighbors, ...(weeklyReward ? { weeklyReward } : {}) }, origin)
  } catch (error) {
    if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
    context.error('Cup leaderboard unavailable', error instanceof Error ? error.name : 'Unknown error')
    return response(503, { error: 'Cup leaderboard unavailable.' }, origin)
  }
}
app.http('trackForgeCupLeaderboard', {
  methods: ['GET', 'POST', 'OPTIONS'], authLevel: 'anonymous', route: 'trackforge/cup-leaderboard', handler: cupLeaderboardHandler,
})

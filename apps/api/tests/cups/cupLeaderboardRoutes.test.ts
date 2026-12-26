import { retireOfficialCupAttempt } from '../../src/cups/cupOrderedAttemptRetirement.js'
import { VERIFIED_CUP_SCORING } from '../../../../src/domain/race/weeklyCupConfiguration.js'
import { cupCourseRaceRevision } from '../../../../src/domain/race/remoteCupCourse.js'
import { requireFixture } from '../../../../tests/fixtures/requireFixture.js'
import { afterEach, expect, it, vi } from 'vitest'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { cupLeaderboardHandler } from '../../src/cups/cupLeaderboardRoutes.js'
import { cosmosContainer } from '../../src/infrastructure/cloudCosmos.js'
import { getConfig } from '../../src/infrastructure/config.js'
import { admitGoogleCupParticipation } from '../../src/auth/guestLink.js'
import { gameUser } from '../../src/auth/auth.js'
import { HttpError } from '../../src/http/http.js'
import { awardWeeklyCupCompletion, registerPodiumCandidate, settlePodium, WITHDRAWN_CUP_RANK } from '../../src/cups/cupPodium.js'
import { COMMUNITY_POLICY_VERSION } from '../../../../src/domain/community/publicContentPolicy.js'
import { creatorSafetyKey, cosmosPublicContentSafety } from '../../src/moderation/publicContentSafety.js'
import { cupRevision, hideCupContent, legacyCupCreator } from '../../src/cups/cupContentSafety.js'
import { digest } from '../../src/tracks/trackBackup.js'
import { readCupManifest, lockCupForResult } from '../../src/cups/weeklyCupManifestStore.js'
import { changeCupLifecycle, readCupLifecycle } from '../../src/cups/cupLifecycleStore.js'
import { newCupLifecycle, type CupLifecycle } from '../../../../src/domain/race/cupLifecycle.js'
import { planEarlyCupAdvance } from '../../../../src/domain/race/cupEarlyAdvance.js'
import { historicalCupManifest, cupSnapshotRevision } from '../../src/cups/historicalCupManifest.js'
import { readProgress } from '../../src/progression/repository.js'
import { resolveChallengeRecipient } from '../../src/auth/playerNames.js'
import { createProgress, grantRacerCard } from '../../src/progression/progress.js'
import { awardOutfit } from '../../../../src/domain/progression/racerCards.js'
import { CUP_BOARDS, CUP_RANKING, SOLO_CUP_DIFFICULTY, SOLO_WEEKLY_BOARD, weeklyCup, weeklyCupId, type CupSubmission, type SoloFixedCupBoard } from '../../../../src/domain/race/cupLeaderboard.js'
import { LEGACY_GHOST_CONDITIONS } from '../../../../src/domain/race/ghostRaceConditions.js'
import { MAX_WEEKLY_GHOST_JSON } from '../../../../src/domain/race/weeklyCupGhost.js'

vi.mock('../../src/auth/guestLink.js', () => ({ admitGoogleCupParticipation: vi.fn() }))
vi.mock('../../src/cups/cupOrderedAttemptRetirement.js', () => ({ retireOfficialCupAttempt: vi.fn() }))
vi.mock('../../src/cups/cupLifecycleStore.js', () => ({ readCupLifecycle: vi.fn(), changeCupLifecycle: vi.fn() }))
vi.mock('../../src/cups/weeklyCupManifestStore.js', () => ({ readCupManifest: vi.fn(async () => undefined), lockCupForResult: vi.fn() }))
vi.mock('@azure/functions', () => ({ app: { http: vi.fn() } }))
vi.mock('../../src/moderation/publicContentSafety.js', { spy: true })
vi.mock('../../src/infrastructure/cloudCosmos.js', () => ({ cosmosContainer: vi.fn() }))
vi.mock('../../src/infrastructure/config.js', () => ({ getConfig: vi.fn() }))
vi.mock('../../src/auth/auth.js', () => { const gameUser = vi.fn(); return { gameUser, registeredGameUser: gameUser } })
vi.mock('../../src/auth/playerNames.js', () => ({ cupPlayerName: async (_config: unknown, _owner: string, name: string) => name, resolveChallengeRecipient: vi.fn() }))
vi.mock('../../src/progression/repository.js', () => ({ readProgress: vi.fn() }))
vi.mock('../../src/cups/cupPodium.js', () => ({ awardWeeklyCupCompletion: vi.fn(), registerPodiumCandidate: vi.fn(), settlePodium: vi.fn(), WITHDRAWN_CUP_RANK: 'casual-cup-withdrawn-rank' }))
afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks(); vi.useRealTimers() })

const context = { error: vi.fn() } as unknown as InvocationContext
const request = (method: string, body?: unknown, difficulty = 'hard', acknowledgement = false) => ({
  method, headers: new Headers(), query: new URLSearchParams({ board: 'curated-v1', difficulty, ...(acknowledgement ? { response: 'ack' } : {}) }),
  text: async () => JSON.stringify(body),
}) as unknown as HttpRequest
const rankRequest = (board = 'curated-v1', difficulty = 'hard', week?: number) => ({
  method: 'GET', headers: new Headers(), query: new URLSearchParams({ board, difficulty, response: 'rank', ...(week === undefined ? {} : { week: String(week) }) }),
  text: async () => '',
}) as unknown as HttpRequest
type Row = { id: string; leaderboardId: string; kind: string; name: string; car: string; points: number; timeMs: number; rankKey: number; _etag?: string; creatorKey?: string; moderated?: boolean }
function setup() {
  const lifecycle = new Map<number, CupLifecycle>()
  vi.mocked(readCupLifecycle).mockImplementation(async (_config, week) => {
    const state = lifecycle.get(week)
    return state ? { state, etag: '1' } : undefined
  })
  vi.mocked(changeCupLifecycle).mockImplementation(async (_config, week, change) => {
    const next = change(lifecycle.get(week) ?? newCupLifecycle(week))
    if (!next) throw new HttpError(409, 'Cup lifecycle changed.')
    lifecycle.set(week, next)
    return next
  })
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.mocked(getConfig).mockReturnValue({ cosmosEndpoint: 'https://example.com/', databaseId: 'trackforge-prod', googleClientId: 'test' })
  vi.mocked(gameUser).mockResolvedValue('111')
  const blocks = new Map<string, { key: string; name: string }[]>()
  const suspended = new Set<string>()
  const report = vi.fn(async () => {})
  vi.mocked(cosmosPublicContentSafety).mockReturnValue({
    blocked: async user => blocks.get(user) ?? [],
    suspended: async key => suspended.has(key),
    suspendedAmong: async keys => new Set(keys.filter(key => suspended.has(key))),
    setBlock: async (user, creator) => { if (typeof creator !== 'string') blocks.set(user, [creator]) },
    report,
  } as unknown as ReturnType<typeof cosmosPublicContentSafety>)
  const rows = new Map<string, Row>()
  let version = 0
  const key = (id: string, pk: string) => `${pk}:${id}`
  const save = (row: Row) => rows.set(key(row.id, row.leaderboardId), { ...row, _etag: String(++version) })
  const query = vi.fn((spec: { query: string; parameters: { name: string; value: string | number }[] }, options: { partitionKey: string }) => ({
    fetchAll: async () => {
      const time = spec.parameters.find(p => p.name === '@time')?.value
      const car = spec.parameters.find(p => p.name === '@car')?.value
      const id = spec.parameters.find(p => p.name === '@id')?.value
      const kinds = spec.parameters.filter(p => ['@kind', '@withdrawn', '@withdrawnKind'].includes(p.name)).map(p => p.value)
      const selected = [...rows.values()].filter(r => r.leaderboardId === options.partitionKey && kinds.includes(r.kind) && (car === undefined || r.car === car) &&
        (typeof id !== 'string' || r.id === id) &&
        (typeof time !== 'number' || (spec.query.includes('c.timeMs <') ? r.timeMs < time : r.timeMs > time)))
      if (spec.query.includes('COUNT(1)')) return { resources: [selected.length] }
      if (typeof id === 'string') return { resources: selected.slice(0, 1) }
      if (!spec.query.includes('ORDER BY c.timeMs')) throw new Error('Expected elapsed-time index')
      return { resources: selected.sort((a, b) => spec.query.includes('DESC') ? b.timeMs - a.timeMs : a.timeMs - b.timeMs).slice(0, spec.query.includes('TOP 1 ') ? 1 : spec.query.includes('TOP 2 ') ? 2 : 25) }
    },
  }))
  const pointRead = vi.fn(async (id: string, pk: string) => ({ resource: rows.get(key(id, pk)) }))
  vi.mocked(cosmosContainer).mockReturnValue({
    items: { query, create: async (row: Row) => {
      if (rows.has(key(row.id, row.leaderboardId))) throw { statusCode: 409 }
      save(row)
    } },
    item: (id: string, pk: string) => ({
      read: () => pointRead(id, pk),
      replace: async (row: Row, options: { accessCondition: { condition: string } }) => {
        if (rows.get(key(id, pk))?._etag !== options.accessCondition.condition) throw { statusCode: 412 }
        save(row)
      },
      delete: async () => { if (!rows.delete(key(id, pk))) throw { statusCode: 404 } },
    }),
  } as unknown as ReturnType<typeof cosmosContainer>)
  const publish = (name: string, points: number, timeMs: number, difficulty = 'hard') => cupLeaderboardHandler(request('POST', {
    action: 'publish', policyVersion: COMMUNITY_POLICY_VERSION, name, userId: '999', run: { board: 'curated-v1', difficulty, car: 'red', rounds: Array.from({ length: 3 }, () => ({ points, timeMs })) },
  }, difficulty), context)
  return { rows, lifecycle, query, pointRead, publish, blocks, suspended, report, read: (difficulty = 'hard') => cupLeaderboardHandler(request('GET', undefined, difficulty), context) }
}
it('requires authentication before reading or writing Cup records', async () => {
  const f = setup()
  vi.mocked(gameUser).mockRejectedValue(new HttpError(401, 'Google sign-in required.'))
  expect((await f.read()).status).toBe(401)
  expect((await f.publish('Racer', 10, 10000)).status).toBe(401)
  expect(cosmosContainer).not.toHaveBeenCalled()
})
it('keeps the fastest per account regardless of placement points, isolates difficulty, and supports withdrawal', async () => {
  const f = setup()
  expect((await f.publish('First', 10, 20000)).status).toBe(200)
  await f.publish('Slower', 10, 30000)
  expect(f.rows.size).toBe(1)
  await f.publish('First', 6, 18000)
  await f.publish('Slower with more points', 10, 19000)
  vi.mocked(gameUser).mockResolvedValue('222')
  await f.publish('Second', 6, 10000)
  await f.publish('Easy', 10, 10000, 'easy')
  const result = await f.read()
  expect(result.jsonBody).toEqual({ ranking: CUP_RANKING, entries: [
    { name: 'Second', car: 'red', points: 18, timeMs: 30000, mine: true },
    { name: 'First', car: 'red', points: 18, timeMs: 54000, mine: false, moderation: expect.objectContaining({ entryId: expect.any(String), revision: expect.any(String) }) },
  ], personalBest: { name: 'Second', car: 'red', points: 18, timeMs: 30000, mine: true }, personalRank: 1, totalPlayers: 2, neighbors: [] })
  expect((await f.publish('Invalid', 99, 10000)).status).toBe(400)
  expect((await cupLeaderboardHandler(request('POST', { action: 'withdraw', userId: '111' }), context)).status).toBe(200)
  expect((await f.read()).jsonBody).toMatchObject({ entries: [{ name: 'First', mine: false }], personalBest: null })
})

function fixedCupFixture(board: SoloFixedCupBoard, car: CupSubmission['car'] = 'red', time = 20) {
  const run = { board, difficulty: SOLO_CUP_DIFFICULTY, car,
    rounds: CUP_BOARDS[board].map(() => ({ points: 10, timeMs: time * 1000 })) }
  const frames = Array.from({ length: 51 }, (_, index) => ({ t: time * index / 50, x: index, y: 0, angle: 0, z: 0,
    structureRunId: 'bridge-fixture'.repeat(6) }))
  const ghosts = CUP_BOARDS[board].map(trackId => ({ trackId, revision: 0,
    replay: { car, laps: 1, time, conditions: LEGACY_GHOST_CONDITIONS, frames } }))
  const send = (query: Record<string, string>, body?: Record<string, unknown>) => cupLeaderboardHandler({
    method: body ? 'POST' : 'GET', headers: new Headers(),
    query: new URLSearchParams({ board, difficulty: SOLO_CUP_DIFFICULTY, ...query }),
    text: async () => JSON.stringify(body),
  } as unknown as HttpRequest, context)
  const publish = (patch: Record<string, unknown> = {}) => send({ response: 'ack' }, {
    action: 'publish', policyVersion: COMMUNITY_POLICY_VERSION, name: 'Fixed Cup Racer', run, ghosts, ...patch,
  })
  const leader = () => send({ response: 'leader-ghost' })
  return { run, ghosts, send, publish, leader, timeMs: time * 1000 * run.rounds.length }
}

it.each(['classic-v2', 'curated-v2'] as const)('publishes %s times and optional bounded replays on their own board', async board => {
  const f = setup()
  const fixed = fixedCupFixture(board)
  expect(JSON.stringify(fixed.ghosts).length).toBeGreaterThan(16_384)
  expect((await f.publish('Legacy AI Racer', 6, 10_000, 'normal')).status).toBe(200)
  expect((await fixed.leader()).jsonBody).toEqual({ leader: null })
  expect((await fixed.publish({ ghosts: undefined })).jsonBody).toEqual({ accepted: true, action: 'publish' })
  expect((await fixed.send({ response: 'rank' })).jsonBody).toEqual({ ranking: CUP_RANKING, rank: 1 })
  expect((await fixed.leader()).jsonBody).toEqual({ leader: null })
  const withPrivateFields = fixed.ghosts.map(ghost => ({ ...ghost, replay: { ...ghost.replay, userId: '111' } }))
  expect((await fixed.publish({ ghosts: withPrivateFields })).jsonBody).toEqual({ accepted: true, action: 'publish' })
  expect((await fixed.leader()).jsonBody).toEqual({ leader: { name: 'Fixed Cup Racer', timeMs: fixed.timeMs, rounds: fixed.ghosts } })
  vi.mocked(gameUser).mockResolvedValue('222')
  const faster = fixedCupFixture(board, 'blue', 19)
  expect((await faster.publish({ name: 'Faster' })).status).toBe(200)
  expect((await fixed.leader()).jsonBody).toEqual({ leader: { name: 'Faster', timeMs: faster.timeMs, rounds: faster.ghosts } })
  expect((await fixed.send({}, { action: 'claim-reward' })).status).toBe(409)
  expect(admitGoogleCupParticipation).not.toHaveBeenCalled()
  expect(registerPodiumCandidate).not.toHaveBeenCalled()
  expect(awardWeeklyCupCompletion).not.toHaveBeenCalled()
  expect(settlePodium).not.toHaveBeenCalled()
})

it('rejects incompatible fixed Cup categories, invalid ghosts, and ghost writes to legacy AI boards', async () => {
  const f = setup()
  const fixed = fixedCupFixture('curated-v2')
  expect((await fixed.send({ difficulty: 'hard', response: 'leader-ghost' })).status).toBe(400)
  expect((await fixed.send({ week: '20700', response: 'leader-ghost' })).status).toBe(400)
  expect((await fixed.send({ board: 'curated-v1', response: 'leader-ghost' })).status).toBe(400)
  expect((await fixed.publish({ run: { ...fixed.run, difficulty: 'hard' } })).status).toBe(400)
  expect((await fixed.publish({ ghosts: fixed.ghosts.slice(1) })).status).toBe(400)
  expect((await fixed.publish({ ghosts: fixed.ghosts.map(ghost => ({ ...ghost, revision: 1 })) })).status).toBe(400)
  const legacyRun = { ...fixed.run, board: 'curated-v1' }
  const legacyGhosts = fixed.ghosts.map(ghost => ({ ...ghost, replay: { ...ghost.replay,
    frames: ghost.replay.frames.filter(frame => frame.t === 0 || frame.t === ghost.replay.time) } }))
  expect((await fixed.send({ board: 'curated-v1' }, { action: 'publish', policyVersion: COMMUNITY_POLICY_VERSION,
    name: 'Legacy Racer', run: legacyRun, ghosts: legacyGhosts })).status).toBe(400)
  expect((await fixed.publish({ padding: 'a'.repeat(MAX_WEEKLY_GHOST_JSON) })).status).toBe(413)
  expect(f.rows.size).toBe(0)
})

it('withholds blocked, suspended, reviewed, and withdrawn fixed Cup leader replays', async () => {
  const f = setup()
  const fixed = fixedCupFixture('classic-v2')
  expect((await fixed.publish()).status).toBe(200)
  const row = requireFixture([...f.rows.values()][0])
  const target = { entryId: row.id, revision: cupRevision(row) }
  const records = requireFixture(vi.mocked(cosmosContainer).mock.results[0]).value
  vi.mocked(gameUser).mockResolvedValue('222')
  expect((await fixed.leader()).jsonBody).toMatchObject({ leader: { name: 'Fixed Cup Racer' } })
  expect((await fixed.send({}, { action: 'block', ...target })).status).toBe(204)
  expect((await fixed.leader()).jsonBody).toEqual({ leader: null })
  f.blocks.clear()
  f.suspended.add(creatorSafetyKey('111'))
  expect((await fixed.leader()).jsonBody).toEqual({ leader: null })
  f.suspended.clear()
  await hideCupContent(records, row.leaderboardId, row.id, target.revision)
  expect((await fixed.leader()).jsonBody).toEqual({ leader: null })
  expect((await fixed.send({})).jsonBody).toMatchObject({ entries: [{ name: 'Hidden racer', timeMs: fixed.timeMs }], totalPlayers: 1 })
  vi.mocked(gameUser).mockResolvedValue('111')
  expect((await fixed.send({ response: 'ack' }, { action: 'withdraw' })).jsonBody).toEqual({ accepted: true, action: 'withdraw' })
  expect(f.rows.size).toBe(0)
  expect((await fixed.leader()).jsonBody).toEqual({ leader: null })
})

it('returns rank only with exact tie handling and no public preview queries', async () => {
  const f = setup()
  await f.publish('Faster', 10, 10000)
  vi.mocked(gameUser).mockResolvedValue('222')
  await f.publish('Tied', 10, 10000)
  f.query.mockClear()
  f.pointRead.mockClear()
  const result = await cupLeaderboardHandler(rankRequest(), context)
  expect(result.status).toBe(200)
  expect(result.jsonBody).toEqual({ ranking: CUP_RANKING, rank: 1 })
  expect(f.query).toHaveBeenCalledTimes(2) // narrow own-row projection + one strict-faster count
  const rankRead = f.query.mock.calls.find(([spec]) => spec.query.includes('c.id = @id'))?.[0]
  expect(rankRead?.query).toContain('SELECT TOP 1')
  expect(rankRead?.query).toContain('c.kind = @kind')
  expect(rankRead?.query).not.toContain('ghosts')
  expect(rankRead?.query).not.toContain('creatorKey')
  expect(f.pointRead).not.toHaveBeenCalled()
  expect(f.query.mock.calls.find(([spec]) => spec.query.includes('COUNT(1)'))?.[0].query).toContain('c.timeMs < @time')
  vi.mocked(gameUser).mockResolvedValue('333')
  const unranked = await cupLeaderboardHandler(rankRequest(), context)
  expect(unranked.jsonBody).toEqual({ ranking: CUP_RANKING, rank: null })
  expect(f.query).toHaveBeenCalledTimes(3) // unranked viewer needs only the narrow own-row projection
})

function setupLegacyWeek() {
  // This exercises the legacy leaderboard before the dedicated storage cutover.
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(Date.UTC(2026, 11, 14, 12))
  const f = setup()
  const week = weeklyCupId(Date.now())
  return { f, week }
}

it('uses the frozen weekly featured car when counting rank', async () => {
  const { f, week } = setupLegacyWeek()
  const event = weeklyCup(week)
  await cupLeaderboardHandler({ method: 'POST', headers: new Headers(),
    query: new URLSearchParams({ board: SOLO_WEEKLY_BOARD, difficulty: 'normal', week: String(week) }),
    text: async () => JSON.stringify({ action: 'publish', policyVersion: COMMUNITY_POLICY_VERSION, name: 'Me', run: {
      board: SOLO_WEEKLY_BOARD, difficulty: 'normal', week, car: event.car,
      rounds: event.trackIds.map(() => ({ points: 10, timeMs: 20000 })),
    } }),
  } as unknown as HttpRequest, context)
  const boardId = digest(JSON.stringify(['casual-cup', SOLO_WEEKLY_BOARD, 'normal', week]))
  const wrongCar = event.car === 'blue' ? 'red' : 'blue'
  f.rows.set(`${boardId}:${digest('ineligible')}`, { id: digest('ineligible'), leaderboardId: boardId,
    kind: 'casual-cup-best', name: 'Ineligible', car: wrongCar, points: 30, timeMs: 1, rankKey: 0 })
  f.query.mockClear()
  f.pointRead.mockClear()
  const rank = await cupLeaderboardHandler(rankRequest(SOLO_WEEKLY_BOARD, 'normal', week), context)
  expect(rank.jsonBody).toEqual({ ranking: CUP_RANKING, rank: 1 })
  expect(f.query).toHaveBeenCalledTimes(2)
  const ownRead = f.query.mock.calls.find(([spec]) => spec.query.includes('c.id = @id'))?.[0]
  expect(ownRead?.parameters).toContainEqual({ name: '@car', value: event.car })
  expect(ownRead?.query).not.toContain('ghosts')
  expect(f.pointRead).not.toHaveBeenCalled()
})

it('acknowledges committed mutations without depending on leaderboard preview reads', async () => {
  const f = setup()
  f.query.mockImplementationOnce(() => ({ fetchAll: async () => { throw new Error('ranking read failed') } }))
  const publish = await cupLeaderboardHandler(request('POST', {
    action: 'publish', policyVersion: COMMUNITY_POLICY_VERSION, name: 'Racer', run: { board: 'curated-v1', difficulty: 'hard', car: 'red',
      rounds: Array.from({ length: 3 }, () => ({ points: 10, timeMs: 10000 })) },
  }, 'hard', true), context)
  expect(publish.status).toBe(200)
  expect(publish.jsonBody).toEqual({ accepted: true, action: 'publish' })
  expect(f.rows.size).toBe(1)
  expect(f.query).not.toHaveBeenCalled()

  const withdraw = await cupLeaderboardHandler(request('POST', { action: 'withdraw' }, 'hard', true), context)
  expect(withdraw.status).toBe(200)
  expect(withdraw.jsonBody).toEqual({ accepted: true, action: 'withdraw' })
  expect(f.rows.size).toBe(0)
  expect(f.query).not.toHaveBeenCalled()

  const legacy = setup()
  legacy.query.mockImplementationOnce(() => ({ fetchAll: async () => { throw new Error('ranking read failed') } }))
  const oldResponse = await legacy.publish('Racer', 10, 10000)
  expect(oldResponse.status).toBe(503)
  expect(legacy.rows.size).toBe(1)
})

it('keeps the combined response for old clients and includes reward data in opted-in claims', async () => {
  const f = setup()
  const saved = await f.publish('Racer', 10, 10000)
  expect(saved.status).toBe(200)
  expect(saved.jsonBody).toHaveProperty('entries')
  expect(saved.jsonBody).not.toHaveProperty('accepted')

  vi.useFakeTimers()
  vi.setSystemTime(Date.UTC(2026, 11, 7) + 7 * 86400000 + 300000)
  vi.mocked(settlePodium).mockResolvedValue('yellow:podium-racer')
  const week = Date.UTC(2026, 11, 7) / 86400000
  const claim = await cupLeaderboardHandler({
    ...request('POST', { action: 'claim-reward' }, 'hard', true),
    query: new URLSearchParams({ board: 'weekly-v2', difficulty: 'normal', week: String(week), response: 'ack' }),
  } as unknown as HttpRequest, context)
  expect(claim.status).toBe(200)
  expect(claim.jsonBody).toEqual({ accepted: true, action: 'claim-reward', weeklyReward: 'yellow:podium-racer' })
})


it('migrates old points-ranked records without rewriting them and preserves exact millisecond ordering', async () => {
  const f = setup()
  // Seed the same document shape and points-first key written by the old API.
  await f.publish('Old champion', 10, 30000)
  vi.mocked(gameUser).mockResolvedValue('222')
  await f.publish('Old runner-up', 6, 20000)
  const before = [...f.rows.entries()]
  expect([...f.rows.values()].sort((a, b) => a.rankKey - b.rankKey).map(r => r.name)).toEqual(['Old champion', 'Old runner-up'])
  const result = await f.read()
  expect(result.jsonBody).toMatchObject({ ranking: CUP_RANKING, entries: [
    { name: 'Old runner-up', timeMs: 60000 },
    { name: 'Old champion', timeMs: 90000 },
  ] })
  expect([...f.rows.entries()]).toEqual(before)
  // Same displayed score (16,666) but the 1ms improvement must still win.
  const row = requireFixture([...f.rows.values()].find(r => r.name === 'Old runner-up'))
  row.timeMs = 60001
  row.rankKey += 1
  await f.publish('Faster by one millisecond', 2, 20000)
  expect((await f.read()).jsonBody).toMatchObject({ personalBest: { name: 'Faster by one millisecond', timeMs: 60000 } })
})

it('retires participation claims and registers only published podium candidates from the new season', async () => {
  vi.useFakeTimers()
  const now = Date.UTC(2026, 11, 7)
  const week = now / 86400000
  vi.setSystemTime(now)
  const f = setup()
  const weekly = (method: string, id: number, action?: string, board = 'weekly-v2', difficulty = 'normal', car = 'yellow') => cupLeaderboardHandler({
    method, headers: new Headers(), query: new URLSearchParams({ board, difficulty, week: String(id) }),
    text: async () => JSON.stringify({ action, policyVersion: COMMUNITY_POLICY_VERSION, name: 'Weekly Racer', run: { board, week: id, difficulty,
      car, rounds: Array.from({ length: 3 }, () => ({ points: 10, timeMs: 20000 })) } }),
  } as unknown as HttpRequest, context)
  vi.mocked(settlePodium).mockResolvedValueOnce('blue:podium-racer')
  expect((await weekly('POST', week - 7, 'claim-reward')).jsonBody).toMatchObject({ weeklyReward: 'blue:podium-racer' })
  vi.mocked(settlePodium).mockClear()
  expect((await weekly('POST', week, 'claim-reward')).status).toBe(409)
  expect((await weekly('POST', week, 'publish', 'weekly-v2', 'hard')).status).toBe(400)
  expect((await weekly('POST', week, 'publish', 'weekly-v1', 'hard')).status).toBe(200)
  expect(registerPodiumCandidate).not.toHaveBeenCalled()
  expect((await weekly('GET', week)).jsonBody).toMatchObject({ totalPlayers: 0 })
  expect((await weekly('POST', week, 'publish', 'weekly-v2', 'normal', 'red')).status).toBe(400)
  expect((await weekly('POST', week, 'publish')).status).toBe(200)
  expect(registerPodiumCandidate).toHaveBeenCalledWith(expect.anything(), '111', week, 'normal')
  expect(settlePodium).not.toHaveBeenCalled()
  vi.setSystemTime(now + 7 * 86400000 + 300000)
  expect((await weekly('POST', week, 'publish')).status).toBe(409)
  vi.mocked(settlePodium).mockResolvedValue('yellow:podium-racer')
  expect((await weekly('POST', week, 'claim-reward')).jsonBody).toMatchObject({ weeklyReward: 'yellow:podium-racer' })
  expect((await weekly('POST', week, 'withdraw')).status).toBe(200)
  expect(settlePodium).toHaveBeenCalledTimes(2)
  const marker = [...f.rows.values()].find(row => row.kind === 'casual-cup-withdrawn-rank')
  expect(marker).toMatchObject({ car: 'yellow', timeMs: 60000 })
  expect(marker).not.toHaveProperty('name')
  expect(marker).not.toHaveProperty('ghosts')
  expect((await weekly('GET', week)).jsonBody).toMatchObject({ personalBest: null, totalPlayers: 0 })
})

it('confirms Cup XP only after accepting a valid solo Weekly Cup publication', async () => {
  vi.useFakeTimers()
  const now = Date.UTC(2026, 11, 14)
  const week = weeklyCupId(now)
  vi.setSystemTime(now)
  const f = setup()
  vi.mocked(awardWeeklyCupCompletion).mockImplementation(async () => {
    expect(f.rows.size).toBe(1)
    return 250
  })
  const send = (car: string) => cupLeaderboardHandler({ method: 'POST', headers: new Headers(),
    query: new URLSearchParams({ board: SOLO_WEEKLY_BOARD, difficulty: 'normal', week: String(week), response: 'ack' }),
    text: async () => JSON.stringify({ action: 'publish', policyVersion: COMMUNITY_POLICY_VERSION, name: 'Racer',
      run: { board: SOLO_WEEKLY_BOARD, difficulty: 'normal', week, car,
        rounds: weeklyCup(week).trackIds.map(() => ({ points: 10, timeMs: 20000 })) } }),
  } as unknown as HttpRequest, context)
  expect((await send('invalid')).status).toBe(400)
  expect(awardWeeklyCupCompletion).not.toHaveBeenCalled()
  expect((await send(weeklyCup(week).car)).jsonBody).toEqual({ accepted: true, action: 'publish', cupXp: 250 })
  expect(awardWeeklyCupCompletion).toHaveBeenCalledWith(expect.anything(), '111', week)
})

it('returns exact rank outside the top 25 and shares rank for exact ties', async () => {
  const f = setup()
  await f.publish('Me', 10, 30000)
  const mine = requireFixture([...f.rows.values()][0])
  for (let i = 0; i < 40; i++) {
    const id = `seed-${i}`
    f.rows.set(id, { ...mine, id, name: id, timeMs: i < 30 ? 10000 + i : i < 33 ? 90000 : 100000 + i })
  }
  const result = await f.read()
  expect(result.status).toBe(200)
  expect(result.jsonBody).toMatchObject({ personalRank: 31, totalPlayers: 41, neighbors: [
    { name: 'seed-28', rank: 29 }, { name: 'seed-29', rank: 30 },
    { name: 'seed-33', rank: 35 }, { name: 'seed-34', rank: 36 },
  ] })
})


it('invalidates wrong-car weekly records and lets slower eligible times replace them', async () => {
  vi.useFakeTimers()
  const now = Date.UTC(2026, 10, 30)
  const week = now / 86400000
  vi.setSystemTime(now)
  const f = setup()
  const weekly = (method: string, car = 'blue', timeMs = 20000) => cupLeaderboardHandler({
    method, headers: new Headers(), query: new URLSearchParams({ board: 'weekly-v2', difficulty: 'normal', week: String(week) }),
    text: async () => JSON.stringify({ action: 'publish', policyVersion: COMMUNITY_POLICY_VERSION, name: 'Weekly Racer', run: { board: 'weekly-v2', week, difficulty: 'normal',
      car, rounds: Array.from({ length: 3 }, () => ({ points: 10, timeMs })) } }),
  } as unknown as HttpRequest, context)
  expect((await weekly('POST', 'red')).status).toBe(400)
  expect((await weekly('POST')).status).toBe(200)
  const old = requireFixture([...f.rows.values()][0])
  old.car = 'red'
  const other = { ...old, id: 'legacy-other', car: 'green' }
  f.rows.set(other.id, other)
  expect((await weekly('GET')).jsonBody).toMatchObject({ entries: [], personalBest: null, personalRank: null, totalPlayers: 0 })
  expect((await weekly('POST', 'blue', 30000)).status).toBe(200)
  expect((await weekly('GET')).jsonBody).toMatchObject({ entries: [{ car: 'blue', timeMs: 90000 }], personalBest: { car: 'blue', timeMs: 90000 }, personalRank: 1, totalPlayers: 1 })
})

it('rejects an outdated consent version before storing public Cup content', async () => {
  const f = setup()
  const result = await cupLeaderboardHandler(request('POST', {
    action: 'publish', name: 'Racer', policyVersion: 'older',
    run: { board: 'curated-v1', difficulty: 'hard', car: 'red',
      rounds: Array.from({ length: 3 }, () => ({ points: 10, timeMs: 10000 })) },
  }), context)
  expect(result.status).toBe(409)
  expect(f.rows.size).toBe(0)
})

it('reports and blocks the viewed entry without changing real world ranks', async () => {
  const f = setup()
  await f.publish('Public Name', 10, 10000)
  vi.mocked(gameUser).mockResolvedValue('222')
  await f.publish('Viewer', 10, 20000)
  const before = await f.read()
  const target = requireFixture((before.jsonBody as { entries: { moderation: { entryId: string; revision: string } }[] }).entries[0]).moderation
  const post = (body: unknown) => cupLeaderboardHandler(request('POST', body), context)
  expect((await post({ action: 'report', ...target, revision: 'a'.repeat(64), kind: 'cup-entry', reason: 'harassment' })).status).toBe(409)
  expect(f.report).not.toHaveBeenCalled()
  expect((await post({ action: 'report', ...target, kind: 'cup-entry', reason: 'harassment' })).status).toBe(204)
  expect(f.report).toHaveBeenCalledWith('222', target.entryId, creatorSafetyKey('111'),
    expect.objectContaining({ kind: 'cup-entry', revision: target.revision, cupBoardId: expect.any(String) }), expect.any(Number))
  expect((await post({ action: 'block', ...target })).status).toBe(204)
  expect(f.blocks.get('222')).toEqual([{ key: creatorSafetyKey('111'), name: 'Public Name' }])
  expect((await f.read()).jsonBody).toMatchObject({ entries: [{ name: 'Hidden racer', timeMs: 30000 }, { name: 'Viewer' }], personalRank: 2, totalPlayers: 2 })
  expect((await f.read()).jsonBody).not.toHaveProperty('entries.0.moderation')
  f.suspended.add(creatorSafetyKey('111'))
  vi.mocked(gameUser).mockResolvedValue('333')
  expect((await f.read()).jsonBody).toMatchObject({ entries: [{ name: 'Hidden racer' }, { name: 'Viewer' }] })
  vi.mocked(gameUser).mockResolvedValue('111')
  expect((await f.publish('New Name', 10, 9000)).status).toBe(403)
})

it('moderates the legacy entry without guessing the account behind an old rank', async () => {
  const f = setup()
  await f.publish('Historic Name', 10, 10000)
  const row = requireFixture([...f.rows.values()][0])
  delete row.creatorKey
  vi.mocked(gameUser).mockResolvedValue('222')
  const target = { entryId: row.id, revision: cupRevision(row) }
  const post = (body: unknown) => cupLeaderboardHandler(request('POST', body), context)
  expect((await post({ action: 'report', ...target, kind: 'creator', reason: 'privacy' })).status).toBe(204)
  expect(f.report).toHaveBeenCalledWith('222', row.id, legacyCupCreator(row),
    expect.objectContaining({ cupLegacy: true, cupBoardId: row.leaderboardId }), expect.any(Number))
  expect((await post({ action: 'block', ...target })).status).toBe(204)
  expect(f.blocks.get('222')).toEqual([{ key: legacyCupCreator(row), name: row.name }])
  expect((await f.read()).jsonBody).toMatchObject({ entries: [{ name: 'Hidden racer', timeMs: 30000 }] })
})

it('hides the reviewed Weekly leader replay on every read without changing podium standings', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  const now = Date.UTC(2026, 11, 7)
  vi.setSystemTime(now)
  const week = now / 86400000
  const { trackIds, car } = weeklyCup(week)
  const f = setup()
  const ghosts = trackIds.map(trackId => ({ trackId, revision: 0,
    replay: { car, laps: 1, time: 20, frames: [{ t: 0, x: 0, y: 0, angle: 0, z: 0, structureRunId: null }, { t: 20, x: 1, y: 1, angle: 0, z: 0, structureRunId: null }] },
  }))
  const weekly = (method: string, leader = false, body?: unknown) => cupLeaderboardHandler({
    method, headers: new Headers(), query: new URLSearchParams({ board: 'weekly-v2', difficulty: 'normal', week: String(week),
      ...(leader ? { response: 'leader-ghost' } : {}) }),
    text: async () => JSON.stringify(body),
  } as unknown as HttpRequest, context)
  const publish = await weekly('POST', false, { action: 'publish', policyVersion: COMMUNITY_POLICY_VERSION,
    name: 'Weekly Leader', run: { board: 'weekly-v2', week, difficulty: 'normal', car,
      rounds: trackIds.map(() => ({ points: 10, timeMs: 20000 })) }, ghosts })
  expect(publish.status, JSON.stringify(publish.jsonBody)).toBe(200)
  const row = requireFixture([...f.rows.values()][0])
  const records = requireFixture(vi.mocked(cosmosContainer).mock.results[0]).value
  const revision = cupRevision(row)
  await expect(hideCupContent(records, row.leaderboardId, row.id, 'a'.repeat(64))).rejects.toMatchObject({ status: 409 })
  vi.mocked(gameUser).mockResolvedValue('222')
  expect((await weekly('GET', true)).jsonBody).toMatchObject({ leader: { name: 'Weekly Leader' } })
  f.blocks.set('222', [{ key: creatorSafetyKey('111'), name: 'Weekly Leader' }])
  expect((await weekly('GET', true)).jsonBody).toEqual({ leader: null })
  f.blocks.clear()
  await hideCupContent(records, row.leaderboardId, row.id, revision)
  await hideCupContent(records, row.leaderboardId, row.id, revision)
  expect((await weekly('GET', true)).jsonBody).toEqual({ leader: null })
  expect((await weekly('GET')).jsonBody).toMatchObject({ entries: [{ name: 'Hidden racer', timeMs: 60000 }], totalPlayers: 1 })
})


it('reads equipped revealed avatars live, verifies old owners, and masks blocked racers', async () => {
  const f = setup()
  const week = Date.UTC(2026, 10, 30) / 86400000
  const card = { week, car: 'blue' as const, rank: 1, entrants: 2, revealed: true }
  const earned = grantRacerCard(createProgress('111', Date.UTC(2026, 11, 7)), card)
  const progress = { ...earned, racerCards: [card], equippedOutfits: { blue: awardOutfit(card) } }
  vi.mocked(readProgress).mockImplementation(async (_config, owner) => owner === '111' ? progress : null)
  await f.publish('First', 10, 10000)
  vi.mocked(gameUser).mockResolvedValue('222')
  await f.publish('Second', 10, 20000)
  expect((await f.read()).jsonBody).toMatchObject({ entries: [
    { name: 'First', avatar: { car: 'blue', rarity: 'Legendary' } },
    { name: 'Second' },
  ] })
  // Historic records have no private owner link. A registered name is only
  // a lookup hint: its account must also match the deterministic record ID.
  const first = [...f.rows.values()].find(row => row.name === 'First')
  if (!first) throw new Error('Missing historic record')
  delete (first as Row & { userId?: string }).userId
  vi.mocked(resolveChallengeRecipient).mockResolvedValue('333')
  expect((await f.read()).jsonBody).not.toMatchObject({ entries: [{ avatar: expect.anything() }, {}] })
  vi.mocked(resolveChallengeRecipient).mockResolvedValue('111')
  expect((await f.read()).jsonBody).toMatchObject({ entries: [{ avatar: { car: 'blue', rarity: 'Legendary' } }, {}] })
  vi.mocked(readProgress).mockImplementation(async (_config, owner) => owner === '111' ? { ...progress, equippedOutfits: {} } : null)
  expect((await f.read()).jsonBody).not.toMatchObject({ entries: [{ avatar: expect.anything() }, {}] })
  f.blocks.set('222', [{ key: creatorSafetyKey('111'), name: 'First' }])
  vi.mocked(readProgress).mockClear()
  const hidden = await f.read()
  expect(hidden.jsonBody).toMatchObject({ entries: [{ name: 'Hidden racer' }, { name: 'Second' }] })
  expect(hidden.jsonBody).not.toMatchObject({ entries: [{ avatar: expect.anything() }, {}] })
  expect(vi.mocked(readProgress).mock.calls.some(([, owner]) => owner === '111')).toBe(false)
})

it('enforces the selected remote Cup car and revision before admitting leaderboard results', async () => {
  const now = Date.UTC(2026, 11, 14) + 1000
  vi.useFakeTimers()
  vi.setSystemTime(now)
  const f = setup()
  const week = weeklyCupId(now)
  const snapshot = { ...weeklyCup(week), trackIds: [`official-event-${'a'.repeat(64)}`, `official-event-${'b'.repeat(64)}`, `official-event-${'c'.repeat(64)}`], title: 'Green Cup', car: 'green' as const,
    reward: 'green:world-cup-racer', podiumReward: 'green:podium-racer' }
  const manifest = { ...historicalCupManifest(week), snapshot, admission: 'open' as const,
    revision: cupSnapshotRevision(snapshot), _etag: '1' }
  vi.mocked(readCupManifest).mockResolvedValue(manifest)
  const run = { board: SOLO_WEEKLY_BOARD, week, difficulty: 'normal', car: snapshot.car,
    rounds: snapshot.trackIds.map(() => ({ points: 10, timeMs: 20000 })) }
  const ghosts = snapshot.trackIds.map(trackId => ({ trackId, revision: cupCourseRaceRevision(trackId),
    replay: { car: snapshot.car, laps: 1, time: 20, frames: [
      { t: 0, x: 0, y: 0, angle: 0, z: 0, structureRunId: null },
      { t: 20, x: 1, y: 1, angle: 0, z: 0, structureRunId: null }] } }))
  const publish = (patch: Record<string, unknown> = {}) => cupLeaderboardHandler({
    method: 'POST', headers: new Headers(), query: new URLSearchParams({
      board: SOLO_WEEKLY_BOARD, difficulty: 'normal', week: String(week), response: 'ack' }),
    text: async () => JSON.stringify({ action: 'publish', policyVersion: COMMUNITY_POLICY_VERSION,
      name: 'Weekly Racer', run, ghosts, cupRevision: manifest.revision, ...patch }),
  } as unknown as HttpRequest, context)
  expect((await publish({ run: { ...run, car: 'yellow' } })).status).toBe(400)
  expect((await publish({ cupRevision: undefined })).status).toBe(426)
  expect((await publish({ cupRevision: 'a'.repeat(64) })).status).toBe(409)
  expect((await publish({ ghosts: undefined })).status).toBe(400)
  expect((await publish({ ghosts: ghosts.map(ghost => ({ ...ghost, revision: 0 })) })).status).toBe(400)
  expect(f.rows.size).toBe(0)
  expect(lockCupForResult).not.toHaveBeenCalled()
  expect((await publish()).status).toBe(200)
  expect(lockCupForResult).toHaveBeenCalledWith(expect.anything(), week, manifest.revision, now)
  expect([...f.rows.values()][0]?.car).toBe('green')
})

it('rejects late legacy publication and withdraws early-closed scores through normal settlement', async () => {
  const { f, week } = setupLegacyWeek()
  const current = weeklyCup(week), next = weeklyCup(week + 7)
  const send = (action: string) => cupLeaderboardHandler({ method: 'POST', headers: new Headers(),
    query: new URLSearchParams({ board: SOLO_WEEKLY_BOARD, difficulty: 'normal', week: String(week), response: 'ack' }),
    text: async () => JSON.stringify({ action, policyVersion: COMMUNITY_POLICY_VERSION, name: 'Me', run: {
      board: SOLO_WEEKLY_BOARD, difficulty: 'normal', week, car: current.car,
      rounds: current.trackIds.map(() => ({ points: 10, timeMs: 20000 })),
    } }),
  } as unknown as HttpRequest, context)
  expect((await send('publish')).status).toBe(200)
  expect(f.lifecycle.get(week)?.writers).toEqual([])
  const plan = requireFixture(planEarlyCupAdvance({ snapshot: current, revision: cupSnapshotRevision(current) },
    { snapshot: next, revision: cupSnapshotRevision(next) }, current.startsAt + 1))
  f.lifecycle.set(week, { ...newCupLifecycle(week), committed: { token: 'a'.repeat(32), plan } })
  expect((await send('publish')).status).toBe(409)
  expect((await send('withdraw')).status).toBe(200)
  expect(settlePodium).toHaveBeenCalledWith(expect.anything(), '111', week, 'normal', expect.any(Number))
  expect([...f.rows.values()][0]?.kind).toBe(WITHDRAWN_CUP_RANK)
})


it('blocks legacy weekly publication for verified scoring before records or reward mutations', async () => {
  const now = Date.UTC(2026, 11, 14) + 1000
  vi.useFakeTimers()
  vi.setSystemTime(now)
  const f = setup()
  const week = weeklyCupId(now)
  const snapshot = { ...weeklyCup(week), scoring: VERIFIED_CUP_SCORING }
  const revision = cupSnapshotRevision(snapshot)
  vi.mocked(readCupManifest).mockResolvedValue({ ...historicalCupManifest(week), snapshot, revision,
    admission: 'open', _etag: '1' })
  for (const board of [SOLO_WEEKLY_BOARD, 'weekly-v1']) {
    for (const cupRevision of [undefined, revision]) {
      const result = await cupLeaderboardHandler({ method: 'POST', headers: new Headers(),
        query: new URLSearchParams({ board, difficulty: 'normal', week: String(week), response: 'ack' }),
        text: async () => JSON.stringify({ action: 'publish', policyVersion: COMMUNITY_POLICY_VERSION,
          cupRevision, name: 'Legacy Racer', run: { board, week, difficulty: 'normal', car: snapshot.car,
            rounds: snapshot.trackIds.map(() => ({ points: 10, timeMs: 20000 })) } }),
      } as unknown as HttpRequest, context)
      expect(result.status).toBe(426)
    }
  }
  expect(f.rows.size).toBe(0)
  expect(lockCupForResult).not.toHaveBeenCalled()
  expect(registerPodiumCandidate).not.toHaveBeenCalled()
  expect(awardWeeklyCupCompletion).not.toHaveBeenCalled()
})


it('routes verified withdrawal to the durable attempt retirement instead of legacy record deletion', async () => {
  const now = Date.UTC(2026, 11, 14) + 1000
  vi.useFakeTimers()
  vi.setSystemTime(now)
  const f = setup()
  const week = weeklyCupId(now)
  const snapshot = { ...weeklyCup(week), scoring: VERIFIED_CUP_SCORING }
  vi.mocked(readCupManifest).mockResolvedValue({ ...historicalCupManifest(week), snapshot,
    revision: cupSnapshotRevision(snapshot), admission: 'locked', _etag: '1' })
  const result = await cupLeaderboardHandler({ method: 'POST', headers: new Headers(),
    query: new URLSearchParams({ board: SOLO_WEEKLY_BOARD, difficulty: 'normal', week: String(week), response: 'ack' }),
    text: async () => JSON.stringify({ action: 'withdraw' }),
  } as unknown as HttpRequest, context)
  expect(result.status).toBe(200)
  expect(result.jsonBody).toMatchObject({ accepted: true, action: 'withdraw' })
  expect(retireOfficialCupAttempt).toHaveBeenCalledWith(expect.anything(), { userId: '111', week })
  expect(f.lifecycle.get(week)).toBeUndefined()
  expect(settlePodium).not.toHaveBeenCalled()
})


it('blocks every weekly publication before score writes when the previous profile entered', async () => {
  vi.useFakeTimers()
  const now = Date.UTC(2026, 11, 7)
  const week = now / 86400000
  vi.setSystemTime(now)
  const f = setup()
  vi.mocked(admitGoogleCupParticipation).mockRejectedValue(new HttpError(409, 'Previous profile entered.'))
  const publish = (board: string, difficulty: string, car: string) => cupLeaderboardHandler({
    method: 'POST', headers: new Headers(), query: new URLSearchParams({ board, difficulty, week: String(week) }),
    text: async () => JSON.stringify({ action: 'publish', policyVersion: COMMUNITY_POLICY_VERSION, name: 'Racer',
      run: { board, week, difficulty, car, rounds: Array.from({ length: 3 }, () => ({ points: 10, timeMs: 20000 })) } }),
  } as unknown as HttpRequest, context)
  expect((await publish('weekly-v1', 'hard', 'yellow')).status).toBe(409)
  expect((await publish('weekly-v2', 'normal', 'yellow')).status).toBe(409)
  expect(admitGoogleCupParticipation).toHaveBeenCalledTimes(2)
  expect(admitGoogleCupParticipation).toHaveBeenCalledWith(expect.anything(), '111', week)
  expect(f.rows.size).toBe(0)
})

it('keeps the Cup standings and healthy avatars available when another profile cannot be read', async () => {
  const f = setup()
  await f.publish('First', 10, 10000)
  vi.mocked(gameUser).mockResolvedValue('222')
  await f.publish('Second', 10, 20000)
  const card = { week: Date.UTC(2026, 10, 30) / 86400000, car: 'blue' as const, rank: 1, entrants: 2, revealed: true }
  const earned = grantRacerCard(createProgress('222', Date.UTC(2026, 11, 7)), card)
  vi.mocked(readProgress).mockImplementation(async (_config, owner) => {
    if (owner === '111') throw Object.assign(new Error('private player data'), { code: 503 })
    return { ...earned, racerCards: [card], equippedOutfits: { blue: awardOutfit(card) } }
  })
  const board = await f.read()
  expect(board).toMatchObject({ status: 200, jsonBody: { personalRank: 2, totalPlayers: 2,
    entries: [{ name: 'First', timeMs: 30000 }, { name: 'Second', avatar: { car: 'blue', rarity: 'Legendary' } }],
    personalBest: { name: 'Second', avatar: { car: 'blue' } },
  } })
  expect(board.jsonBody).not.toHaveProperty('entries.0.avatar')
  expect(context.error).toHaveBeenCalledExactlyOnceWith('Cup leaderboard avatar unavailable.', expect.stringContaining('"status":503'))
  expect(JSON.stringify([board, vi.mocked(context.error).mock.calls])).not.toContain('private player data')
})

it('reports multiple unavailable portraits once and still requires moderation to succeed', async () => {
  const f = setup()
  await f.publish('First', 10, 10000)
  vi.mocked(gameUser).mockResolvedValue('222')
  await f.publish('Second', 10, 20000)
  vi.mocked(readProgress).mockRejectedValue(new Error('Invalid Track Forge progress document.'))
  expect((await f.read()).status).toBe(200)
  expect(context.error).toHaveBeenCalledOnce()
  vi.mocked(readProgress).mockClear()
  const safety = cosmosPublicContentSafety(getConfig())
  vi.spyOn(safety, 'blocked').mockRejectedValueOnce(new Error('moderation unavailable'))
  expect(await f.read()).toMatchObject({ status: 503, jsonBody: { error: 'Cup leaderboard unavailable.' } })
  expect(readProgress).not.toHaveBeenCalled()
})

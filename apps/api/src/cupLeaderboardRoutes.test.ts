import { afterEach, expect, it, vi } from 'vitest'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { cupLeaderboardHandler } from './cupLeaderboardRoutes.js'
import { cosmosContainer } from './cloudCosmos.js'
import { getConfig } from './config.js'
import { gameUser } from './auth.js'
import { HttpError } from './http.js'
import { registerPodiumCandidate, settlePodium } from './cupPodium.js'
import { CUP_RANKING } from '../../../src/domain/race/cupLeaderboard.js'

vi.mock('@azure/functions', () => ({ app: { http: vi.fn() } }))
vi.mock('./cloudCosmos.js', () => ({ cosmosContainer: vi.fn() }))
vi.mock('./config.js', () => ({ getConfig: vi.fn() }))
vi.mock('./auth.js', () => ({ gameUser: vi.fn() }))
vi.mock('./playerNames.js', () => ({ cupPlayerName: async (_config: unknown, _owner: string, name: string) => name }))
vi.mock('./cupPodium.js', () => ({ registerPodiumCandidate: vi.fn(), settlePodium: vi.fn(), WITHDRAWN_CUP_RANK: 'casual-cup-withdrawn-rank' }))
afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks(); vi.useRealTimers() })

const context = { error: vi.fn() } as unknown as InvocationContext
const request = (method: string, body?: unknown, difficulty = 'hard', acknowledgement = false) => ({
  method, headers: new Headers(), query: new URLSearchParams({ board: 'curated-v1', difficulty, ...(acknowledgement ? { response: 'ack' } : {}) }),
  text: async () => JSON.stringify(body),
}) as unknown as HttpRequest
type Row = { id: string; leaderboardId: string; kind: string; name: string; car: string; points: number; timeMs: number; rankKey: number; _etag?: string }
function setup() {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.mocked(getConfig).mockReturnValue({ cosmosEndpoint: 'https://example.com/', databaseId: 'trackforge-prod', googleClientId: 'test' })
  vi.mocked(gameUser).mockResolvedValue('111')
  const rows = new Map<string, Row>()
  let version = 0
  const key = (id: string, pk: string) => pk + ':' + id
  const save = (row: Row) => rows.set(key(row.id, row.leaderboardId), { ...row, _etag: String(++version) })
  const query = vi.fn((spec: { query: string; parameters: { name: string; value: string | number }[] }, options: { partitionKey: string }) => ({
    fetchAll: async () => {
      const time = spec.parameters.find(p => p.name === '@time')?.value
      const car = spec.parameters.find(p => p.name === '@car')?.value
      const selected = [...rows.values()].filter(r => r.leaderboardId === options.partitionKey && r.kind === 'casual-cup-best' && (car === undefined || r.car === car) &&
        (typeof time !== 'number' || (spec.query.includes('c.timeMs <') ? r.timeMs < time : r.timeMs > time)))
      if (spec.query.includes('COUNT(1)')) return { resources: [selected.length] }
      if (!spec.query.includes('ORDER BY c.timeMs')) throw new Error('Expected elapsed-time index')
      return { resources: selected.sort((a, b) => spec.query.includes('DESC') ? b.timeMs - a.timeMs : a.timeMs - b.timeMs).slice(0, spec.query.includes('TOP 2 ') ? 2 : 25) }
    },
  }))
  vi.mocked(cosmosContainer).mockReturnValue({
    items: { query, create: async (row: Row) => {
      if (rows.has(key(row.id, row.leaderboardId))) throw { statusCode: 409 }
      save(row)
    } },
    item: (id: string, pk: string) => ({
      read: async () => ({ resource: rows.get(key(id, pk)) }),
      replace: async (row: Row, options: { accessCondition: { condition: string } }) => {
        if (rows.get(key(id, pk))?._etag !== options.accessCondition.condition) throw { statusCode: 412 }
        save(row)
      },
      delete: async () => { if (!rows.delete(key(id, pk))) throw { statusCode: 404 } },
    }),
  } as unknown as ReturnType<typeof cosmosContainer>)
  const publish = (name: string, points: number, timeMs: number, difficulty = 'hard') => cupLeaderboardHandler(request('POST', {
    action: 'publish', name, userId: '999', run: { board: 'curated-v1', difficulty, car: 'red', rounds: Array.from({ length: 3 }, () => ({ points, timeMs })) },
  }, difficulty), context)
  return { rows, query, publish, read: (difficulty = 'hard') => cupLeaderboardHandler(request('GET', undefined, difficulty), context) }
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
    { name: 'First', car: 'red', points: 18, timeMs: 54000, mine: false },
  ], personalBest: { name: 'Second', car: 'red', points: 18, timeMs: 30000, mine: true }, personalRank: 1, totalPlayers: 2, neighbors: [] })
  expect((await f.publish('Invalid', 99, 10000)).status).toBe(400)
  expect((await cupLeaderboardHandler(request('POST', { action: 'withdraw', userId: '111' }), context)).status).toBe(200)
  expect((await f.read()).jsonBody).toMatchObject({ entries: [{ name: 'First', mine: false }], personalBest: null })
})

it('acknowledges committed mutations without depending on leaderboard preview reads', async () => {
  const f = setup()
  f.query.mockImplementationOnce(() => ({ fetchAll: async () => { throw new Error('ranking read failed') } }))
  const publish = await cupLeaderboardHandler(request('POST', {
    action: 'publish', name: 'Racer', run: { board: 'curated-v1', difficulty: 'hard', car: 'red',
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
  const row = [...f.rows.values()].find(r => r.name === 'Old runner-up')!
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
    text: async () => JSON.stringify({ action, name: 'Weekly Racer', run: { board, week: id, difficulty,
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

it('returns exact rank outside the top 25 and shares rank for exact ties', async () => {
  const f = setup()
  await f.publish('Me', 10, 30000)
  const mine = [...f.rows.values()][0]!
  for (let i = 0; i < 40; i++) {
    const id = 'seed-' + i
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
    text: async () => JSON.stringify({ action: 'publish', name: 'Weekly Racer', run: { board: 'weekly-v2', week, difficulty: 'normal',
      car, rounds: Array.from({ length: 3 }, () => ({ points: 10, timeMs })) } }),
  } as unknown as HttpRequest, context)
  expect((await weekly('POST', 'red')).status).toBe(400)
  expect((await weekly('POST')).status).toBe(200)
  const old = [...f.rows.values()][0]!
  old.car = 'red'
  const other = { ...old, id: 'legacy-other', car: 'green' }
  f.rows.set(other.id, other)
  expect((await weekly('GET')).jsonBody).toMatchObject({ entries: [], personalBest: null, personalRank: null, totalPlayers: 0 })
  expect((await weekly('POST', 'blue', 30000)).status).toBe(200)
  expect((await weekly('GET')).jsonBody).toMatchObject({ entries: [{ car: 'blue', timeMs: 90000 }], personalBest: { car: 'blue', timeMs: 90000 }, personalRank: 1, totalPlayers: 1 })
})

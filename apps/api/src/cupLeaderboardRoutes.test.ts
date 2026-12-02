import { afterEach, expect, it, vi } from 'vitest'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { cupLeaderboardHandler } from './cupLeaderboardRoutes.js'
import { cosmosContainer } from './cloudCosmos.js'
import { getConfig } from './config.js'
import { gameUser } from './auth.js'
import { HttpError } from './http.js'
import { recordWeeklyCupEntitlement, deliverWeeklyCupEntitlement } from './repository.js'
import { CUP_RANKING, weeklyCup } from '../../../src/domain/race/cupLeaderboard.js'

vi.mock('@azure/functions', () => ({ app: { http: vi.fn() } }))
vi.mock('./cloudCosmos.js', () => ({ cosmosContainer: vi.fn() }))
vi.mock('./config.js', () => ({ getConfig: vi.fn() }))
vi.mock('./auth.js', () => ({ gameUser: vi.fn() }))
vi.mock('./repository.js', () => ({ recordWeeklyCupEntitlement: vi.fn(), deliverWeeklyCupEntitlement: vi.fn() }))
afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks(); vi.useRealTimers() })

const context = { error: vi.fn() } as unknown as InvocationContext
const request = (method: string, body?: unknown, difficulty = 'hard') => ({
  method, headers: new Headers(), query: new URLSearchParams({ board: 'curated-v1', difficulty }),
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
      const selected = [...rows.values()].filter(r => r.leaderboardId === options.partitionKey && r.kind === 'casual-cup-best' &&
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

it('isolates weeks, rejects late publication, and permits idempotent recovery of a participation reward', async () => {
  vi.useFakeTimers()
  const now = Date.UTC(2026, 10, 30)
  vi.setSystemTime(now)
  const week = now / 86400000
  const f = setup()
  const earned = new Set<number>()
  const delivered = new Set<string>()
  vi.mocked(recordWeeklyCupEntitlement).mockImplementation(async (_config, _user, id) => { earned.add(id) })
  vi.mocked(deliverWeeklyCupEntitlement).mockImplementation(async (_config, _user, id) => {
    if (!earned.has(id)) return null
    const reward = weeklyCup(id).reward
    delivered.add(reward)
    return reward
  })
  const weekly = (method: string, id: number, action?: string) => cupLeaderboardHandler({
    method, headers: new Headers(), query: new URLSearchParams({ board: 'weekly-v1', difficulty: 'hard', week: String(id) }),
    text: async () => JSON.stringify({ action, name: 'Weekly Racer', run: { board: 'weekly-v1', week: id, difficulty: 'hard',
      car: 'green', rounds: Array.from({ length: 3 }, () => ({ points: 10, timeMs: 20000 })) } }),
  } as unknown as HttpRequest, context)
  expect((await weekly('POST', week, 'claim-reward')).status).toBe(409)
  expect((await weekly('POST', week, 'publish')).status).toBe(200)
  expect((await weekly('POST', week, 'claim-reward')).status).toBe(409)
  expect(deliverWeeklyCupEntitlement).not.toHaveBeenCalled()
  expect(f.rows.size).toBe(1)
  expect([...delivered]).toEqual([])
  expect(earned.has(week)).toBe(true)
  vi.setSystemTime(now + 7 * 86400000)
  expect((await weekly('POST', week, 'publish')).status).toBe(409)
  expect((await weekly('GET', week + 7)).jsonBody).toEqual({ ranking: CUP_RANKING, entries: [], personalBest: null, personalRank: null, totalPlayers: 0, neighbors: [] })
  expect((await weekly('POST', week, 'withdraw')).status).toBe(200)
  expect((await weekly('POST', week, 'claim-reward')).jsonBody).toMatchObject({ weeklyReward: 'blue:world-cup-racer' })
  expect((await weekly('POST', week, 'claim-reward')).status).toBe(200)
  expect([...delivered]).toEqual(['blue:world-cup-racer'])
  expect((await weekly('POST', week + 7, 'publish')).status).toBe(200)
  expect(earned.has(week + 7)).toBe(true)
  expect((await weekly('POST', week + 7, 'claim-reward')).status).toBe(409)
  expect([...delivered]).toEqual(['blue:world-cup-racer'])
  vi.setSystemTime(now + 14 * 86400000)
  expect((await weekly('POST', week + 7, 'claim-reward')).jsonBody).toMatchObject({ weeklyReward: 'red:world-cup-racer' })
  expect([...delivered]).toEqual(['blue:world-cup-racer', 'red:world-cup-racer'])
  expect(f.rows.size).toBe(1)
  expect((await weekly('GET', week + 21)).status).toBe(400)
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

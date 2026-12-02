import { beforeEach, expect, it, vi } from 'vitest'
import { cosmosContainer } from './cloudCosmos.js'
import { changeProgress } from './repository.js'
import { grantCollectibleOutfit } from './progress.js'
import { registerPodiumCandidate, reconcilePodiumCandidates, settlePodium, weeklyBoardPartition } from './cupPodium.js'
import { digest } from './trackBackup.js'
import { PODIUM_CUP_START, weeklyCup } from '../../../src/domain/race/cupLeaderboard.js'

vi.mock('./cloudCosmos.js', () => ({ cosmosContainer: vi.fn() }))
vi.mock('./repository.js', () => ({ changeProgress: vi.fn() }))
vi.mock('./progress.js', () => ({ grantCollectibleOutfit: vi.fn() }))
const config = { cosmosEndpoint: 'https://example.com/', databaseId: 'trackforge-prod', googleClientId: 'test' }
const week = PODIUM_CUP_START
const close = weeklyCup(week).endsAt + 300000
const board = weeklyBoardPartition(week, 'normal')
type Row = Record<string, unknown> & { id: string; kind: string; userId?: string; leaderboardId?: string; _etag?: string }
const records = new Map<string, Row>()
const players = new Map<string, Row>()
const grants = new Set<string>()
const key = (partition: string, id: string) => partition + ':' + id
function addResult(owner: string, timeMs: number, car = weeklyCup(week).car) {
  const id = digest(JSON.stringify(['casual-cup-best', board, owner]))
  records.set(key(board, id), { id, kind: 'casual-cup-best', leaderboardId: board, timeMs, car })
  return id
}
beforeEach(() => {
  vi.resetAllMocks()
  records.clear(); players.clear(); grants.clear()
  vi.mocked(cosmosContainer).mockImplementation((_config, name) => {
    const rows = name === 'records' ? records : players
    return {
      item: (id: string, partition: string) => ({
        read: async () => ({ resource: rows.get(key(partition, id)) }),
        replace: async (row: Row) => { rows.set(key(partition, id), { ...row, _etag: 'updated' }) },
      }),
      items: {
        create: async (row: Row) => {
          const k = key(String(row.leaderboardId ?? row.userId), row.id)
          if (rows.has(k)) throw { statusCode: 409 }
          rows.set(k, { ...row, _etag: 'created' })
        },
        query: (spec: { parameters: { name: string; value: unknown }[] }, options: { partitionKey: string }) => ({
          fetchAll: async () => {
            const candidates = [...rows.values()].filter(row => (row.leaderboardId ?? row.userId) === options.partitionKey)
            return { resources: name === 'records'
              ? candidates.filter(row => row.kind === 'casual-cup-best' && row.car === spec.parameters.find(param => param.name === '@car')?.value).sort((a, b) => Number(a.timeMs) - Number(b.timeMs)).slice(0, 3)
              : candidates.filter(row => row.kind === 'cup-podium-candidate' && row.status === 'pending' &&
                Number(row.week) <= Number(spec.parameters.find(param => param.name === '@closed')?.value)).slice(0, 25) }
          },
        }),
      },
    } as unknown as ReturnType<typeof cosmosContainer>
  })
  vi.mocked(grantCollectibleOutfit).mockImplementation((progress, id) => { grants.add(progress.userId + ':' + id); return progress })
  vi.mocked(changeProgress).mockImplementation(async (_config, owner, fn) => fn({ userId: owner } as Parameters<typeof fn>[0]))
})

it('awards only closed podium ranks including exact ties and never promotes fourth after withdrawal', async () => {
  addResult('wrong-car', 50, 'blue')
  const first = addResult('first', 100)
  addResult('second', 200)
  addResult('third', 300)
  addResult('tied', 300)
  addResult('fourth', 301)
  const reward = weeklyCup(week).podiumReward
  await expect(settlePodium(config, 'first', week, 'normal', close - 1)).rejects.toThrow('finalized')
  expect(grants.size).toBe(0)
  expect(await settlePodium(config, 'first', week, 'normal', close)).toBe(reward)
  records.delete(key(board, first))
  expect(await settlePodium(config, 'third', week, 'normal', close)).toBe(reward)
  expect(await settlePodium(config, 'tied', week, 'normal', close)).toBe(reward)
  expect(await settlePodium(config, 'fourth', week, 'normal', close)).toBeNull()
  expect(await settlePodium(config, 'wrong-car', week, 'normal', close)).toBeNull()
  expect(await settlePodium(config, 'missing', week, 'normal', close)).toBeNull()
  expect([...grants]).toEqual(['first:' + reward, 'third:' + reward, 'tied:' + reward])
})

it('reconciles a registered candidate once, and never grants for completion without a published time', async () => {
  await registerPodiumCandidate(config, 'winner', week, 'normal')
  await registerPodiumCandidate(config, 'winner', week, 'normal')
  await registerPodiumCandidate(config, 'missing', week, 'normal')
  addResult('winner', 100)
  expect(await reconcilePodiumCandidates(config, 'winner', close - 1)).toBe(0)
  expect(await reconcilePodiumCandidates(config, 'winner', close)).toBe(1)
  expect(await reconcilePodiumCandidates(config, 'winner', close)).toBe(0)
  expect(await reconcilePodiumCandidates(config, 'missing', close)).toBe(0)
  expect(grants.size).toBe(1)
})

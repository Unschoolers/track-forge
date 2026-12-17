import { beforeEach, expect, it, vi } from 'vitest'
import { weeklyCup, WEEKLY_CUP_START, SOLO_CUP_DIFFICULTY } from '../../../../src/domain/race/cupLeaderboard.js'
import { freezeCupStandings } from '../../src/cups/cupFrozenStandings.js'
import { weeklyBoardPartition } from '../../src/cups/cupPodium.js'
import { cosmosAccountTopology, cosmosContainer } from '../../src/infrastructure/cloudCosmos.js'
import type { ApiConfig } from '../../src/infrastructure/config.js'

vi.mock('../../src/infrastructure/cloudCosmos.js', () => ({ cosmosContainer: vi.fn(), cosmosAccountTopology: vi.fn() }))
const config = {} as ApiConfig
const week = WEEKLY_CUP_START + 14
const car = weeklyCup(week).car
const board = weeklyBoardPartition(week, SOLO_CUP_DIFFICULTY)
const upsert = vi.fn()
const query = vi.fn()
const read = vi.fn()

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(cosmosAccountTopology).mockResolvedValue({ consistency: 'Session', singleRegion: true })
  read.mockResolvedValue({ resource: { partitionKey: { paths: ['/leaderboardId'] },
    indexingPolicy: { indexingMode: 'consistent', automatic: true } } })
  upsert.mockResolvedValue({ headers: { 'x-ms-session-token': '0:-1#42' } })
  query.mockImplementation((_spec: unknown, options: { sessionToken?: string }) => ({
    fetchAll: async () => ({ resources: options.sessionToken === '0:-1#42' ? [100, 200] : [200] }),
  }))
  vi.mocked(cosmosContainer).mockReturnValue({ read, items: { upsert, query } } as unknown as ReturnType<typeof cosmosContainer>)
})

it('uses a new same-partition write watermark before freezing standings on Session', async () => {
  expect(await freezeCupStandings(config, week, car)).toEqual([100, 200])
  expect(upsert).toHaveBeenCalledWith({ id: 'cup-standings-read-fence-v1', leaderboardId: board,
    kind: 'cup-standings-read-fence-v1', nonce: expect.any(String) })
  expect(query).toHaveBeenCalledWith(expect.objectContaining({ parameters: expect.arrayContaining([{ name: '@board', value: board }]) }),
    { partitionKey: board, consistencyLevel: 'Session', sessionToken: '0:-1#42' })
  expect(upsert.mock.invocationCallOrder[0]).toBeLessThan(query.mock.invocationCallOrder[0] ?? 0)
})

it('never freezes a potentially stale empty board when its session token is missing', async () => {
  upsert.mockResolvedValue({ headers: {} })
  await expect(freezeCupStandings(config, week, car)).rejects.toThrow('Missing Cup standings session watermark.')
  expect(query).not.toHaveBeenCalled()
})

it('fails closed if account topology or index policy cannot support the fence', async () => {
  vi.mocked(cosmosAccountTopology).mockResolvedValueOnce({ consistency: 'Session', singleRegion: false })
  await expect(freezeCupStandings(config, week, car)).rejects.toMatchObject({ status: 409 })
  read.mockResolvedValueOnce({ resource: { partitionKey: { paths: ['/leaderboardId'] },
    indexingPolicy: { indexingMode: 'lazy', automatic: true } } })
  await expect(freezeCupStandings(config, week, car)).rejects.toThrow('partition or indexing policy')
  expect(upsert).not.toHaveBeenCalled()
  expect(query).not.toHaveBeenCalled()
})

it('keeps the existing Strong path on Strong accounts and propagates errors', async () => {
  vi.mocked(cosmosAccountTopology).mockResolvedValue({ consistency: 'Strong', singleRegion: false })
  await expect(freezeCupStandings(config, week, car)).resolves.toEqual([200])
  expect(query).toHaveBeenCalledWith(expect.anything(), { partitionKey: board, consistencyLevel: 'Strong' })
  expect(upsert).not.toHaveBeenCalled()
  query.mockReturnValueOnce({ fetchAll: async () => { throw new Error('Storage unavailable') } })
  await expect(freezeCupStandings(config, week, car)).rejects.toThrow('Storage unavailable')
})

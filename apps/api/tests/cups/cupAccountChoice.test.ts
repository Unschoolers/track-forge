import { beforeEach, expect, it, vi } from 'vitest'
import type { ApiConfig } from '../../src/infrastructure/config.js'
import { displacedCupParticipation } from '../../src/cups/cupAccountChoice.js'
import { activeCupWeek } from '../../src/cups/cupEffectiveSchedule.js'
import { candidateId, cupBoardPartition, orderedCupAttemptId, participantId, playerRecord } from '../../src/cups/cupBoardIdentity.js'
import { cupOwnerInventoryId } from '../../src/cups/cupOwnerInventory.js'
import { cupPartitionId, FIRST_PARTITIONED_CUP_WEEK } from '../../src/cups/cupStorageLocation.js'

const storage = vi.hoisted(() => ({ read: vi.fn(), observe: vi.fn() }))
vi.mock('../../src/infrastructure/cloudCosmos.js', () => ({
  cosmosContainer: (_config: unknown, container: string) => ({
    item: (id: string, partition: string) => ({ read: () => storage.read(container, partition, id) }),
  }),
}))
vi.mock('../../src/infrastructure/partitionSessionFence.js', () => ({
  requirePartitionSession: storage.observe,
  readCurrentPartitionItem: async (container: { item: (id: string, partition: string) => { read: () => Promise<unknown> } },
    _key: string, partition: string, id: string) => container.item(id, partition).read(),
}))
vi.mock('../../src/cups/cupEffectiveSchedule.js', () => ({ activeCupWeek: vi.fn() }))

const config: ApiConfig = { cosmosEndpoint: 'https://example.test/', databaseId: 'test', googleClientId: 'test' }
const owner = '123'
const current = FIRST_PARTITIONED_CUP_WEEK
const legacy = current - 7

beforeEach(() => {
  vi.resetAllMocks()
  storage.read.mockRejectedValue({ code: 404 })
  storage.observe.mockResolvedValue('owner-session')
})

function evidence(container: string, partition: string, id: string, row: Record<string, unknown>) {
  storage.read.mockImplementation(async (readContainer, readPartition, readId) => {
    if (readContainer === container && readPartition === partition && readId === id) return { resource: { id, ...row } }
    throw { code: 404 }
  })
}

it.each([
  [orderedCupAttemptId(legacy), 'official-cup-attempt'],
  [candidateId(legacy, 'normal'), 'cup-podium-candidate'],
])('recognizes legacy owner evidence at %s', async (id, kind) => {
  vi.mocked(activeCupWeek).mockResolvedValue(legacy)
  evidence('players', owner, id, { kind, userId: owner, week: legacy })
  await expect(displacedCupParticipation(config, owner, 1)).resolves.toBe(legacy)
})

it('recognizes legacy weekly scores from older clients which did not store an owner field', async () => {
  vi.mocked(activeCupWeek).mockResolvedValue(legacy)
  const leaderboardId = cupBoardPartition('weekly-v1', 'hard', legacy)
  evidence('records', leaderboardId, playerRecord(leaderboardId, owner), { kind: 'casual-cup-best', leaderboardId })
  await expect(displacedCupParticipation(config, owner, 1)).resolves.toBe(legacy)
})

it('recognizes dedicated participant or inventory evidence, including issuance in progress', async () => {
  vi.mocked(activeCupWeek).mockResolvedValue(current)
  evidence('cups', cupPartitionId(current), participantId({ userId: owner, week: current }), {
    kind: 'official-cup-attempt', userId: owner,
  })
  await expect(displacedCupParticipation(config, owner, 1)).resolves.toBe(current)

  evidence('players', owner, cupOwnerInventoryId(current), { kind: 'cup-owner-inventory', userId: owner, week: current })
  await expect(displacedCupParticipation(config, owner, 1)).resolves.toBe(current)
})

it('preserves an existing claim without reattributing it and allows entry when evidence is absent', async () => {
  vi.mocked(activeCupWeek).mockResolvedValue(current)
  await expect(displacedCupParticipation(config, owner, 1, current)).resolves.toBeUndefined()
  expect(storage.read).not.toHaveBeenCalled()
  await expect(displacedCupParticipation(config, owner, 1)).resolves.toBeUndefined()
})

it('fails closed when a point read fails or names another owner', async () => {
  vi.mocked(activeCupWeek).mockResolvedValue(current)
  storage.read.mockRejectedValue(new Error('unavailable'))
  await expect(displacedCupParticipation(config, owner, 1)).rejects.toThrow('unavailable')
  evidence('players', owner, cupOwnerInventoryId(current), { kind: 'cup-owner-inventory', userId: '456', week: current })
  await expect(displacedCupParticipation(config, owner, 1)).rejects.toThrow('Invalid Cup participation evidence.')
})

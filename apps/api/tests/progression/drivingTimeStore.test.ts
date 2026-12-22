import { afterEach, expect, it, vi } from 'vitest'
import { guestActivityFence } from '../../src/auth/guestActivityFence.js'
import { requireAccountNotDeleting } from '../../src/account/accountDeletionStore.js'
import { deletionJobId } from '../../src/account/accountDeletionContract.js'
import { cosmosContainer } from '../../src/infrastructure/cloudCosmos.js'
import { requirePartitionSession } from '../../src/infrastructure/partitionSessionFence.js'
import { writePlayerOwnerBatch } from '../../src/infrastructure/playerOwnerBatch.js'
import { mergeDrivingTime } from '../../src/progression/drivingTime.js'
import { recordDrivingTime } from '../../src/progression/drivingTimeStore.js'

vi.mock('../../src/auth/guestActivityFence.js', () => ({ guestActivityFence: vi.fn() }))
vi.mock('../../src/account/accountDeletionStore.js', () => ({ requireAccountNotDeleting: vi.fn() }))
vi.mock('../../src/infrastructure/cloudCosmos.js', () => ({ cosmosContainer: vi.fn() }))
vi.mock('../../src/infrastructure/partitionSessionFence.js', () => ({
  requirePartitionSession: vi.fn(), transientPartitionFence: (field: string, owner: string, id: string) => [
    { operationType: 'Create', resourceBody: { id, [field]: owner } }, { operationType: 'Delete', id },
  ],
}))
vi.mock('../../src/infrastructure/playerOwnerBatch.js', () => ({ writePlayerOwnerBatch: vi.fn() }))

const now = Date.UTC(2026, 11, 22)
const minute = now / 60_000
const config = {} as Parameters<typeof recordDrivingTime>[0]
const guest = `guest_${'a'.repeat(32)}`

function setup(readTime: () => unknown, profile: unknown = { id: 'progress', userId: guest, schemaVersion: 1 }) {
  const reads: string[] = []
  vi.mocked(cosmosContainer).mockReturnValue({
    item: (id: string, owner: string) => ({ read: async () => {
      expect(owner).toBe(guest)
      reads.push(id)
      return { resource: id === 'progress' ? profile : readTime() }
    } }),
  } as unknown as ReturnType<typeof cosmosContainer>)
  vi.mocked(requirePartitionSession).mockResolvedValue('session-token')
  vi.mocked(guestActivityFence).mockResolvedValue([{ operationType: 'Patch', id: 'guest-identity', resourceBody: { operations: [] } }])
  vi.mocked(writePlayerOwnerBatch).mockResolvedValue(true)
  return reads
}
afterEach(() => { vi.clearAllMocks(); vi.resetAllMocks() })

it('creates telemetry only, fenced against deletion and guest cleanup', async () => {
  const reads = setup(() => null)
  await recordDrivingTime(config, guest, [{ minute, ms: 2000 }], now)
  expect(reads).toEqual(['progress', 'driving-time'])
  const operations = vi.mocked(writePlayerOwnerBatch).mock.calls[0]?.[2]
  expect(operations?.[0]).toMatchObject({ operationType: 'Create', resourceBody: { id: deletionJobId, userId: guest } })
  expect(operations?.[1]).toEqual({ operationType: 'Delete', id: deletionJobId })
  expect(operations?.[2]).toMatchObject({ operationType: 'Patch', id: 'guest-identity' })
  expect(operations?.[3]).toMatchObject({ operationType: 'Create', resourceBody: {
    id: 'driving-time', userId: guest, ttl: 32 * 86_400,
    days: [{ day: now / 86_400_000, ms: 2000 }], minutes: [{ minute, ms: 2000 }],
  } })
  expect(operations?.some(op => 'id' in op && op.id === 'progress')).toBe(false)
})

it('re-reads on a competing write and applies only the remaining delta', async () => {
  const saved = mergeDrivingTime(guest, null, [{ minute, ms: 4000 }], now)
  let reads = 0
  setup(() => ++reads === 1 ? null : { ...saved, _etag: 'winner' })
  vi.mocked(writePlayerOwnerBatch).mockResolvedValueOnce(false).mockResolvedValueOnce(true)
  await recordDrivingTime(config, guest, [{ minute, ms: 6000 }], now)
  const second = vi.mocked(writePlayerOwnerBatch).mock.calls[1]?.[2]
  expect(second?.at(-1)).toMatchObject({ operationType: 'Replace', ifMatch: 'winner', resourceBody: {
    days: [{ day: now / 86_400_000, ms: 6000 }], minutes: [{ minute, ms: 6000 }],
  } })
  expect(requireAccountNotDeleting).toHaveBeenCalledOnce()
})

it('never creates missing profiles or overwrites malformed telemetry', async () => {
  setup(() => null, null)
  await expect(recordDrivingTime(config, guest, [{ minute, ms: 1 }], now)).rejects.toMatchObject({ status: 409 })
  setup(() => ({ id: 'driving-time', kind: 'driving-time', userId: guest, _etag: 'e', days: [], minutes: [{ minute, ms: 1 }] }))
  await expect(recordDrivingTime(config, guest, [{ minute, ms: 1 }], now)).rejects.toThrow('Invalid driving time totals.')
  expect(writePlayerOwnerBatch).not.toHaveBeenCalled()
})

it('stops if deletion wins the transaction and bounds repeated conflicts', async () => {
  setup(() => null)
  vi.mocked(writePlayerOwnerBatch).mockResolvedValue(false)
  vi.mocked(requireAccountNotDeleting).mockRejectedValueOnce(new Error('Deleting'))
  await expect(recordDrivingTime(config, guest, [{ minute, ms: 1 }], now)).rejects.toThrow('Deleting')
  vi.mocked(writePlayerOwnerBatch).mockClear()
  await expect(recordDrivingTime(config, guest, [{ minute, ms: 1 }], now)).rejects.toMatchObject({ status: 409 })
  expect(writePlayerOwnerBatch).toHaveBeenCalledTimes(4)
})

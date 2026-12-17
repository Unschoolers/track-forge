import { beforeEach, expect, it, vi } from 'vitest'
import { registerCupOwner, readCupOwnerInventory, cupOwnerInventoryId, cupOwnerRewardFence, markCupOwnerErasure, markCupCompletionChecked } from '../../src/cups/cupOwnerInventory.js'
import { FIRST_PARTITIONED_CUP_WEEK } from '../../src/cups/cupStorageLocation.js'
import { cosmosContainer } from '../../src/infrastructure/cloudCosmos.js'
import { writePlayerOwnerBatch } from '../../src/infrastructure/playerOwnerBatch.js'
import { requireAccountNotDeleting } from '../../src/account/accountDeletionStore.js'
import { readProgress } from '../../src/progression/repository.js'
import type { ApiConfig } from '../../src/infrastructure/config.js'
import type { OperationInput } from '@azure/cosmos'

vi.mock('../../src/infrastructure/cloudCosmos.js', () => ({ cosmosContainer: vi.fn() }))
vi.mock('../../src/infrastructure/playerOwnerBatch.js', () => ({ writePlayerOwnerBatch: vi.fn() }))
vi.mock('../../src/account/accountDeletionStore.js', () => ({ requireAccountNotDeleting: vi.fn() }))
vi.mock('../../src/progression/repository.js', () => ({ readProgress: vi.fn() }))

const config = {} as ApiConfig
const ref = { userId: '111', week: FIRST_PARTITIONED_CUP_WEEK }
const id = cupOwnerInventoryId(ref.week)
type Row = Record<string, unknown> & { id: string; _etag: string }
const rows = new Map<string, Row>()
let version = 0

function apply(operations: OperationInput[]) {
  const staged = new Map(rows)
  for (const operation of operations) {
    if (operation.operationType === 'Create') {
      const document = operation.resourceBody as unknown as Row
      if (staged.has(document.id)) return false
      staged.set(document.id, { ...document, _etag: String(++version) })
    } else if (operation.operationType === 'Replace' || operation.operationType === 'Patch') {
      const current = staged.get(operation.id)
      if (!current || current._etag !== operation.ifMatch) return false
      if (operation.operationType === 'Patch' && (current.erased || current.accountDeletionRequestedAt)) return false
      const document = operation.operationType === 'Replace' ? operation.resourceBody as unknown as Row : current
      staged.set(operation.id, { ...document, _etag: String(++version) })
    } else if (operation.operationType === 'Delete') {
      if (!staged.delete(operation.id)) return false
    } else throw new Error('Unexpected owner operation')
  }
  rows.clear()
  for (const [key, value] of staged) rows.set(key, value)
  return true
}
beforeEach(() => {
  vi.resetAllMocks()
  rows.clear()
  version = 0
  rows.set('progress', { id: 'progress', _etag: 'initial', revision: 1 })
  vi.mocked(cosmosContainer).mockReturnValue({
    item: (key: string) => ({ read: async () => ({ resource: rows.get(key) }) }),
  } as unknown as ReturnType<typeof cosmosContainer>)
  vi.mocked(readProgress).mockImplementation(async () => rows.get('progress') as unknown as Awaited<ReturnType<typeof readProgress>>)
  vi.mocked(writePlayerOwnerBatch).mockImplementation(async (_config, user, operations) => {
    expect(user).toBe(ref.userId)
    return apply(operations)
  })
})

it('creates one inventory and existing podium candidate in the same owner transaction', async () => {
  await registerCupOwner(config, ref)
  await registerCupOwner(config, ref)
  expect(writePlayerOwnerBatch).toHaveBeenCalledTimes(1)
  expect(rows.get(id)).toMatchObject({ ...ref, kind: 'cup-owner-inventory', ttl: -1 })
  expect(rows.get(`cup-podium:${ref.week}:normal`)).toMatchObject({ ...ref, status: 'pending' })
  expect(rows.get('progress')?._etag).not.toBe('initial')
})

it('cannot register with a progress ETag invalidated by account deletion', async () => {
  vi.mocked(requireAccountNotDeleting).mockImplementation(async () => {
    rows.set('progress', { id: 'progress', _etag: 'deleted', revision: 1, accountDeletionRequestedAt: 1 })
  })
  await expect(registerCupOwner(config, ref)).rejects.toMatchObject({ status: 409 })
  expect(rows.has(id)).toBe(false)
})

it('revokes reward authority before erasure and makes completion acknowledgement idempotent', async () => {
  await registerCupOwner(config, ref)
  await markCupCompletionChecked(config, ref, true, 100)
  await markCupCompletionChecked(config, ref, true, 200)
  expect(await readCupOwnerInventory(config, ref)).toMatchObject({ completionDelivered: true, completionCheckedAt: 100 })
  const stale = await cupOwnerRewardFence(config, ref)
  await markCupOwnerErasure(config, ref)
  expect(apply([stale])).toBe(false)
  await expect(cupOwnerRewardFence(config, ref)).rejects.toMatchObject({ status: 410 })
  await expect(registerCupOwner(config, ref)).rejects.toMatchObject({ status: 410 })
  await markCupOwnerErasure(config, ref, true)
  expect(await readCupOwnerInventory(config, ref)).toMatchObject({ erased: true, erasureComplete: true })
})

it('cannot create a dedicated owner inventory when a deletion marker was created after admission', async () => {
  rows.set('account-deletion-v1', { id: 'account-deletion-v1', _etag: 'deleting' })
  await expect(registerCupOwner(config, ref)).rejects.toMatchObject({ status: 409 })
  expect(rows.has(id)).toBe(false)
})

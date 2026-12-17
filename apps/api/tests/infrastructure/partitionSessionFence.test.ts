import { expect, it, vi } from 'vitest'
import type { Container } from '@azure/cosmos'
import { observePartitionSession, requirePartitionSession, transientPartitionFence } from '../../src/infrastructure/partitionSessionFence.js'

function fixture() {
  const batch = vi.fn()
  const container = { items: { batch } } as unknown as Container
  return { container, batch }
}

it('returns the new token only after an atomic transient observation commits', async () => {
  const { container, batch } = fixture()
  batch.mockResolvedValue({ result: [{ statusCode: 201 }, { statusCode: 204 }], headers: { 'x-ms-session-token': 'fresh' } })
  await expect(observePartitionSession(container, 'userId', '123', 'marker')).resolves.toBe('fresh')
  expect(batch).toHaveBeenCalledWith(transientPartitionFence('userId', '123', 'marker'), '123')
})

it('treats only the create conflict as occupied and fails closed on missing token or partial response', async () => {
  const { container, batch } = fixture()
  batch.mockResolvedValueOnce({ result: [{ statusCode: 409 }, { statusCode: 424 }] })
  await expect(observePartitionSession(container, 'userId', '123', 'marker')).resolves.toBeUndefined()
  batch.mockResolvedValueOnce({ result: [{ statusCode: 201 }, { statusCode: 412 }], headers: {} })
  await expect(requirePartitionSession(container, 'userId', '123')).rejects.toThrow('transaction failed')
  batch.mockResolvedValueOnce({ result: [{ statusCode: 201 }, { statusCode: 204 }], headers: {} })
  await expect(requirePartitionSession(container, 'userId', '123')).rejects.toThrow('no Session token')
  batch.mockRejectedValueOnce({ code: 503 })
  batch.mockRejectedValueOnce({ code: 400 })
  await expect(requirePartitionSession(container, 'userId', '123')).rejects.toMatchObject({ code: 400 })
})

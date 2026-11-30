import { expect, it, vi } from 'vitest'
import { CloudActivityQueue } from '@/application/progression/cloudActivityQueue'
import type { CloudProgressPort, CasualActivity } from '@/application/progression/cloudProgress'
import { newQuestLedger } from '@/domain/progression/quests'

const now = 1_700_000_000_000
it('retains activity IDs through failure and restart, without replaying another account', async () => {
  const values = new Map<string, string>()
  const storage = { get: (key: string) => values.get(key) ?? null, set: (key: string, value: string) => { values.set(key, value); return true }, remove: (key: string) => { values.delete(key); return true } }
  const progress = { ledger: newQuestLedger(now), revision: 1, legacyImported: false, ownedOutfits: [], equippedOutfits: {} }
  let userId = 'first'
  const snapshot = () => ({ userId, progress })
  const recordActivity = vi.fn(async (_activity: CasualActivity) => snapshot())
  const cloud = { snapshot, recordActivity } as unknown as CloudProgressPort
  const queue = new CloudActivityQueue(storage, () => 'race-id')
  queue.enqueue('first', now, { kind: 'race', activities: ['finish'] })
  recordActivity.mockRejectedValueOnce(new Error('offline'))
  await expect(queue.flush(cloud, now)).rejects.toThrow('offline')
  userId = 'second'
  const reopened = new CloudActivityQueue(storage)
  await reopened.flush(cloud, now)
  expect(recordActivity).toHaveBeenCalledTimes(1)
  userId = 'first'
  await reopened.flush(cloud, now)
  expect(recordActivity).toHaveBeenLastCalledWith({ id: 'race-id', occurredAt: now, event: { kind: 'race', activities: ['finish'] } })
  await reopened.flush(cloud, now)
  expect(recordActivity).toHaveBeenCalledTimes(2)
})

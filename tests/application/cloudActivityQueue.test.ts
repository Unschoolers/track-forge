import { expect, it, vi } from 'vitest'
import { CloudActivityQueue } from '@/application/progression/cloudActivityQueue'
import type { CloudProgressPort, CasualActivity } from '@/application/progression/cloudProgress'
import { newQuestLedger } from '@/domain/progression/quests'

const now = 1_700_000_000_000

it('keeps queued quests when a storage read fails during enqueue or acknowledgement', async () => {
  let raw: string | null = null
  let readable = true
  const storage = {
    get: () => readable ? raw : null,
    getChecked: () => readable ? { ok: true as const, value: raw } : { ok: false as const },
    set: (_key: string, value: string) => { raw = value; return true },
    remove: () => false,
  }
  let next = 0
  const queue = new CloudActivityQueue(storage, () => `activity-${++next}`)
  const event = { kind: 'race', activities: ['finish'] } as const
  queue.enqueue('player', now, event)
  queue.enqueue('player', now, event)
  const original = raw
  readable = false
  expect(() => queue.enqueue('player', now, event)).toThrow(/read/i)
  expect(raw).toBe(original)

  readable = true
  const submitted: string[] = []
  const cloud = { snapshot: () => ({ userId: 'player', progress: {} }),
    recordActivity: async (entry: CasualActivity) => {
      submitted.push(entry.id)
      if (submitted.length === 1) readable = false
    } } as unknown as CloudProgressPort
  await expect(queue.flush(cloud, now)).rejects.toThrow(/read/i)
  expect(raw).toBe(original)
  readable = true
  const restarted = new CloudActivityQueue(storage)
  await restarted.flush(cloud, now)
  expect(submitted).toEqual(['activity-1', 'activity-1', 'activity-2'])
  expect(restarted.pendingCount('player')).toBe(0)
})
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

it('serializes overlapping flushes and retains newer queued activities after a lost receipt response', async () => {
  const values = new Map<string, string>()
  const storage = { get: (key: string) => values.get(key) ?? null, set: (key: string, value: string) => { values.set(key, value); return true }, remove: (key: string) => { values.delete(key); return true } }
  const snapshot = () => ({ userId: 'player', progress: { ledger: newQuestLedger(now), revision: 1, legacyImported: false, ownedOutfits: [], equippedOutfits: {} } })
  let next = 0
  const queue = new CloudActivityQueue(storage, () => `event-${++next}`)
  const committed = new Set<string>()
  const recordActivity = vi.fn(async (activity: CasualActivity) => { committed.add(activity.id); return snapshot() })
  const cloud = { snapshot, recordActivity } as unknown as CloudProgressPort
  queue.enqueue('player', now, { kind: 'race', activities: ['finish'] })
  let release: (() => void) | undefined
  const gate = new Promise<void>(resolve => { release = resolve })
  recordActivity.mockImplementationOnce(async activity => { committed.add(activity.id); await gate; throw new Error('Lost receipt response') })
  const first = queue.flush(cloud, now)
  expect(queue.flush(cloud, now)).toBe(first)
  await vi.waitFor(() => expect(recordActivity).toHaveBeenCalledOnce())
  queue.enqueue('player', now, { kind: 'race', activities: ['finish'] })
  const failure = expect(first).rejects.toThrow('Lost receipt response')
  release?.()
  await failure
  expect(queue.pendingCount('player')).toBe(2)
  await new CloudActivityQueue(storage).flush(cloud, now)
  expect(recordActivity.mock.calls.map(([activity]) => activity.id)).toEqual(['event-1', 'event-1', 'event-2'])
  expect(committed.size).toBe(2)
  expect(queue.pendingCount('player')).toBe(0)
})

it('keeps rehearsal activities in memory and never flushes live pending work into a rehearsal', async () => {
  const values = new Map<string, string>()
  const storage = { get: (key: string) => values.get(key) ?? null, set: (key: string, value: string) => { values.set(key, value); return true }, remove: (key: string) => values.delete(key) }
  let runId: string | undefined
  let epoch = 1
  let next = 0
  const recordActivity = vi.fn(async () => ({}))
  const cloud = { snapshot: () => ({ userId: 'player', progress: {} }), accountEpoch: () => epoch,
    rehearsalKey: () => runId, recordActivity } as unknown as CloudProgressPort
  const queue = new CloudActivityQueue(storage, () => `event-${++next}`)
  queue.enqueue('player', now, { kind: 'race', activities: ['finish'] })
  const saved = [...values]
  runId = 'run-a'; epoch++
  queue.enqueue('player', now, { kind: 'race', activities: ['finish'] }, runId)
  expect([...values]).toEqual(saved)
  await queue.flush(cloud, now)
  expect(recordActivity).toHaveBeenLastCalledWith({ id: 'event-2', occurredAt: now, event: { kind: 'race', activities: ['finish'] } })
  expect([...values]).toEqual(saved)
  runId = undefined; epoch++
  await queue.flush(cloud, now)
  expect(recordActivity).toHaveBeenLastCalledWith({ id: 'event-1', occurredAt: now, event: { kind: 'race', activities: ['finish'] } })
})

it('rejects a late rehearsal acknowledgement after scope changes', async () => {
  const values = new Map<string, string>()
  const storage = { get: (key: string) => values.get(key) ?? null, set: (key: string, value: string) => { values.set(key, value); return true }, remove: (key: string) => values.delete(key) }
  let runId: string | undefined = 'run-a'
  let epoch = 1
  let release: (() => void) | undefined
  const gate = new Promise<void>(resolve => { release = resolve })
  const cloud = { snapshot: () => ({ userId: 'player', progress: {} }), accountEpoch: () => epoch,
    rehearsalKey: () => runId, recordActivity: async () => { await gate; return {} } } as unknown as CloudProgressPort
  const queue = new CloudActivityQueue(storage, () => 'event')
  queue.enqueue('player', now, { kind: 'race', activities: ['finish'] }, runId)
  const pending = queue.flush(cloud, now)
  runId = undefined; epoch++
  release?.()
  await expect(pending).rejects.toThrow('Account changed.')
  expect(values.size).toBe(0)
})

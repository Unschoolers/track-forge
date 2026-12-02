import { describe, expect, it, vi } from 'vitest'
import { CloudRewardQueue } from '@/application/progression/cloudRewardQueue'
import type { CloudProgressPort } from '@/application/progression/cloudProgress'
import { weeklyCupId } from '@/domain/race/cupLeaderboard'
import type { WeeklyRewardSubmission } from '@/domain/progression/rewards'

const completedAt = Date.UTC(2026, 10, 30)
const week = weeklyCupId(completedAt)
const submission: WeeklyRewardSubmission = { completedAt, run: { board: 'weekly-v1', week, difficulty: 'hard', car: 'blue',
  rounds: Array.from({ length: 3 }, () => ({ points: 10, timeMs: 20000 })) } }

function fixture() {
  const data = new Map<string, string>()
  const storage = { get: (key: string) => data.get(key) ?? null,
    set: (key: string, value: string) => { data.set(key, value); return true }, remove: (key: string) => data.delete(key) }
  let owner = '111'
  let epoch = 0
  const submitWeeklyReward = vi.fn(async (_submission: WeeklyRewardSubmission) => {})
  const cloud = { snapshot: () => ({ userId: owner }), accountEpoch: () => epoch, submitWeeklyReward } as unknown as CloudProgressPort
  return { storage, cloud, submitWeeklyReward, switchAccount: (next: string) => { owner = next; epoch++ } }
}

describe('weekly reward outbox', () => {
  it('survives restart and a lost acknowledgement without losing or duplicating a completion', async () => {
    const f = fixture()
    const first = new CloudRewardQueue(f.storage)
    first.enqueue('111', submission)
    first.enqueue('111', submission)
    f.submitWeeklyReward.mockRejectedValueOnce(new Error('Connection lost'))
    await expect(first.flush(f.cloud)).rejects.toThrow('Connection lost')
    const restarted = new CloudRewardQueue(f.storage)
    expect(restarted.pendingCount('111')).toBe(1)
    expect(await restarted.flush(f.cloud)).toBe(1)
    expect(restarted.pendingCount('111')).toBe(0)
    restarted.enqueue('111', submission)
    expect(await restarted.flush(f.cloud)).toBe(0)
    expect(f.submitWeeklyReward).toHaveBeenCalledTimes(2)
  })
  it('never submits a remembered account reward under another account', async () => {
    const f = fixture()
    const queue = new CloudRewardQueue(f.storage)
    queue.enqueue('111', submission)
    f.switchAccount('222')
    expect(await queue.flush(f.cloud)).toBe(0)
    expect(queue.pendingCount('111')).toBe(1)
    f.switchAccount('111')
    f.submitWeeklyReward.mockImplementationOnce(async () => { f.switchAccount('222') })
    await expect(queue.flush(f.cloud)).rejects.toThrow('Account changed')
    expect(queue.pendingCount('111')).toBe(1)
    f.switchAccount('111')
    expect(await queue.flush(f.cloud)).toBe(1)
  })
  it('does not silently drop a completion when storage is unavailable', () => {
    const f = fixture()
    const queue = new CloudRewardQueue({ ...f.storage, set: () => false })
    expect(() => queue.enqueue('111', submission)).toThrow('Could not save pending reward')
  })
})

import type { KeyValueStore } from '@/application/ports/storage'
import type { CasualActivity, CloudProgressPort } from './cloudProgress'
import { periodIds, type QuestEvent } from '@/domain/progression/quests'

/** Stable IDs survive connection failures and restarts; never replay into another account. */
export class CloudActivityQueue {
  constructor(private readonly storage: KeyValueStore, private readonly createId: () => string = () => crypto.randomUUID()) {}
  private key(userId: string) { return 'trackforge-cloud-activity-v1:' + userId }
  private read(userId: string): CasualActivity[] {
    const raw = this.storage.get(this.key(userId))
    if (!raw) return []
    const entries: unknown = JSON.parse(raw)
    if (!Array.isArray(entries)) throw new Error('Invalid pending cloud activity storage.')
    return entries as CasualActivity[]
  }
  private save(userId: string, entries: CasualActivity[]) {
    if (!this.storage.set(this.key(userId), JSON.stringify(entries))) throw new Error('Could not save pending cloud activity.')
  }
  pendingCount(userId: string): number { return this.read(userId).length }
  enqueue(userId: string, occurredAt: number, event: QuestEvent) {
    const entries = this.read(userId)
    if (entries.length >= 1000) throw new Error('Cloud activity queue is full. Synchronize before continuing.')
    this.save(userId, [...entries, { id: this.createId(), occurredAt, event }])
  }
  async flush(cloud: CloudProgressPort, now: number, signal?: AbortSignal, report?: (done: number, total: number) => void): Promise<number> {
    const userId = cloud.snapshot()?.userId
    if (!userId || !cloud.snapshot()?.progress || !cloud.recordActivity) return 0
    const epoch = cloud.accountEpoch?.()
    let expired = 0
    const activities = this.read(userId)
    let done = 0
    report?.(0, activities.length)
    for (const activity of activities) {
      signal?.throwIfAborted()
      if (cloud.accountEpoch?.() !== epoch || cloud.snapshot()?.userId !== userId) throw new Error('Account changed.')
      // Daily quests expire at UTC midnight; do not credit yesterday to today.
      if (periodIds(activity.occurredAt).daily !== periodIds(now).daily) expired++
      else if (signal) await cloud.recordActivity(activity, signal)
      else await cloud.recordActivity(activity)
      signal?.throwIfAborted()
      if (cloud.accountEpoch?.() !== epoch || cloud.snapshot()?.userId !== userId) throw new Error('Account changed.')
      this.save(userId, this.read(userId).filter(entry => entry.id !== activity.id))
      report?.(++done, activities.length)
    }
    return expired
  }
}

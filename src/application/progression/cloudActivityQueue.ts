import { AccountSyncFlight, type AccountSyncScope } from './accountSyncFlight'
import type { KeyValueStore } from '@/application/ports/storage'
import type { CasualActivity, CloudProgressPort } from './cloudProgress'
import { periodIds, type QuestEvent } from '@/domain/progression/quests'

/** Stable IDs survive connection failures and restarts; never replay into another account. */
export class CloudActivityQueue {
  private readonly flight = new AccountSyncFlight<number>('Another account activity synchronization is finishing.')
  private rehearsal: { owner: string; runId: string; entries: CasualActivity[] } | undefined
  constructor(private readonly storage: KeyValueStore, private readonly createId: () => string = () => crypto.randomUUID()) {}
  private key(userId: string) { return `trackforge-cloud-activity-v2:${userId}` }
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
  private rehearsalEntries(owner: string, runId: string): CasualActivity[] {
    if (this.rehearsal?.owner !== owner || this.rehearsal.runId !== runId)
      this.rehearsal = { owner, runId, entries: [] }
    return this.rehearsal.entries
  }
  pendingCount(userId: string, runId?: string): number {
    return runId ? this.rehearsalEntries(userId, runId).length : this.read(userId).length
  }
  enqueue(userId: string, occurredAt: number, event: QuestEvent, runId?: string) {
    const entries = runId ? this.rehearsalEntries(userId, runId) : this.read(userId)
    if (entries.length >= 1000) throw new Error('Cloud activity queue is full. Synchronize before continuing.')
    const next = [...entries, { id: this.createId(), occurredAt, event }]
    if (runId) this.rehearsal = { owner: userId, runId, entries: next }
    else this.save(userId, next)
  }
  flush(cloud: CloudProgressPort, now: number, signal?: AbortSignal, report?: (done: number, total: number) => void): Promise<number> {
    const owner = cloud.snapshot()?.userId
    const epoch = cloud.accountEpoch?.()
    if (!owner || !cloud.snapshot()?.progress || !cloud.recordActivity) return Promise.resolve(0)
    const runId = cloud.rehearsalKey?.()
    const scope = { owner, epoch }
    return this.flight.run(scope, () => this.run(cloud, scope, now, signal, report, runId))
  }
  private async run(cloud: CloudProgressPort, { owner: userId, epoch }: AccountSyncScope, now: number,
    signal?: AbortSignal, report?: (done: number, total: number) => void, runId?: string): Promise<number> {
    const recordActivity = cloud.recordActivity
    if (!recordActivity) throw new Error('Cloud activity unavailable.')
    let expired = 0
    const activities = runId ? this.rehearsalEntries(userId, runId) : this.read(userId)
    let done = 0
    report?.(0, activities.length)
    for (const activity of activities) {
      signal?.throwIfAborted()
      if (cloud.accountEpoch?.() !== epoch || cloud.snapshot()?.userId !== userId || cloud.rehearsalKey?.() !== runId) throw new Error('Account changed.')
      // Daily quests expire at UTC midnight; do not credit yesterday to today.
      if (periodIds(activity.occurredAt).daily !== periodIds(now).daily) expired++
      else if (signal) await recordActivity.call(cloud, activity, signal)
      else await recordActivity.call(cloud, activity)
      signal?.throwIfAborted()
      if (cloud.accountEpoch?.() !== epoch || cloud.snapshot()?.userId !== userId || cloud.rehearsalKey?.() !== runId) throw new Error('Account changed.')
      if (runId) {
        const entries = this.rehearsalEntries(userId, runId).filter(entry => entry.id !== activity.id)
        this.rehearsal = { owner: userId, runId, entries }
      } else this.save(userId, this.read(userId).filter(entry => entry.id !== activity.id))
      report?.(++done, activities.length)
    }
    return expired
  }
}

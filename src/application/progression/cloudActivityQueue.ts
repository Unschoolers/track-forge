import { AccountSyncFlight, type AccountSyncScope } from './accountSyncFlight'
import { readStorageValue, type KeyValueStore } from '@/application/ports/storage'
import type { CasualActivity, CloudProgressPort } from './cloudProgress'
import { periodIds, type QuestEvent } from '@/domain/progression/quests'

interface ActivityFlushScope extends AccountSyncScope { readonly runId: string | undefined }
interface ActivityFlushOptions {
  readonly now: number
  readonly signal: AbortSignal | undefined
  readonly report: ((done: number, total: number) => void) | undefined
}

/** Stable IDs survive connection failures and restarts; never replay into another account. */
export class CloudActivityQueue {
  private readonly flight = new AccountSyncFlight<number>('Another account activity synchronization is finishing.')
  private rehearsal: { owner: string; runId: string; entries: CasualActivity[] } | undefined
  constructor(private readonly storage: KeyValueStore, private readonly createId: () => string = () => crypto.randomUUID()) {}
  private key(userId: string) { return `trackforge-cloud-activity-v2:${userId}` }
  private read(userId: string): CasualActivity[] {
    const raw = readStorageValue(this.storage, this.key(userId))
    if (raw === undefined) throw new Error('Could not read pending cloud activities.')
    if (raw === null) return []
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
    const runId = cloud.rehearsalKey?.()
    const owner = cloud.snapshot()?.userId
    const epoch = cloud.accountEpoch?.()
    if (!owner || !cloud.snapshot()?.progress || !cloud.recordActivity) return Promise.resolve(0)
    const scope = { owner, epoch, runId }
    return this.flight.run(scope, () => this.run(cloud, scope, { now, signal, report }))
  }

  private checkScope(cloud: CloudProgressPort, scope: ActivityFlushScope): void {
    if (cloud.rehearsalKey?.() !== scope.runId || cloud.accountEpoch?.() !== scope.epoch ||
        cloud.snapshot()?.userId !== scope.owner) throw new Error('Account changed.')
  }

  private acknowledge({ owner, runId }: ActivityFlushScope, id: string): void {
    if (runId) {
      const entries = this.rehearsalEntries(owner, runId).filter(entry => entry.id !== id)
      this.rehearsal = { owner, runId, entries }
    } else this.save(owner, this.read(owner).filter(entry => entry.id !== id))
  }

  private async run(cloud: CloudProgressPort, scope: ActivityFlushScope, { now, signal, report }: ActivityFlushOptions): Promise<number> {
    const recordActivity = cloud.recordActivity
    if (!recordActivity) throw new Error('Cloud activity unavailable.')
    let expired = 0
    const activities = scope.runId ? this.rehearsalEntries(scope.owner, scope.runId) : this.read(scope.owner)
    let done = 0
    report?.(0, activities.length)
    for (const activity of activities) {
      signal?.throwIfAborted()
      this.checkScope(cloud, scope)
      // Daily quests expire at UTC midnight; do not credit yesterday to today.
      if (periodIds(activity.occurredAt).daily !== periodIds(now).daily) expired++
      else if (signal) await recordActivity.call(cloud, activity, signal)
      else await recordActivity.call(cloud, activity)
      signal?.throwIfAborted()
      this.checkScope(cloud, scope)
      this.acknowledge(scope, activity.id)
      report?.(++done, activities.length)
    }
    return expired
  }
}

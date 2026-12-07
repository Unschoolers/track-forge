import type { KeyValueStore } from '@/application/ports/storage'
import type { CloudProgressPort } from './cloudProgress'
import { isWeeklyCupId } from '@/domain/race/cupLeaderboard'
import { decodeWeeklyRewardSubmission, type WeeklyRewardSubmission } from '@/domain/progression/rewards'

/** Private completion outbox; no name, public publication or inventory data.
 * Never expires a pending reward merely because a championship ended. */
export class CloudRewardQueue {
  private active: { owner: string; epoch: number | undefined; promise: Promise<number> } | undefined
  constructor(private readonly storage: KeyValueStore) {}
  private key(owner: string) { return 'trackforge-reward-outbox-v1:' + owner }
  private read(owner: string): { pending: WeeklyRewardSubmission[]; accepted: number[] } {
    const raw = this.storage.get(this.key(owner))
    if (!raw) return { pending: [], accepted: [] }
    const data = JSON.parse(raw) as { pending?: unknown; accepted?: unknown }
    if (!data || !Array.isArray(data.pending) || !Array.isArray(data.accepted) || !data.accepted.every(isWeeklyCupId)) throw new Error('Invalid pending reward storage.')
    const pending = data.pending.map(value => {
      const decoded = decodeWeeklyRewardSubmission(value)
      if (!decoded) throw new Error('Invalid pending reward completion.')
      return decoded
    })
    return { pending, accepted: data.accepted }
  }
  private save(owner: string, items: { pending: WeeklyRewardSubmission[]; accepted: number[] }) {
    if (!this.storage.set(this.key(owner), JSON.stringify(items))) throw new Error('Could not save pending reward.')
  }
  pendingCount(owner: string): number { return this.read(owner).pending.length }
  enqueue(owner: string, submission: WeeklyRewardSubmission): void {
    const valid = decodeWeeklyRewardSubmission(submission)
    if (!valid || !isWeeklyCupId(valid.run.week)) throw new Error('Invalid weekly reward completion.')
    const items = this.read(owner)
    if (items.accepted.includes(valid.run.week) || items.pending.some(item => item.run.week === valid.run.week)) return
    this.save(owner, { ...items, pending: [...items.pending, valid] })
  }
  flush(cloud: CloudProgressPort, signal?: AbortSignal): Promise<number> {
    const owner = cloud.snapshot()?.userId
    const epoch = cloud.accountEpoch?.()
    if (!owner || !cloud.submitWeeklyReward) return Promise.resolve(0)
    if (this.active) {
      if (this.active.owner === owner && this.active.epoch === epoch) return this.active.promise
      return Promise.reject(new Error('Another account reward synchronization is finishing.'))
    }
    const promise = Promise.resolve().then(async () => {
      let delivered = 0
      const check = () => {
        signal?.throwIfAborted()
        if (cloud.snapshot()?.userId !== owner || cloud.accountEpoch?.() !== epoch) throw new Error('Account changed.')
      }
      for (const submission of this.read(owner).pending) {
        check()
        const week = submission.run.week
        if (!isWeeklyCupId(week)) throw new Error('Invalid pending reward week.')
        if (!cloud.submitWeeklyReward) throw new Error('Weekly reward submission is unavailable.')
        await cloud.submitWeeklyReward(submission, signal)
        check()
        const state = this.read(owner)
        this.save(owner, { pending: state.pending.filter(item => item.run.week !== submission.run.week),
          accepted: [...new Set([...state.accepted, week])] })
        delivered++
      }
      return delivered
    })
    this.active = { owner, epoch, promise }
    const clear = () => { if (this.active?.promise === promise) this.active = undefined }
    void promise.then(clear, clear)
    return promise
  }
}

import { RACE_TICK_SECONDS } from '@/domain/race/raceEngine'

export interface DrivingMinute { readonly minute: number; readonly ms: number }
export interface DrivingOwner { readonly userId: string; readonly epoch: number }
interface Bucket { ms: number; sent: number; attempts: number }
interface Dependencies {
  readonly owner: () => DrivingOwner | undefined
  readonly send: (owner: DrivingOwner, minutes: readonly DrivingMinute[]) => Promise<void>
  readonly now?: () => number
  readonly failed?: () => void
}

const MINUTE = 60_000
const TICK_MS = 1000 * RACE_TICK_SECONDS
const RETAIN_MINUTES = 10
const MAX_ATTEMPTS = 3
const BATCH_MINUTES = 5
const RETRY_MS = 30_000
const sameOwner = (a: DrivingOwner | undefined, b: DrivingOwner | undefined) =>
  a?.userId === b?.userId && a?.epoch === b?.epoch

/** Keeps cumulative simulation time for the current account in memory only. */
export class DrivingTimeRecorder {
  private owner: DrivingOwner | undefined
  private readonly buckets = new Map<number, Bucket>()
  private pending: object | undefined
  private flushPending = false
  private minute: number | undefined
  private nextBatch: number | undefined
  private retryTimer: ReturnType<typeof setTimeout> | undefined

  constructor(private readonly dependencies: Dependencies) {}

  private scope(): DrivingOwner | undefined {
    const owner = this.dependencies.owner()
    if (!sameOwner(owner, this.owner)) {
      this.owner = owner
      this.buckets.clear()
      this.pending = undefined
      this.flushPending = false
      this.minute = undefined
      this.nextBatch = undefined
      clearTimeout(this.retryTimer)
      this.retryTimer = undefined
    }
    return owner
  }

  /** Called once per simulation advance, with the number of actual fixed ticks. */
  recordTicks(ticks: number): void {
    if (!Number.isSafeInteger(ticks) || ticks <= 0) return
    const owner = this.scope()
    if (!owner) return
    const now = (this.dependencies.now ?? Date.now)()
    const minute = Math.floor(now / MINUTE)
    if (minute !== this.minute) {
      this.minute = minute
      this.nextBatch ??= minute + BATCH_MINUTES
      for (const key of this.buckets.keys()) {
        if (key < minute - RETAIN_MINUTES || key > minute) this.buckets.delete(key)
      }
    }
    const duration = ticks * TICK_MS
    const previous = Math.min(duration, now - minute * MINUTE)
    const current = Math.max(0, previous)
    if (current > 0) this.add(minute, current)
    if (duration > current && minute > 0) this.add(minute - 1, duration - current)
    if (this.nextBatch !== undefined && minute >= this.nextBatch) {
      this.nextBatch = minute + BATCH_MINUTES
      this.flush()
    }
  }

  private add(minute: number, ms: number): void {
    const bucket = this.buckets.get(minute) ?? { ms: 0, sent: 0, attempts: 0 }
    bucket.ms = Math.min(MINUTE, bucket.ms + ms)
    this.buckets.set(minute, bucket)
  }

  flush(): void {
    const owner = this.scope()
    if (!owner) return
    if (this.pending) { this.flushPending = true; return }
    const minute = Math.floor((this.dependencies.now ?? Date.now)() / MINUTE)
    const rows = [...this.buckets].flatMap(([key, bucket]) => {
      const ms = Math.min(MINUTE, Math.floor(bucket.ms + 1e-6))
      return key >= minute - RETAIN_MINUTES && key <= minute && ms > bucket.sent && bucket.attempts < MAX_ATTEMPTS ? [{ minute: key, ms }] : []
    })
    if (!rows.length) return
    clearTimeout(this.retryTimer)
    this.retryTimer = undefined
    const ticket = {}
    this.pending = ticket
    void Promise.resolve().then(() => {
      if (!sameOwner(this.scope(), owner)) return
      for (const row of rows) {
        const bucket = this.buckets.get(row.minute)
        if (bucket) bucket.attempts++
      }
      return this.dependencies.send(owner, rows)
    }).then(() => {
      if (this.pending !== ticket || !sameOwner(this.scope(), owner)) return
      for (const row of rows) {
        const bucket = this.buckets.get(row.minute)
        if (bucket) { bucket.sent = Math.max(bucket.sent, row.ms); bucket.attempts = 0 }
      }
      this.pending = undefined
      if (this.flushPending) { this.flushPending = false; this.flush() }
    }, () => {
      if (this.pending !== ticket || !sameOwner(this.scope(), owner)) return
      this.pending = undefined
      this.flushPending = false
      this.dependencies.failed?.()
      if (rows.some(row => (this.buckets.get(row.minute)?.attempts ?? MAX_ATTEMPTS) < MAX_ATTEMPTS)) {
        this.retryTimer = setTimeout(() => {
          this.retryTimer = undefined
          if (sameOwner(this.scope(), owner)) this.flush()
        }, RETRY_MS)
      }
    })
  }
}

import { createHmac, randomBytes } from 'node:crypto'

export interface Rate {
  readonly perMinute: number
  readonly burst: number
}

const MINUTE_MS = 60_000
const SECOND_MS = 1000
const MAX_KEYS = 16_384
const KEY_BYTES = 32

/** Token bucket represented by the time all consumed tokens will be replenished.
 * Keep only process-local keyed digests, with bounded least-recently-used storage.
 * Eviction restarts a bucket. The independent in-flight caps still apply. */
export class RequestBudget {
  private readonly refillAt = new Map<string, number>()
  private readonly secret = randomBytes(KEY_BYTES)

  constructor(private readonly capacity = MAX_KEYS) {}

  retrySeconds(scope: string, identity: string, rate: Rate, now: number): number {
    const key = createHmac('sha256', this.secret).update(scope).update(':').update(identity).digest('base64url')
    const interval = MINUTE_MS / rate.perMinute
    const previous = this.refillAt.get(key) ?? now
    const next = Math.max(previous, now) + interval
    const wait = next - now - interval * rate.burst
    this.refillAt.delete(key)
    if (this.refillAt.size >= this.capacity) {
      const oldest = this.refillAt.keys().next()
      if (!oldest.done) this.refillAt.delete(oldest.value)
    }
    // A refused request must never extend the player's wait.
    this.refillAt.set(key, wait > 0 ? previous : next)
    return wait > 0 ? Math.ceil(wait / SECOND_MS) : 0
  }
}

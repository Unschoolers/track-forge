import type { FrameRateLimit } from '@/application/ports/storage'

const MS_PER_SECOND = 1000
// Absorb display timestamp rounding and small vsync jitter without losing a frame.
const VSYNC_TOLERANCE_MS = 0.75

/** One presentation per eligible vsync, with no accumulated catch-up frames. */
export class FramePacer {
  private deadline: number | undefined
  private limit: FrameRateLimit | undefined

  reset(): void {
    this.deadline = undefined
  }

  shouldRender(time: number, limit: FrameRateLimit): boolean {
    const interval = MS_PER_SECOND / limit
    if (this.limit !== limit || this.deadline === undefined) {
      this.limit = limit
      this.deadline = time + interval
      return true
    }
    const remaining = time - this.deadline
    if (remaining < -VSYNC_TOLERANCE_MS) return false
    // Keep phase on regular vsyncs (including non-divisible refresh rates).
    // A missed deadline never triggers a burst of catch-up draws.
    this.deadline = remaining >= interval ? time + interval : this.deadline + interval
    return true
  }
}

import { HTTP_STATUS } from '../http/httpStatus.js'
import { HttpError } from '../http/http.js'
import { ReplayProofRejected } from './replayErrors.js'

/** Per-process fail-fast circuit. One probe after cooldown; late completions
 * from an earlier generation cannot close an opened circuit. */
export class VerifierCircuit {
  private generation = 0
  private retryAt: number | undefined
  private probing = false
  constructor(private readonly now: () => number = Date.now) {}

  async run<T>(operation: () => Promise<T>): Promise<T> {
    if (this.retryAt !== undefined) {
      if (this.now() < this.retryAt || this.probing) throw new HttpError(HTTP_STATUS.serviceUnavailable, 'Race verification temporarily unavailable.')
      this.probing = true
    }
    const generation = this.generation
    try {
      const result = await operation()
      this.healthy(generation)
      return result
    } catch (error) {
      if (error instanceof ReplayProofRejected) {
        this.healthy(generation)
        throw error
      }
      if (this.generation === generation) {
        this.generation++
        this.probing = false
        this.retryAt = this.now() + (error instanceof HttpError && error.status === 429 ? 1000 : 15_000)
      }
      throw error
    }
  }

  private healthy(generation: number): void {
    if (generation !== this.generation) return
    this.retryAt = undefined
    this.probing = false
  }
}

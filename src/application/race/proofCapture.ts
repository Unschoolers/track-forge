import { ReplayControls, MAX_REPLAY_BYTES, REPLAY_VERSION, replayRandom, type ReplayControl, type ReplaySetup } from '@/domain/race/replayContract'
import type { DriverInput } from '@/domain/race/raceState'

export type ProofCaptureResult =
  | { readonly status: 'recording' }
  | { readonly status: 'unavailable'; readonly reason: string }
  | { readonly status: 'complete'; readonly controls: readonly ReplayControl[] }

export class ProofCapture {
  readonly random: ReturnType<typeof replayRandom>
  private readonly tape = new ReplayControls()
  private recoveryPending = false
  private ticks = 0
  private result: ProofCaptureResult = { status: 'recording' }

  constructor(setup: ReplaySetup) { this.random = replayRandom(setup.seed) }

  acceptedRecovery(): void {
    if (this.result.status !== 'recording') return
    if (this.recoveryPending) this.invalidate('Multiple accepted recoveries in one tick cannot be encoded.')
    else this.recoveryPending = true
  }

  record(input: DriverInput, tick: number): void {
    if (this.result.status !== 'recording') return
    if (tick !== this.ticks + 1) {
      this.invalidate('Race tick sequence changed.')
      return
    }
    try {
      this.tape.append(input.steering, input.throttle, input.braking, this.recoveryPending)
      this.ticks++
      this.recoveryPending = false
    } catch (error) {
      this.invalidate(error instanceof Error ? error.message : 'Invalid race proof input.')
    }
  }

  finish(legal: boolean): void {
    if (this.result.status !== 'recording') return
    if (!legal || !this.ticks || this.recoveryPending) {
      this.invalidate('Race did not produce a complete legal input tape.')
      return
    }
    const controls = this.tape.snapshot()
    // The tape contains ASCII JSON numbers and punctuation. Include the UUID
    // envelope overhead, not just the controls, in the transport size limit.
    const bytes = JSON.stringify({ version: REPLAY_VERSION, sessionId: '0'.repeat(36), controls }).length
    if (bytes > MAX_REPLAY_BYTES) this.invalidate('Race proof exceeds size limit.')
    else this.result = { status: 'complete', controls }
  }

  snapshot(): ProofCaptureResult {
    return this.result.status === 'complete'
      ? { status: 'complete', controls: this.result.controls.map(row => [...row]) }
      : this.result
  }

  private invalidate(reason: string): void { this.result = { status: 'unavailable', reason } }
}

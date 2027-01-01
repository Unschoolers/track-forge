import { DEFAULT_DRIFT_BUILD, type DriftBuild } from '@/domain/race/driftBuild'
import { DRIFT_PUBLICATION_PROOF_VERSION, type DriftPublicationProof } from '@/domain/race/driftPublicationProof'
import type { DriftRun } from '@/domain/race/driftRun'
import type { DriftTrialInputCapture } from '@/domain/race/driftTrial'
import type { DriverInput } from '@/domain/race/raceState'
import { MAX_REPLAY_BYTES, ReplayControls } from '@/domain/race/replayContract'
import type { CarId } from '@/domain/model'

/** One tape of applied inputs per attempt for Solo verification and eligible creator publication. */
export class DriftPublicationCapture implements DriftTrialInputCapture {
  private tape: ReplayControls | undefined
  private recovery = false
  private finish: DriftPublicationProof | undefined

  constructor(private readonly car: CarId, private readonly build: DriftBuild = DEFAULT_DRIFT_BUILD) {}

  reset(): void {
    this.tape = new ReplayControls()
    this.recovery = false
    this.finish = undefined
  }

  recover(): void {
    if (this.recovery) this.tape = undefined
    this.recovery = true
  }

  tick({ steering, throttle, braking }: DriverInput, status: DriftRun['status']): void {
    if (!this.tape) return
    try {
      this.tape.append(steering, throttle, braking, this.recovery)
      this.recovery = false
      if (status === 'finished') this.complete(this.tape)
    } catch {
      this.tape = undefined
    }
  }

  private complete(tape: ReplayControls): void {
    const finish: DriftPublicationProof = { version: DRIFT_PUBLICATION_PROOF_VERSION, car: this.car, build: this.build, controls: tape.snapshot() }
    // The proof has only ASCII property names and numeric values.
    if (JSON.stringify(finish).length <= MAX_REPLAY_BYTES) this.finish = finish
    this.tape = undefined
  }

  completed(): DriftPublicationProof | undefined { return this.finish }
}

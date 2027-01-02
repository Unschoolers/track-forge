import type { AppSnapshot, DriftOverlay } from '../appState'
import type { KeyValueStore } from '../ports/storage'
import type { CloudProgressPort } from './cloudProgressWire'
import { CloudHttpError } from './cloudHttp'
import { definitiveCareerFailure, PendingFinishRecovery } from './careerFinishRecovery'
import { decodePendingDrift, driftProofLayout, hasNewerDriftProof, type DriftVerification, type SoloDriftFinish, type SoloDriftReceipt } from './soloDriftTransport'
import { DEFAULT_DRIFT_BUILD, type DriftBuild } from '@/domain/race/driftBuild'
import type { DriftPublicationProof } from '@/domain/race/driftPublicationProof'
import type { Layout } from '@/domain/race/driftLayouts'
import type { CarId } from '@/domain/carId'
import { driftPlayerId } from '../race/driftAccess'

interface StateAccess {
  snapshot(): AppSnapshot
  update(state: AppSnapshot): void
}

interface Attempt {
  readonly owner: string
  readonly epoch: number | undefined
  readonly layout: Layout
  readonly car: CarId
  readonly build: DriftBuild
  readonly abort: AbortController
  raceId?: string
  problem?: string
}

function unavailable(message: string): DriftVerification {
  return { kind: 'unavailable', message }
}

const CONTENT_TOO_LARGE = 413

function definitive(error: unknown): boolean {
  return definitiveCareerFailure(error) || (error instanceof CloudHttpError && error.status === CONTENT_TOO_LARGE)
}

/** Only a live Solo start can authorize a new replay. Saved online finishes keep their original ticket. */
export class SoloDriftProgress {
  private readonly recovery: PendingFinishRecovery<SoloDriftFinish, SoloDriftReceipt>
  private attempt: Attempt | undefined
  private stopped = false

  constructor(private readonly cloud: CloudProgressPort | undefined, storage: KeyValueStore | undefined,
    private readonly online: () => boolean, private readonly state: StateAccess) {
    const client = cloud?.soloDrift
    this.recovery = new PendingFinishRecovery<SoloDriftFinish, SoloDriftReceipt>(storage, cloud, online,
      (owner, receipt, rejected) => this.settle(owner, receipt, rejected), {
        key: 'trackforge-solo-drift-pending-v1', decode: decodePendingDrift, hasNewerVersion: hasNewerDriftProof, definitive,
        send: client?.finish.bind(client),
      })
  }

  begin(owner: string, layout: Layout, car: CarId, build: DriftBuild = DEFAULT_DRIFT_BUILD): void {
    this.cancel()
    const attempt: Attempt = { owner, epoch: this.cloud?.accountEpoch?.(), layout, car, build, abort: new AbortController() }
    this.attempt = attempt
    void this.authorize(attempt)
  }

  restart(): void {
    const current = this.attempt
    if (!current || current.epoch !== this.cloud?.accountEpoch?.()) return
    this.begin(current.owner, current.layout, current.car, current.build)
  }

  private connected(owner: string): boolean {
    const account = this.cloud?.snapshot()
    return !this.stopped && this.online() && !this.cloud?.requiresReconnect?.() &&
      !!account?.progress?.driverProgress && driftPlayerId(account) === owner
  }

  private async authorize(attempt: Attempt): Promise<void> {
    const client = this.cloud?.soloDrift
    const { owner, car, build, abort } = attempt
    if (!client || !this.connected(owner)) {
      attempt.problem = 'Online verification unavailable at the start.'
      return
    }
    try {
      const pending = this.recovery.inFlight()
      if (pending !== undefined) await pending
      if (attempt !== this.attempt || !this.connected(owner) || this.cloud?.accountEpoch?.() !== attempt.epoch) return
      if (this.recovery.blocked(owner)) {
        this.retryPending()
        attempt.problem = 'Verification unavailable while a previous run is pending.'
        return
      }
      const layout = driftProofLayout(attempt.layout)
      attempt.raceId = await client.start({ layout, car, build }, abort.signal)
    } catch {
      attempt.problem = 'Could not verify the start. This run stays local.'
    }
  }

  finish(proof: DriftPublicationProof | undefined): DriftVerification {
    const attempt = this.attempt
    this.cancel()
    if (!attempt || !this.connected(attempt.owner) || attempt.epoch !== this.cloud?.accountEpoch?.()) {
      return unavailable('Offline finish · No mastery awarded')
    }
    if (!attempt.raceId) return unavailable(attempt.problem ?? 'Start unconfirmed · No mastery awarded')
    if (!proof || proof.car !== attempt.car) return unavailable('Replay unavailable · No mastery awarded')
    const { raceId, owner, epoch } = attempt
    const finish = { raceId, layout: driftProofLayout(attempt.layout), proof }
    if (!this.recovery.save(owner, finish, epoch)) return unavailable('Could not save this run for verification.')
    this.recovery.retry()
    return { kind: 'pending', raceId }
  }

  private settle(owner: string, receipt?: SoloDriftReceipt, rejected?: boolean): void {
    if (receipt) {
      this.publish(owner, { kind: 'confirmed', receipt })
      void this.refresh(owner, receipt)
      return
    }
    const { overlay } = this.state.snapshot()
    const pending = overlay.type === 'drift' && overlay.result?.verification
    if (pending && pending.kind === 'pending') {
      this.publish(owner, rejected ? unavailable('Verification rejected · No mastery awarded') : { ...pending, retrying: true })
    }
  }

  private async refresh(owner: string, receipt: SoloDriftReceipt): Promise<void> {
    const epoch = this.cloud?.accountEpoch?.()
    let failed = false
    try { await this.cloud?.refresh(undefined, false) }
    catch { failed = true }
    if (epoch !== this.cloud?.accountEpoch?.()) return
    this.publish(owner, { kind: 'confirmed', receipt, ...(failed ? { refreshFailed: true } : {}) })
  }

  private publish(owner: string, verification: DriftVerification): void {
    if (this.stopped || driftPlayerId(this.cloud?.snapshot()) !== owner) return
    const state = this.state.snapshot()
    const overlay = state.overlay
    const next = overlay.type === 'drift' ? withVerification(overlay, verification) : overlay
    this.state.update({ ...state, overlay: next })
  }

  retryPending(): void {
    if (driftPlayerId(this.cloud?.snapshot())) this.recovery.retry()
  }

  cancel(): void {
    this.attempt?.abort.abort()
    this.attempt = undefined
  }

  destroy(): void {
    this.stopped = true
    this.cancel()
    this.recovery.destroy()
  }
}

function withVerification(overlay: DriftOverlay, verification: DriftVerification): DriftOverlay {
  const result = overlay.result
  const current = result?.verification
  if (!result || !current || current.kind === 'unavailable') return overlay
  const raceId = current.kind === 'pending' ? current.raceId : current.receipt.raceId
  if (verification.kind === 'confirmed' && verification.receipt.raceId !== raceId) return overlay
  return { ...overlay, result: { ...result, verification } }
}

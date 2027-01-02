import type { Track, CarId } from '@/domain/model'
import { isSharedTrack } from '@/domain/track/trackAccess'
import { isSeededTrack } from '@/domain/track/trackCreator'
import { personalHash, type CloudProgressPort } from '@/application/progression/cloudProgress'
import { RankedProofDelivery, type DeliveryStatus, type RankedRecovery } from '@/application/progression/rankedProofDelivery'
import { rankedFailureMessage } from '@/application/progression/rankedProofRetry'
import type { RankedRaceTicket } from '@/application/progression/rankedRaceTransport'
import type { ReplayControl } from '@/domain/race/replayContract'
import type { RaceSessionPort, RaceSessionSnapshot } from './raceSession'
import { isRaceTestDrive } from './raceSessionTypes'

export type RankedPublication = { readonly trackId: string; readonly revision: string }
export type RankedRunStatus =
  | { readonly kind: 'idle' }
  | { readonly kind: 'issuing' }
  | { readonly kind: 'running' }
  | { readonly kind: 'ready' }
  | DeliveryStatus

type ActiveRun = {
  readonly ticket: RankedRaceTicket
  readonly runId: number
  readonly track: Track
  readonly controls?: readonly ReplayControl[]
  readonly originalContent?: string
}
type Cloud = Pick<CloudProgressPort, 'rehearsalKey' | 'snapshot' | 'accountEpoch' | 'issueRankedRace' | 'submitRankedRace' |
  'issueOwnedGhostRace' | 'submitOwnedGhostRace' | 'backupTrack'>
type Session = Pick<RaceSessionPort, 'snapshot' | 'startProofCapture' | 'proofCaptureResult'>
interface CaptureSource {
  readonly track: Track
  readonly source: string
  readonly owned: boolean
}

/** The visible run is transient. Only an explicit submission transfers
 * the proof to account-scoped delivery, which survives leaving results. */
export class RankedRaceFlow {
  private status: RankedRunStatus = { kind: 'idle' }
  private operation: AbortController | undefined
  private active: ActiveRun | undefined
  private readonly delivery: RankedProofDelivery

  constructor(private readonly cloud: Cloud, private readonly session: Session,
    private readonly changed: (status: RankedRunStatus) => void, recovery?: RankedRecovery) {
    this.delivery = new RankedProofDelivery(cloud, (ticket, status) => {
      const active = this.active
      if (active?.ticket.session.sessionId === ticket.session.sessionId && this.matches(active, this.session.snapshot())) this.publish(status)
    }, recovery)
  }

  retryPending(): void { this.delivery.resume() }

  destroy(): void {
    this.delivery.destroy()
    this.cancel(false)
  }

  snapshot(): RankedRunStatus { return this.status }

  currentRunAvailable(): boolean { return !this.active || this.matches(this.active, this.session.snapshot()) }

  cancel(notify = true): void {
    this.operation?.abort(new Error('Ranked race cancelled.'))
    this.operation = undefined
    this.active = undefined
    if (notify) this.publish({ kind: 'idle' })
    else this.status = { kind: 'idle' }
  }

  async begin(track: Track, publication: RankedPublication, car: CarId, isCurrent: () => boolean): Promise<void> {
    const source = track.signedChallengeSource ?? track.signedSource
    if (!isSharedTrack(track) || !source) throw new Error('Select a signed public circuit while connected.')
    await this.beginCapture({ track, source, owned: false }, car, isCurrent, async () => publication)
  }

  /** Use one exact pre-race export. Do not re-sign or regenerate it after
   * the race; a new export could change the server revision digest. */
  async beginOwned(track: Track, originalContent: string, car: CarId, isCurrent: () => boolean): Promise<void> {
    const backup = this.cloud.backupTrack
    if (isSharedTrack(track) || isSeededTrack(track) || !backup || !originalContent) throw new Error('Select an owned track while connected.')
    await this.beginCapture({ track, source: originalContent, owned: true }, car, isCurrent, async (owner, current) => {
      const revision = await personalHash(originalContent)
      const trackId = await personalHash(JSON.stringify([owner, track.id]))
      if (!current()) throw new Error('Race selection changed.')
      const saved = await backup.call(this.cloud, originalContent)
      if (saved.revision !== revision || saved.trackId !== trackId) throw new Error('The backed-up circuit revision has changed.')
      return { trackId, revision }
    })
  }

  /** A verified owned best reference and its exact original source, available
   * only for the current account and current completed capture. */
  verifiedOwnedGhost() {
    const active = this.active
    if (active?.ticket.scope !== 'owned' || !active.originalContent ||
        this.status.kind !== 'verified' || !this.matches(active, this.session.snapshot())) return undefined
    return { originalContent: active.originalContent, ticket: active.ticket, receipt: this.status.receipt }
  }

  private capturePorts(owned: boolean) {
    const issue = owned ? this.cloud.issueOwnedGhostRace : this.cloud.issueRankedRace
    const submit = owned ? this.cloud.submitOwnedGhostRace : this.cloud.submitRankedRace
    const start = this.session.startProofCapture
    if (!issue || !start || !this.session.proofCaptureResult || !submit) throw new Error('Race verification is unavailable on this device.')
    return { issue, start }
  }

  private openCapture(owned: boolean, isCurrent: () => boolean) {
    if (this.operation || this.active) throw new Error('Another ranked race is active.')
    const { issue, start } = this.capturePorts(owned)
    const owner = this.cloud.snapshot()?.userId
    const epoch = this.cloud.accountEpoch?.()
    if (!owner || epoch === undefined || !isCurrent()) throw new Error('Select a circuit while connected.')
    const operation = new AbortController()
    this.operation = operation
    this.publish({ kind: 'issuing' })
    const current = () => this.operation === operation && !operation.signal.aborted &&
      this.cloud.snapshot()?.userId === owner && this.cloud.accountEpoch?.() === epoch && isCurrent()
    return { owner, epoch, operation, current, issue, start }
  }

  private finishIssuing(operation: AbortController): void {
    if (this.operation !== operation) return
    this.operation = undefined
    if (this.status.kind === 'issuing') this.publish({ kind: 'idle' })
  }

  private async beginCapture({ track, source, owned }: CaptureSource, car: CarId, isCurrent: () => boolean,
    prepare: (owner: string, current: () => boolean) => Promise<RankedPublication>): Promise<void> {
    const { owner, epoch, operation, current, issue, start } = this.openCapture(owned, isCurrent)
    try {
      const publication = await prepare(owner, current)
      if (!current()) return
      if (await personalHash(source) !== publication.revision) throw new Error('The circuit revision has changed.')
      if (!current()) return
      const ticket = await issue.call(this.cloud, { ...publication, car }, operation.signal)
      if (!current()) return
      requireMatchingTicket(ticket, owner, epoch, publication, car)
      if ((ticket.scope === 'owned') !== owned) throw new Error('Race proof scope changed.')
      const previousRun = this.session.snapshot().runId
      start.call(this.session, track, ticket.session.setup)
      const race = this.session.snapshot()
      const runId = requireStartedCapture(race, previousRun, track, car, this.session.proofCaptureResult?.()?.status)
      this.active = { ticket, runId, track, ...(owned ? { originalContent: source } : {}) }
      this.publish({ kind: 'running' })
    } catch (error) {
      if (current()) this.publish({ kind: 'failed', message: rankedFailureMessage(error), retryable: false })
    } finally {
      this.finishIssuing(operation)
    }
  }

  observe(race: RaceSessionSnapshot): void {
    const active = this.active
    if (!active) return
    if (!this.matches(active, race)) { this.cancel(); return }
    if (this.status.kind !== 'running' || !race.result) return
    const capture = this.session.proofCaptureResult?.()
    if (race.result.outcome !== 'finished' || race.result.playerTime === null || capture?.status !== 'complete') {
      this.publish({ kind: 'failed', message: capture?.status === 'unavailable' ? capture.reason : 'No complete ranked proof was captured.', retryable: false })
      return
    }
    this.active = { ...active, controls: capture.controls.map(row => [...row]) }
    this.publish({ kind: 'ready' })
  }

  async submit(): Promise<void> {
    const active = this.active
    if (!active?.controls || this.operation ||
        (this.status.kind !== 'ready' && !(this.status.kind === 'failed' && this.status.retryable))) return
    if (!this.matches(active, this.session.snapshot())) { this.cancel(); return }
    await this.delivery.submit(active.ticket, active.controls)
  }

  private matches(active: ActiveRun, race: RaceSessionSnapshot): boolean {
    return !race.setup?.cupTraining && !isRaceTestDrive(race.setup) && race.runId === active.runId && race.track === active.track &&
      this.cloud.snapshot()?.userId === active.ticket.owner && this.cloud.accountEpoch?.() === active.ticket.accountEpoch
  }

  private publish(status: RankedRunStatus): void {
    this.status = status
    this.changed(status)
  }
}

function requireMatchingTicket(ticket: RankedRaceTicket, owner: string, epoch: number, publication: RankedPublication, car: CarId): void {
  if (ticket.owner !== owner || ticket.accountEpoch !== epoch ||
      ticket.session.trackId !== publication.trackId || ticket.session.revision !== publication.revision ||
      ticket.session.setup.car !== car || ticket.session.setup.laps !== 1) {
    throw new Error('Ranked session does not match this circuit or account.')
  }
}
function requireStartedCapture(race: RaceSessionSnapshot, previousRun: number | undefined, track: Track, car: CarId, captureStatus: string | undefined): number {
  if (race.runId === undefined || race.runId === previousRun || race.track !== track ||
      race.setup?.mode !== 'time-trial' || race.setup.car !== car || race.setup.laps !== 1 ||
      captureStatus !== 'recording') throw new Error('Ranked input capture could not start.')
  return race.runId
}

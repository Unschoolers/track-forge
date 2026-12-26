import { CareerFinishRecovery } from './careerFinishRecovery'
import type { KeyValueStore } from '@/application/ports/storage'
import { DriverRaceJournal, careerDiagnosticFacts, type CareerDiagnosticFacts, type CareerDiagnosticStatus, type CareerRaceDiagnostics } from './driverRaceJournal'
import type { CloudProgressPort } from './cloudProgress'
import type { CareerRaceReceipt, CareerRaceStart, CareerRunStatus } from './driverRaceTransport'
import { isVehicleTestDrive, type RaceSessionSnapshot } from '@/application/race/raceSessionTypes'
import type { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { isDriverXpCourseLengthEligible } from '@/domain/progression/driverXp'
import { TRACK_EXPORT_FORMAT, trackExportFormatVersion } from '@/domain/track/trackCodec'
import { driverRaceFacts } from './driverRaceFacts'

interface Run {
  readonly id: number
  readonly owner: string
  readonly epoch: number | undefined
  readonly abort: AbortController
  raceId?: string
  readonly diagnosticId: string
  diagnostic?: CareerDiagnosticFacts
  authorizationFailure?: CareerDiagnosticStatus
  authorizationPending: boolean
  authorizationError?: string
  finished: boolean
}

function raceRequest(snapshot: RaceSessionSnapshot): CareerRaceStart | undefined {
  const { track, setup } = snapshot
  if (!track || !setup || setup.cupPractice || setup.cupTraining || isVehicleTestDrive(setup)) return undefined
  const mode = setup.mode ?? 'normal'
  if (mode !== 'normal' && mode !== 'ghost' && mode !== 'time-trial') return undefined
  const { signedSource: _signedSource, signedChallengeSource: _signedChallengeSource, inboxCourse: _inboxCourse,
    inboxChallengeOrigin: _inboxChallengeOrigin, creatorChallenge: _creatorChallenge, ...exported } = track
  return { content: JSON.stringify({ format: TRACK_EXPORT_FORMAT, formatVersion: trackExportFormatVersion(exported), track: exported }),
    car: setup.car, difficulty: setup.difficulty, mode, laps: setup.laps,
    personalGhost: mode === 'ghost' && snapshot.ghostOrigin === 'personal',
    ...(mode === 'ghost' && snapshot.ghostOrigin ? { ghostOrigin: snapshot.ghostOrigin } : {}),
    ...(mode === 'ghost' && snapshot.ghostOrigin === 'creator' && snapshot.personalGhostTime !== undefined
      ? { personalGhostTime: snapshot.personalGhostTime } : {}),
    ...(mode === 'ghost' && snapshot.ghostTime !== undefined ? { ghostTime: snapshot.ghostTime } : {}) }
}

/** Persist eligible online finishes before submitting, and reconcile them by race ID. */
export class DriverRaceFlow {
  private run: Run | undefined
  private lastRunId: number | undefined
  private presentation: CareerRunStatus | undefined
  private destroyed = false
  private readonly journal: DriverRaceJournal
  private readonly recovery: CareerFinishRecovery

  constructor(private readonly cloud: CloudProgressPort | undefined, private readonly geometry: TrackGeometryService,
    private readonly online: () => boolean, private readonly changed: () => void, storage?: KeyValueStore) {
    this.journal = new DriverRaceJournal(storage)
    this.recovery = new CareerFinishRecovery(storage, cloud, online, (owner, receipt, rejected) => {
      const run = this.run
      if (run?.owner === owner && receipt && cloud && run.raceId === receipt.raceId) void this.confirmReceipt(run, receipt, cloud)
      else if (receipt && this.cloud?.snapshot()?.userId === owner) void this.refreshRecovered()
      else if (run?.owner === owner && run.finished) {
        this.record(run, 'finish-unconfirmed')
        this.publish({ kind: 'unavailable', message: rejected ? 'Career XP was rejected.' : 'Career XP pending. Retry will continue online.' })
      }
    })
  }

  diagnostics(): CareerRaceDiagnostics | null {
    const owner = this.cloud?.snapshot()?.userId
    return owner ? this.journal.history(owner) : null
  }

  status(): CareerRunStatus | undefined { return this.run && !this.sameAccount(this.run) ? undefined : this.presentation }

  isStartPending(runId: number): boolean {
    const run = this.run
    return !!run && run.id === runId && run.authorizationPending && !run.finished && this.current(run)
  }

  observe(snapshot: RaceSessionSnapshot): void {
    if (this.destroyed) return
    if (!snapshot.track || snapshot.runId === undefined) {
      this.run?.abort.abort()
      this.run = undefined
      this.presentation = undefined
      this.lastRunId = undefined
      return
    }
    if (this.lastRunId !== snapshot.runId) {
      this.lastRunId = snapshot.runId
      this.begin(snapshot)
    }
    if (snapshot.result && this.run && !this.run.finished) this.finish(snapshot, this.run)
  }

  private begin(snapshot: RaceSessionSnapshot): void {
    this.run?.abort.abort()
    this.run = undefined
    this.presentation = undefined
    const account = this.cloud?.snapshot()
    if (!account?.progress?.driverProgress || !this.cloud?.startCareerRace || !this.cloud.finishCareerRace ||
        !snapshot.track || snapshot.runId === undefined || snapshot.result) return
    const setup = raceRequest(snapshot)
    if (!setup) return
    const run: Run = { id: snapshot.runId, owner: account.userId, epoch: this.cloud.accountEpoch?.(), abort: new AbortController(),
      diagnosticId: crypto.randomUUID(), authorizationPending: false, finished: false }
    this.run = run
    if (!this.online() || this.cloud.requiresReconnect?.()) {
      this.rejectStart(run, 'offline', 'Career XP requires an online account.')
      return
    }
    if (!isDriverXpCourseLengthEligible(this.geometry.get(snapshot.track).path.totalLength)) {
      this.rejectStart(run, 'course-too-short', 'Course too short for Career XP.')
      return
    }
    if (this.recovery.blocked(run.owner)) {
      this.rejectStart(run, 'authorization-failed', 'Career XP is pending or local storage is unavailable.')
      this.recovery.retry()
      return
    }
    run.authorizationPending = true
    this.presentation = { kind: 'pending' }
    void this.authorize(run, setup)
  }

  private rejectStart(run: Run, reason: CareerDiagnosticStatus, message: string): void {
    run.authorizationFailure = reason
    run.authorizationError = message
    this.presentation = { kind: 'unavailable', message }
  }

  private record(run: Run, status: CareerDiagnosticStatus, receipt?: CareerRaceReceipt): void {
    if (run.diagnostic && !this.cloud?.rehearsalKey?.() && this.sameAccount(run)) this.journal.record(run.owner, {
      ...run.diagnostic, status, ...(receipt ? { receipt } : {}),
    })
  }

  private async authorize(run: Run, setup: CareerRaceStart): Promise<void> {
    try {
      const cloud = this.cloud
      if (!cloud?.startCareerRace) throw new Error('Career authorization unavailable.')
      const id = await cloud.startCareerRace(setup, run.abort.signal)
      if (this.current(run) && !run.finished && this.online()) run.raceId = id
    } catch (error) {
      run.authorizationFailure = 'authorization-failed'
      run.authorizationError = error instanceof Error ? error.message : 'Career authorization failed.'
      if (this.current(run) && !run.finished) this.publish({ kind: 'unavailable', message: run.authorizationError })
    } finally {
      run.authorizationPending = false
    }
  }

  private finish(snapshot: RaceSessionSnapshot, run: Run): void {
    run.finished = true
    const facts = driverRaceFacts(snapshot)
    if (!this.current(run)) return
    const diagnostic = careerDiagnosticFacts(snapshot, run.diagnosticId, run.raceId, facts)
    if (diagnostic) run.diagnostic = diagnostic
    if (!this.online() || this.cloud?.requiresReconnect?.()) {
      this.record(run, 'offline')
      this.presentation = { kind: 'unavailable', message: 'No XP: connection lost before finishing.' }
      return
    }
    if (!run.raceId || !facts) {
      this.record(run, run.authorizationFailure ?? (!run.raceId ? 'authorization-missing' : 'ineligible'))
      this.presentation = { kind: 'unavailable', message: run.authorizationError ??
        (!run.raceId ? 'No XP: race authorization was not confirmed.' : 'No XP: race result is not eligible.') }
      run.abort.abort()
      return
    }
    const request = { raceId: run.raceId, elapsedMs: facts.elapsedMs, competitiveWin: facts.competitiveWin,
      recoveryFree: facts.recoveryFree, ghostBeaten: facts.beatPersonalGhost,
      ...(snapshot.result?.playerTime != null ? { playerTime: snapshot.result.playerTime } : {}) }
    if (!this.recovery.save(run.owner, request, run.epoch)) {
      this.record(run, 'finish-unconfirmed')
      this.presentation = { kind: 'unavailable', message: 'Career XP could not be saved for submission.' }
      return
    }
    this.record(run, 'submitted')
    this.recovery.retry()
  }

  private async confirmReceipt(run: Run, receipt: CareerRaceReceipt, cloud: CloudProgressPort): Promise<void> {
    this.record(run, 'confirmed', receipt)
    if (this.current(run)) this.publish({ kind: 'confirmed', receipt })
    if (!this.sameAccount(run) || !this.online()) return
    try { await cloud.refresh(undefined, false) }
    catch (error) {
      this.record(run, 'confirmed-refresh-failed', receipt)
      console.warn('Career inventory refresh failed.', error)
    }
    if (this.sameAccount(run)) this.changed()
  }

  retryPending(): void { this.recovery.retry() }

  private async refreshRecovered(): Promise<void> {
    try { await this.cloud?.refresh(undefined, false); this.changed() }
    catch (error) { console.warn('Career inventory refresh failed.', error) }
  }

  private sameAccount(run: Run): boolean {
    return !this.destroyed && this.cloud?.snapshot()?.userId === run.owner && this.cloud.accountEpoch?.() === run.epoch
  }

  private current(run: Run): boolean { return this.run === run && this.sameAccount(run) }

  private publish(status: CareerRunStatus): void {
    this.presentation = status
    this.changed()
  }

  destroy(): void {
    this.destroyed = true
    this.run?.abort.abort()
    this.run = undefined
    this.recovery.destroy()
  }
}

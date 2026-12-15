import type { CloudProgressPort } from './cloudProgress'
import type { CareerRaceReceipt, CareerRaceStart, CareerRunStatus } from './driverRaceTransport'
import type { RaceSessionSnapshot } from '@/application/race/raceSessionTypes'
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
  authorizationPending: boolean
  authorizationError?: string
  finished: boolean
}

function raceRequest(snapshot: RaceSessionSnapshot): CareerRaceStart | undefined {
  const { track, setup } = snapshot
  if (!track || !setup || setup.previewSkin || setup.cupPractice) return undefined
  const mode = setup.mode ?? 'normal'
  if (mode !== 'normal' && mode !== 'ghost' && mode !== 'time-trial') return undefined
  const { signedSource: _signedSource, signedChallengeSource: _signedChallengeSource, inboxCourse: _inboxCourse,
    inboxChallengeOrigin: _inboxChallengeOrigin, creatorChallenge: _creatorChallenge, ...exported } = track
  return { content: JSON.stringify({ format: TRACK_EXPORT_FORMAT, formatVersion: trackExportFormatVersion(exported), track: exported }),
    car: setup.car, difficulty: setup.difficulty, mode, laps: setup.laps,
    personalGhost: mode === 'ghost' && snapshot.ghostOrigin === 'personal',
    ...(mode === 'ghost' && snapshot.ghostOrigin ? { ghostOrigin: snapshot.ghostOrigin } : {}),
    ...(mode === 'ghost' && snapshot.ghostTime !== undefined ? { ghostTime: snapshot.ghostTime } : {}) }
}

/** No offline queue or repeated finish mutation. Ambiguous submissions are read-only reconciled. */
export class DriverRaceFlow {
  private run: Run | undefined
  private lastRunId: number | undefined
  private presentation: CareerRunStatus | undefined
  private destroyed = false

  constructor(private readonly cloud: CloudProgressPort | undefined, private readonly geometry: TrackGeometryService,
    private readonly online: () => boolean, private readonly changed: () => void) {}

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
    if (!this.online() || this.cloud.requiresReconnect?.()) {
      this.presentation = { kind: 'unavailable', message: 'Career XP requires an online account.' }
      return
    }
    if (!isDriverXpCourseLengthEligible(this.geometry.get(snapshot.track).path.totalLength)) {
      this.presentation = { kind: 'unavailable', message: 'Course too short for Career XP.' }
      return
    }
    const setup = raceRequest(snapshot)
    if (!setup) return
    const run: Run = { id: snapshot.runId, owner: account.userId, epoch: this.cloud.accountEpoch?.(), abort: new AbortController(),
      authorizationPending: true, finished: false }
    this.run = run
    this.presentation = { kind: 'pending' }
    void this.authorize(run, setup)
  }

  private async authorize(run: Run, setup: CareerRaceStart): Promise<void> {
    try {
      const cloud = this.cloud
      if (!cloud?.startCareerRace) throw new Error('Career authorization unavailable.')
      const id = await cloud.startCareerRace(setup, run.abort.signal)
      if (this.current(run) && !run.finished && this.online()) run.raceId = id
    } catch (error) {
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
    if (!this.online()) {
      this.presentation = { kind: 'unavailable', message: 'No XP: connection lost before finishing.' }
      return
    }
    if (!run.raceId || !facts) {
      this.presentation = { kind: 'unavailable', message: run.authorizationError ??
        (!run.raceId ? 'No XP: race authorization was not confirmed.' : 'No XP: race result is not eligible.') }
      run.abort.abort()
      return
    }
    const request = { raceId: run.raceId, elapsedMs: facts.elapsedMs, competitiveWin: facts.competitiveWin,
      recoveryFree: facts.recoveryFree, ghostBeaten: facts.beatPersonalGhost,
      ...(snapshot.result?.playerTime != null ? { playerTime: snapshot.result.playerTime } : {}) }
    void this.submit(run, request)
  }

  private async confirmReceipt(run: Run, receipt: CareerRaceReceipt, cloud: CloudProgressPort): Promise<void> {
    if (this.current(run)) this.publish({ kind: 'confirmed', receipt })
    if (!this.sameAccount(run) || !this.online()) return
    try { await cloud.refresh(undefined, false) }
    catch (error) { console.warn('Career inventory refresh failed.', error) }
    if (this.sameAccount(run)) this.changed()
  }

  private async submit(run: Run, request: Parameters<NonNullable<CloudProgressPort['finishCareerRace']>>[0]): Promise<void> {
    const cloud = this.cloud
    if (!cloud?.finishCareerRace) return
    let receipt: CareerRaceReceipt
    try {
      receipt = await cloud.finishCareerRace(request)
    } catch (error) {
      try {
        if (!this.sameAccount(run) || !this.online() || !cloud.readCareerReceipt) throw error
        receipt = await cloud.readCareerReceipt(request.raceId)
      } catch {
        if (this.current(run)) this.publish({ kind: 'unavailable', message: error instanceof Error ? error.message : 'XP could not be confirmed.' })
        return
      }
    }
    await this.confirmReceipt(run, receipt, cloud)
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
  }
}

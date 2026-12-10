import type { CloudProgressPort } from './cloudProgress'
import type { CareerRaceReceipt, CareerRaceStart } from './driverRaceTransport'
import type { RaceSessionSnapshot } from '@/application/race/raceSessionTypes'
import type { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { isDriverXpCourseLengthEligible } from '@/domain/progression/driverXp'
import { TRACK_EXPORT_FORMAT, trackExportFormatVersion } from '@/domain/track/trackCodec'
import { driverRaceFacts } from './driverRaceFacts'

export type CareerRunStatus =
  | { readonly kind: 'pending' }
  | { readonly kind: 'confirmed'; readonly receipt: CareerRaceReceipt }
  | { readonly kind: 'unavailable'; readonly message: string }

interface Run {
  readonly id: number
  readonly owner: string
  readonly epoch: number | undefined
  readonly abort: AbortController
  raceId?: string
  finished: boolean
}

function raceRequest(snapshot: RaceSessionSnapshot): CareerRaceStart | undefined {
  const { track, setup } = snapshot
  if (!track || !setup || setup.previewSkin) return undefined
  const mode = setup.mode ?? 'normal'
  if (mode !== 'normal' && mode !== 'ghost' && mode !== 'time-trial') return undefined
  const exported = { ...track }
  delete exported.signedSource
  delete exported.signedChallengeSource
  delete exported.inboxCourse
  delete exported.inboxChallengeOrigin
  delete exported.creatorChallenge
  return { content: JSON.stringify({ format: TRACK_EXPORT_FORMAT, formatVersion: trackExportFormatVersion(exported), track: exported }),
    car: setup.car, difficulty: setup.difficulty, mode, laps: setup.laps,
    personalGhost: mode === 'ghost' && setup.weeklyGhost === undefined && !track.creatorChallenge && !track.inboxChallengeOrigin }
}

/** No offline queue or repeated finish mutation. Ambiguous submissions are read-only reconciled. */
export class DriverRaceFlow {
  private run: Run | undefined
  private lastRunId: number | undefined
  private presentation: CareerRunStatus | undefined
  private destroyed = false

  constructor(private readonly cloud: CloudProgressPort | undefined, private readonly geometry: TrackGeometryService,
    private readonly online: () => boolean, private readonly changed: () => void) {}

  status(): CareerRunStatus | undefined { return this.presentation }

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
    if (!this.online() || this.cloud.requiresReconnect?.()) {
      this.presentation = { kind: 'unavailable', message: 'Career XP requires an online account.' }
      return
    }
    if (!isDriverXpCourseLengthEligible(this.geometry.get(snapshot.track).path.totalLength)) {
      this.presentation = { kind: 'unavailable', message: 'Course too short for Career XP.' }
      return
    }
    const run: Run = { id: snapshot.runId, owner: account.userId, epoch: this.cloud.accountEpoch?.(), abort: new AbortController(), finished: false }
    this.run = run
    this.presentation = { kind: 'pending' }
    void this.cloud.startCareerRace(setup, run.abort.signal).then(id => {
      if (this.current(run) && !run.finished) run.raceId = id
    }).catch(error => {
      if (this.current(run) && !run.finished) this.publish({ kind: 'unavailable', message: error instanceof Error ? error.message : 'Career authorization failed.' })
    })
  }

  private finish(snapshot: RaceSessionSnapshot, run: Run): void {
    run.finished = true
    const facts = driverRaceFacts(snapshot)
    if (!facts || !run.raceId || !this.current(run) || !this.online()) {
      this.presentation = { kind: 'unavailable', message: 'No XP: an eligible online race authorization is required.' }
      return
    }
    const request = { raceId: run.raceId, elapsedMs: facts.elapsedMs, competitiveWin: facts.competitiveWin,
      recoveryFree: facts.recoveryFree, ghostBeaten: facts.beatPersonalGhost }
    void this.submit(run, request)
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
      } catch (reconciliationError) {
        if (this.current(run)) this.publish({ kind: 'unavailable', message: reconciliationError instanceof Error ? reconciliationError.message : 'XP could not be confirmed.' })
        return
      }
    }
    if (this.current(run)) this.publish({ kind: 'confirmed', receipt })
    if (!this.sameAccount(run) || !this.online()) return
    try { await cloud.refresh(undefined, false) }
    catch (error) { console.warn('Career inventory refresh failed.', error) }
    if (this.sameAccount(run)) this.changed()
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

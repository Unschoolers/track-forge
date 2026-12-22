import { cupRoundRaceSettings } from '@/domain/race/cupRoundSettings'
import type { AppCommand, AppSnapshot } from '@/application/appState'
import type { CloudProgressPort } from '@/application/progression/cloudProgress'
import type { Track } from '@/domain/model'
import type { RaceSessionPort, RaceSessionSnapshot } from './raceSession'
import { decodeRemoteCupCourse } from '@/domain/race/remoteCupCourse'
import { decodeWeeklyRoundGhost, type WeeklyRoundGhost } from '@/domain/race/weeklyCupGhost'
import { matchesRemoteCupGhostRevisions } from '@/domain/race/cupPractice'
import { encodeRankedProof, type RankedRaceSession } from '@/application/progression/rankedRaceTransport'
import { decodePracticeCertification, decodePracticeStatus, type PracticeCertificationStatus } from './cupPracticeCertification'
import { playerTuningForBuild } from '@/domain/race/playerTuning'
import { isDigest } from '@/application/progression/cloudProgressWire'
import { validatedCourse } from './remoteCupCourseCache'
import { assertCupPracticeReceipt, decodeCupPracticeDefinition, type CupPracticeDefinition } from './cupPracticeTransport'

interface Dependencies {
  readonly cloud: CloudProgressPort | undefined
  readonly race: RaceSessionPort
  readonly snapshot: () => AppSnapshot
  readonly update: (state: AppSnapshot) => void
}
interface Session {
  readonly owner: string
  readonly epoch: number | undefined
  readonly abort: AbortController
  readonly previousTrack: Track | null
  readonly certify?: true
}
interface PracticeRun extends Session {
  readonly definition: CupPracticeDefinition
  readonly tracks: readonly Track[]
  index: number
  rounds: WeeklyRoundGhost[]
  ticket?: RankedRaceSession
  proof?: string
  captureRunId?: number
}

/** Owns private practice and owner-only certification. It never calls competitive Cup persistence, score publication,
 * career, quests or reward services. Navigation restores the original track. */
export class CupPracticeFlow {
  private session: Session | undefined
  private run: PracticeRun | undefined
  constructor(private readonly dependencies: Dependencies) {}
  private get state() { return this.dependencies.snapshot() }
  private update(state: AppSnapshot) { this.dependencies.update(state) }
  private current(session: Session): boolean {
    const cloud = this.dependencies.cloud
    return this.session === session && !session.abort.signal.aborted &&
      cloud?.snapshot()?.userId === session.owner && cloud.snapshot()?.cupPracticeAllowed === true &&
      cloud.accountEpoch?.() === session.epoch
  }
  destroy(): void {
    this.session?.abort.abort()
    this.session = undefined
    this.run = undefined
  }
  dispatch(command: AppCommand): boolean {
    if (command.type === 'start-cup-practice') {
      void this.prepare(command.draftId, command.certify)
      return true
    }
    if (!this.session) return false
    if (command.type === 'go-home' || command.type === 'close-overlay') {
      this.leave()
      return true
    }
    if (command.type === 'next-cup-practice') {
      void this.advance()
      return true
    }
    if (command.type === 'restart-race' && this.run && this.current(this.run) &&
        this.state.cupPractice?.status !== 'saving' && this.state.cupPractice?.status !== 'complete') {
      if (this.run.certify) {
        if (this.state.cupPractice?.status === 'retry') void this.beginCertification(this.run)
        return true
      }
      this.run.rounds = this.run.rounds.slice(0, this.run.index)
      this.launch(this.run)
      return true
    }
    // Only the standard race pause/continue/abandon lifecycle is permitted.
    return !this.run || !['pause-race', 'resume-race', 'abandon-race'].includes(command.type)
  }
  private async request(body: Record<string, unknown>, session: Session): Promise<unknown> {
    const cloud = this.dependencies.cloud
    if (!cloud?.cupPractice || !this.current(session)) throw new Error('Practice owner changed.')
    const result = await cloud.cupPractice(body, session.abort.signal)
    if (!this.current(session)) throw new Error('Practice owner changed.')
    return result
  }
  private async prepare(draftId: string, certify?: true): Promise<void> {
    const cloud = this.dependencies.cloud
    const account = cloud?.snapshot()
    if (this.session || this.state.mode !== 'home' || this.state.overlay.type !== 'cup' ||
        this.state.cup || !cloud?.cupPractice || !account?.cupPracticeAllowed) return
    if (!isDigest(draftId)) {
      this.update({ ...this.state, notice: 'Select a valid private Cup draft from Cup testing.' })
      return
    }
    const session: Session = { owner: account.userId, epoch: cloud.accountEpoch?.(),
      previousTrack: this.state.currentTrack, abort: new AbortController(), ...(certify ? { certify } : {}) }
    this.session = session
    this.update({ ...this.state, cupPractice: { title: 'Private Cup practice', round: 1, status: 'loading' }, notice: null })
    try {
      await this.prepareRun(draftId, session)
    } catch (error) {
      if (this.session?.abort === session.abort) {
        this.destroy()
        this.update({ ...this.state, cupPractice: undefined, notice: error instanceof Error ? error.message : 'Practice unavailable.' })
      }
    }
  }

  private async prepareRun(draftId: string, session: Session): Promise<void> {
    if (session.certify && await this.resumeCertification(draftId, session)) return
    const definition = decodeCupPracticeDefinition(await this.request({ action: 'prepare', id: draftId }, session), draftId)
    if (session.certify && (!this.dependencies.race.startProofCapture || !this.dependencies.race.proofCaptureResult))
      throw new Error('Practice certification is unavailable on this device.')
    const tracks = await this.loadCourses(definition, session)
    if (!this.current(session)) throw new Error('Practice owner changed.')
    const run: PracticeRun = { ...session, definition, tracks, index: 0, rounds: [] }
    this.session = this.run = run
    if (session.certify) await this.beginCertification(run)
    else this.launch(run)
  }

  private async resumeCertification(draftId: string, session: Session): Promise<boolean> {
    const value = await this.request({ action: 'certification-resume', id: draftId }, session)
    if (value === null) return false
    const status = decodePracticeStatus(value)
    if (!status) throw new Error('Invalid recovered practice certification.')
    if (status.status === 'verified') return false
    this.leave()
    this.update({ ...this.state, notice: this.certificationMessage(status) })
    return true
  }

  private async loadCourses(definition: CupPracticeDefinition, session: Session): Promise<Track[]> {
    const tracks: Track[] = []
    const ids = definition.configuration.snapshot.trackIds
    for (const [round, id] of ids.entries()) {
      const course = decodeRemoteCupCourse(await this.request({ action: 'course', id: definition.draftId,
        revision: definition.configuration.revision, round }, session))
      if (!course || course.contentDigest !== definition.courseDigests[round]) throw new Error('Private Cup course changed.')
      tracks.push(await validatedCourse(course, id))
    }
    return tracks
  }
  private async beginCertification(run: PracticeRun): Promise<void> {
    this.update({ ...this.state, cupPractice: this.certificationPresentation(run, 'loading'), notice: null })
    try {
      while (this.current(run) && run.index < run.tracks.length) {
        if (!await this.prepareCertificationRound(run)) return
        run.index++
      }
      if (!this.current(run)) return
      this.finishCertification()
    } catch (error) {
      if (!this.current(run)) return
      this.leave()
      this.update({ ...this.state, notice: error instanceof Error ? error.message : 'Certification unavailable. Open the same draft to retry.' })
    }
  }

  /** Only advance past an already certified round, never an accepted pending proof. */
  private async prepareCertificationRound(run: PracticeRun): Promise<boolean> {
    const track = run.tracks[run.index]
    if (!track) throw new Error('Missing practice round.')
    const value = await this.request({ action: 'certification-start', id: run.definition.draftId, round: run.index }, run)
    const result = await decodePracticeCertification(value, run.definition, track, run.index)
    if (!this.current(run)) return false
    if (result.status === 'verified') return true
    if (result.status === 'issued') this.launchCertification(run, track, result.session)
    else {
      this.leave()
      this.update({ ...this.state, notice: this.certificationMessage(result) })
    }
    return false
  }

  private certificationPresentation(run: PracticeRun, status: NonNullable<AppSnapshot['cupPractice']>['status']) {
    return { title: run.definition.configuration.snapshot.title, round: run.index + 1,
      totalRounds: run.tracks.length, certifying: true as const, status }
  }

  private launchCertification(run: PracticeRun, track: Track, session: RankedRaceSession): void {
    run.ticket = session
    delete run.proof
    const race = this.dependencies.race
    race.startProofCapture?.(track, session.setup, undefined, 'private')
    const snapshot = race.snapshot()
    if (race.proofCaptureResult?.()?.status !== 'recording' || snapshot.runId === undefined ||
        snapshot.track !== track || !snapshot.setup?.cupPractice) throw new Error('Practice input capture could not start.')
    run.captureRunId = snapshot.runId
    this.update({ ...this.state, currentTrack: track, mode: 'race', paused: false, overlay: { type: 'none' },
      cupPractice: this.certificationPresentation(run, 'racing'), notice: null })
  }

  private certificationMessage(result: PracticeCertificationStatus, finalRound = false): string {
    if (result.status === 'verified') return finalRound ? 'All Cup rounds server-certified. Refresh Cup Studio.' : `Server verified: ${(result.timeMicros / 1_000_000).toFixed(3)} s.`
    if (result.status === 'pending') return 'Proof accepted. Retry verification without racing again. If you exit, reopen this exact draft.'
    return 'Proof rejected. Start a new certification race.'
  }

  private observeCertification(run: PracticeRun, snapshot: RaceSessionSnapshot): void {
    const capture = this.dependencies.race.proofCaptureResult?.()
    let notice = 'Complete the round with a valid input tape.'
    if (run.ticket && snapshot.runId === run.captureRunId && snapshot.track === run.tracks[run.index] &&
        snapshot.result?.outcome === 'finished' && capture?.status === 'complete') {
      try {
        run.proof = encodeRankedProof(run.ticket, capture.controls)
        notice = 'Race captured. Verify this round with the server.'
      } catch (error) { notice = error instanceof Error ? error.message : notice }
    }
    this.update({ ...this.state, paused: true, overlay: { type: 'results' },
      cupPractice: this.certificationPresentation(run, run.proof ? 'ready' : 'retry'), notice })
  }

  private async submitCertification(run: PracticeRun): Promise<void> {
    const presentation = this.state.cupPractice
    const track = run.tracks[run.index]
    if (!run.ticket || !run.proof || !track || presentation?.status !== 'ready') return
    this.update({ ...this.state, cupPractice: { ...presentation, status: 'saving' }, notice: null })
    try {
      const value = await this.request({ action: 'certification-submit', id: run.definition.draftId,
        sessionId: run.ticket.sessionId, raw: run.proof }, run)
      const result = await decodePracticeCertification(value, run.definition, track, run.index)
      if (!this.current(run)) return
      if (result.status === 'issued') throw new Error('Server did not accept the proof.')
      const verified = result.status === 'verified'
      const { proofState: _proofState, ...roundPresentation } = presentation
      this.update({ ...this.state, cupPractice: { ...roundPresentation,
        status: verified ? 'complete' : result.status === 'pending' ? 'ready' : 'retry',
        ...(verified ? { verifiedTimeMicros: result.timeMicros } : {}),
        ...(result.status === 'pending' ? { proofState: 'accepted' as const } : {}) }, notice: this.certificationMessage(result, run.index === run.tracks.length - 1) })
    } catch (error) {
      if (this.current(run)) this.update({ ...this.state, cupPractice: { ...presentation, proofState: presentation.proofState ?? 'unconfirmed' },
        notice: `${error instanceof Error ? error.message : 'Verification unavailable.'} Retry the same proof; do not restart the race.` })
    }
  }

  private launch(run: PracticeRun): void {
    if (!this.current(run)) { this.leave(); return }
    const track = run.tracks[run.index]
    if (!track) throw new Error('Practice course missing.')
    const car = run.definition.configuration.snapshot.car
    const tuning = playerTuningForBuild(car, this.state.preferences.playerBuilds?.[car])
    const roundSettings = run.definition.configuration.snapshot.roundSettings
    const settings = roundSettings ? cupRoundRaceSettings(roundSettings, run.index, track.lighting) : { laps: 1 }
    this.dependencies.race.start(track, { car, difficulty: 'normal', ...settings, mode: 'time-trial',
      cupPractice: true, weeklyGhost: null, gridPositions: [0, 1, 2, 3], ...(tuning ? { playerTuning: tuning } : {}) })
    this.update({ ...this.state, currentTrack: track, mode: 'race', paused: false, overlay: { type: 'none' },
      cupPractice: { title: run.definition.configuration.snapshot.title, round: run.index + 1, totalRounds: run.tracks.length, status: 'racing' }, notice: null })
  }
  observe(snapshot: RaceSessionSnapshot): boolean {
    if (!snapshot.setup?.cupPractice) return false
    const run = this.run
    if (!run || !this.current(run)) {
      if (this.session) this.leave()
      return true
    }
    if (!snapshot.result || this.state.cupPractice?.status !== 'racing') return true
    if (run.certify) { this.observeCertification(run, snapshot); return true }
    const cup = run.definition.configuration.snapshot
    const ghost = this.completedRoundGhost(run, snapshot)
    if (ghost) run.rounds = [...run.rounds.slice(0, run.index), ghost]
    this.update({ ...this.state, paused: true, overlay: { type: 'results' },
      cupPractice: { title: cup.title, round: run.index + 1, totalRounds: run.tracks.length, status: ghost ? 'ready' : 'retry' },
      notice: ghost ? null : 'Complete this round with a valid replay before continuing.' })
    return true
  }
  private completedRoundGhost(run: PracticeRun, snapshot: RaceSessionSnapshot): WeeklyRoundGhost | undefined {
    const { track, setup, result } = snapshot
    if (!track || !setup || result?.outcome !== 'finished' || result.playerTime === null) return undefined
    const replay = this.dependencies.race.creatorGhostChallenge?.(track, setup, true)
    if (!replay) return undefined
    const cup = run.definition.configuration.snapshot
    const ghost = decodeWeeklyRoundGhost({ trackId: track.id, revision: track.raceRevision, replay },
      cup.week, run.index, Math.round(result.playerTime * 1000), () => cup)
    return ghost && matchesRemoteCupGhostRevisions([ghost]) ? ghost : undefined
  }
  private async advance(): Promise<void> {
    const run = this.run
    if (run && !this.current(run)) { this.leave(); return }
    if (!run || this.state.overlay.type !== 'results') return
    if (run.certify) { await this.advanceCertification(run); return }
    if (this.state.cupPractice?.status !== 'ready') return
    if (run.rounds.length !== run.index + 1) return
    if (run.index < run.tracks.length - 1) {
      run.index++
      this.launch(run)
      return
    }
    const presentation = this.state.cupPractice
    this.update({ ...this.state, cupPractice: { ...presentation, status: 'saving' }, notice: null })
    try {
      const result = await this.request({ action: 'complete', id: run.definition.draftId,
        revision: run.definition.configuration.revision, courseDigests: run.definition.courseDigests, rounds: run.rounds }, run)
      assertCupPracticeReceipt(result, run.definition)
      this.update({ ...this.state, cupPractice: { ...presentation, status: 'complete' }, notice: 'Practice receipt saved.' })
    } catch (error) {
      if (this.current(run)) this.update({ ...this.state, cupPractice: presentation,
        notice: error instanceof Error ? error.message : 'Practice receipt unavailable. Retry.' })
      else if (this.session === run) this.leave()
    }
  }
  private async advanceCertification(run: PracticeRun): Promise<void> {
    const status = this.state.cupPractice?.status
    if (status === 'ready') {
      await this.submitCertification(run)
      return
    }
    if (status !== 'complete') return
    if (run.index >= run.tracks.length - 1) {
      this.finishCertification()
      return
    }
    run.index++
    await this.beginCertification(run)
  }

  private finishCertification(): void {
    this.leave()
    this.update({ ...this.state, notice: 'All Cup rounds server-certified. Refresh Cup Studio.' })
  }

  private leave(): void {
    const previousTrack = this.session?.previousTrack ?? null
    this.destroy()
    this.update({ ...this.state, currentTrack: previousTrack, cupPractice: undefined, mode: 'home',
      paused: false, overlay: { type: 'cup' }, notice: null })
  }
}

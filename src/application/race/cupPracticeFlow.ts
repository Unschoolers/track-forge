import { cupRoundRaceSettings } from '@/domain/race/cupRoundSettings'
import type { AppCommand, AppSnapshot } from '@/application/appState'
import type { CloudProgressPort } from '@/application/progression/cloudProgress'
import type { Track } from '@/domain/model'
import type { RaceSessionPort, RaceSessionSnapshot } from './raceSession'
import { decodeRemoteCupCourse } from '@/domain/race/remoteCupCourse'
import { decodeWeeklyRoundGhost, type WeeklyRoundGhost } from '@/domain/race/weeklyCupGhost'
import { matchesRemoteCupGhostRevisions } from '@/domain/race/cupPractice'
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
}
interface PracticeRun extends Session {
  readonly definition: CupPracticeDefinition
  readonly tracks: readonly Track[]
  index: number
  rounds: WeeklyRoundGhost[]
}

/** Owns a memory-only test run. It never calls Cup persistence, score publication,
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
      cloud?.snapshot()?.userId === session.owner && cloud.snapshot()?.featureLab === true &&
      cloud.accountEpoch?.() === session.epoch
  }
  destroy(): void {
    this.session?.abort.abort()
    this.session = undefined
    this.run = undefined
  }
  dispatch(command: AppCommand): boolean {
    if (command.type === 'start-cup-practice') {
      void this.prepare(command.draftId)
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
  private async prepare(draftId: string): Promise<void> {
    const cloud = this.dependencies.cloud
    const account = cloud?.snapshot()
    if (this.session || this.state.mode !== 'home' || this.state.overlay.type !== 'cup' ||
        this.state.cup || !cloud?.cupPractice || !account?.featureLab) return
    if (!isDigest(draftId)) {
      this.update({ ...this.state, notice: 'Enter the full private Cup draft ID from Cup Studio.' })
      return
    }
    const session: Session = { owner: account.userId, epoch: cloud.accountEpoch?.(),
      previousTrack: this.state.currentTrack, abort: new AbortController() }
    this.session = session
    this.update({ ...this.state, cupPractice: { title: 'Private Cup practice', round: 1, status: 'loading' }, notice: null })
    try {
      const definition = decodeCupPracticeDefinition(await this.request({ action: 'prepare', id: draftId }, session), draftId)
      const tracks = await this.loadCourses(definition, session)
      if (!this.current(session)) throw new Error('Practice owner changed.')
      const run: PracticeRun = { ...session, definition, tracks, index: 0, rounds: [] }
      this.session = this.run = run
      this.launch(run)
    } catch (error) {
      if (this.session === session) {
        this.destroy()
        this.update({ ...this.state, cupPractice: undefined, notice: error instanceof Error ? error.message : 'Practice unavailable.' })
      }
    }
  }
  private async loadCourses(definition: CupPracticeDefinition, session: Session): Promise<Track[]> {
    const tracks: Track[] = []
    for (const [round, id] of definition.configuration.snapshot.trackIds.entries()) {
      const course = decodeRemoteCupCourse(await this.request({ action: 'course', id: definition.draftId,
        revision: definition.configuration.revision, round }, session))
      if (!course || course.contentDigest !== definition.courseDigests[round]) throw new Error('Private Cup course changed.')
      tracks.push(await validatedCourse(course, id))
    }
    return tracks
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
    if (!run || this.state.overlay.type !== 'results' ||
        this.state.cupPractice?.status !== 'ready' || run.rounds.length !== run.index + 1) return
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
  private leave(): void {
    const previousTrack = this.session?.previousTrack ?? null
    this.destroy()
    this.update({ ...this.state, currentTrack: previousTrack, cupPractice: undefined, mode: 'home',
      paused: false, overlay: { type: 'cup' }, notice: null })
  }
}

import type { AppCommand, AppSnapshot } from '@/application/appState'
import type { CloudProgressPort } from '@/application/progression/cloudProgress'
import type { RaceSessionPort, RaceSessionSnapshot, RaceSetup } from './raceSession'
import { normalizeRouteKind, type Track } from '@/domain/model'
import type { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { cupRoundRaceSettings } from '@/domain/race/cupRoundSettings'
import { SOLO_CUP_DIFFICULTY } from '@/domain/race/cupLeaderboard'
import { cupCourseRaceRevision, isRemoteCupCourseId } from '@/domain/race/remoteCupCourse'
import { OFFICIAL_COURSES } from '@/domain/track/officialCircuits'
import { validateTrack } from '@/domain/track/trackValidation'
import { activeWeeklyCup } from './weeklyCupMenuCache'
import { activeOfficialCupAttempt, decodeOfficialAttempt, savedOfficialCupTuning } from './officialCupTransport'
import type { WeeklyCupConfiguration } from '@/domain/race/weeklyCupConfiguration'
import type { PlayerTuning } from '@/domain/race/playerTuning'

type TrainCommand = Extract<AppCommand, { type: 'train-cup-round' }>
type CupOverlay = Extract<AppSnapshot['overlay'], { type: 'cup' }>
type Profile = { readonly owner: string | undefined; readonly epoch: number | undefined }
interface Dependencies {
  readonly snapshot: () => AppSnapshot
  readonly update: (state: AppSnapshot) => void
  readonly cloud: Pick<CloudProgressPort, 'snapshot' | 'accountEpoch' | 'rehearsalKey' | 'officialCupAttempt'> | undefined
  readonly race: Pick<RaceSessionPort, 'start' | 'restart' | 'stop' | 'setPaused' | 'snapshot'>
  readonly geometry: TrackGeometryService
  readonly now: () => number
  readonly nearbyBusy: () => boolean
}
interface TrainingContext {
  readonly profile: Profile
  readonly overlay: CupOverlay
  readonly previousTrack: Track | null
  readonly previousNotice: string | null
  readonly previousMedal: AppSnapshot['newTimeMedal']
  readonly previousPaused: boolean
}

function trainingOverlay(overlay: AppSnapshot['overlay']): overlay is CupOverlay {
  return overlay.type === 'cup' && !overlay.returnTo &&
    (!overlay.view || overlay.view === 'weekly' || overlay.view === 'championship')
}

function courseFor(id: string, menuCourses: readonly Track[]): Track | undefined {
  if (!isRemoteCupCourseId(id)) return OFFICIAL_COURSES.find(course => course.track.id === id)?.track
  return menuCourses.find(track => track.id === id && track.origin === 'seeded' &&
    track.raceRevision === cupCourseRaceRevision(id))
}

interface TrainingRound { readonly track: Track; readonly setup: RaceSetup; readonly configuration: WeeklyCupConfiguration }

function resolveRound(state: AppSnapshot, command: TrainCommand, now: number): TrainingRound | undefined {
  const menu = state.weeklyCupMenu
  if (menu?.status !== 'ready' || menu.week !== command.week || menu.configuration.snapshot.week !== command.week ||
      menu.configuration.revision !== command.revision || !activeWeeklyCup(menu.configuration, now)) return undefined
  const { car, trackIds, roundSettings } = menu.configuration.snapshot
  const id = Number.isInteger(command.roundIndex) && trackIds[command.roundIndex]
  const track = id ? courseFor(id, menu.courses) : undefined
  if (!track) return undefined
  const settings = cupRoundRaceSettings(roundSettings, command.roundIndex, track.lighting)
  if (normalizeRouteKind(track.routeKind) === 'point-to-point' && settings.laps !== 1) return undefined
  return { track, configuration: menu.configuration, setup: { car, difficulty: SOLO_CUP_DIFFICULTY, mode: 'time-trial', cupTraining: true, ...settings } }
}

/** Noncompetitive local training; only reads a run's frozen build, never issues tickets or writes progress. */
export class CupTrainingFlow {
  private context: TrainingContext | undefined
  private pendingRead: { readonly abort: AbortController; readonly context: TrainingContext } | undefined
  constructor(private readonly dependencies: Dependencies) {}

  private get state(): AppSnapshot { return this.dependencies.snapshot() }

  private profile(): Profile {
    const cloud = this.dependencies.cloud
    return { owner: cloud?.snapshot()?.userId, epoch: cloud?.accountEpoch?.() }
  }

  private sameProfile(context: TrainingContext): boolean {
    const profile = this.profile()
    return profile.owner === context.profile.owner && profile.epoch === context.profile.epoch
  }

  dispatchEntry(command: AppCommand): boolean {
    if (command.type !== 'train-cup-round') return false
    this.launch(command)
    return true
  }

  private launch(command: TrainCommand): void {
    const state = this.state
    const { overlay } = state
    if (!trainingOverlay(overlay) || this.pendingRead || !this.available(state)) return
    const round = resolveRound(state, command, this.dependencies.now())
    if (!round || !this.raceReady(round.track)) {
      this.dependencies.update({ ...state, notice: 'This Cup round is unavailable. Refresh the Weekly Cup and try again.' })
      return
    }
    const context = { profile: this.profile(), overlay, previousTrack: state.currentTrack,
      previousNotice: state.notice, previousMedal: state.newTimeMedal, previousPaused: state.paused }
    const saved = savedOfficialCupTuning(round.configuration, state.preferences.playerBuilds)
    const cloud = this.dependencies.cloud?.snapshot()
    if (saved && cloud && cloud.accountKind !== 'guest') {
      void this.startWithOfficialBuild(round, context, saved)
      return
    }
    this.startRound(round, context, saved)
  }

  private async startWithOfficialBuild(round: TrainingRound, context: TrainingContext, saved: PlayerTuning): Promise<void> {
    const abort = new AbortController()
    this.pendingRead = { abort, context }
    try {
      const cloud = this.dependencies.cloud
      if (!cloud?.officialCupAttempt) throw new Error('Cup build unavailable. Reconnect and try again.')
      const { configuration } = round
      const response = await cloud.officialCupAttempt({ protocol: 1, action: 'read',
        week: configuration.snapshot.week, revision: configuration.revision }, abort.signal)
      if (!this.trainingReadCurrent(context, round, abort)) return
      const attempt = decodeOfficialAttempt(response, configuration)
      const playerTuning = activeOfficialCupAttempt(attempt) ? attempt.playerTuning : saved
      if (!playerTuning) throw new Error('The current Cup run build is unavailable.')
      this.startRound(round, context, playerTuning)
    } catch (error) {
      if (this.trainingReadCurrent(context, round, abort))
        this.dependencies.update({ ...this.state, notice: error instanceof Error ? error.message : 'Cup build unavailable.' })
    } finally {
      if (this.pendingRead?.abort === abort) this.pendingRead = undefined
    }
  }

  private trainingReadCurrent(context: TrainingContext, round: TrainingRound, abort: AbortController): boolean {
    const menu = this.state.weeklyCupMenu
    return this.pendingRead?.abort === abort && !abort.signal.aborted && this.sameProfile(context) &&
      this.state.overlay === context.overlay && this.available(this.state) && menu?.status === 'ready' &&
      menu.configuration.revision === round.configuration.revision && activeWeeklyCup(menu.configuration, this.dependencies.now())
  }

  destroy(): void {
    this.pendingRead?.abort.abort()
    this.pendingRead = undefined
  }

  private available(state: AppSnapshot): boolean {
    const race = this.dependencies.race.snapshot()
    return !this.context && state.mode === 'home' && !state.weeklyCupLoading && !state.cupPractice &&
      !this.dependencies.nearbyBusy() && !this.dependencies.cloud?.rehearsalKey?.() && !race?.state && !race?.result
  }

  private raceReady(track: Track): boolean {
    const { path } = this.dependencies.geometry.get(track)
    return validateTrack(track, path.totalLength, path).ready
  }

  private startRound(round: TrainingRound, context: TrainingContext, tuning?: PlayerTuning): void {
    this.context = context
    const race = this.dependencies.race
    try {
      race.start(round.track, { ...round.setup, ...(tuning ? { playerTuning: tuning } : {}) })
      const started = race.snapshot()
      if (!started?.setup?.cupTraining || started.track !== round.track)
        throw new Error('Could not start training.')
    } catch (error) {
      this.context = undefined
      if (race.snapshot()?.setup?.cupTraining) race.stop()
      this.dependencies.update({ ...this.state, notice: error instanceof Error ? error.message : 'Could not start training.' })
      return
    }
    this.dependencies.update({ ...this.state, currentTrack: round.track, mode: 'race', paused: false,
      overlay: { type: 'none' }, newTimeMedal: null, notice: null })
    if (this.context === context && !this.sameProfile(context)) this.leave(context)
  }

  /** Runs before the regular, private and verified Cup observers. */
  observe(snapshot: RaceSessionSnapshot): boolean {
    if (!snapshot.setup?.cupTraining) return false
    const context = this.context
    if (context && !this.sameProfile(context)) {
      if (this.state.mode === 'race') this.leave(context)
      return true
    }
    if (context && snapshot.result && this.state.mode === 'race' && this.state.overlay.type !== 'results') {
      this.dependencies.update({ ...this.state, paused: true, overlay: { type: 'results' }, newTimeMedal: null })
    }
    return true
  }

  /** Once begun, block stale Cup/ordinary race commands and all mutations. */
  intercept(command: AppCommand): boolean {
    const context = this.context
    if (!context) return false
    if (!this.sameProfile(context)) { this.leave(context); return true }
    switch (command.type) {
      case 'go-home':
      case 'abandon-race':
        this.leave(context)
        break
      case 'close-overlay':
        if (this.state.overlay.type === 'results') this.leave(context)
        else this.setPaused(false)
        break
      case 'restart-race':
        this.restart()
        break
      case 'pause-race':
        this.setPaused(true)
        break
      case 'resume-race':
        this.setPaused(false)
        break
    }
    return true
  }

  private restart(): void {
    const overlay = this.state.overlay.type
    if (overlay !== 'pause' && overlay !== 'results') return
    this.dependencies.race.restart()
    this.dependencies.update({ ...this.state, paused: false, overlay: { type: 'none' }, notice: null })
  }

  private setPaused(paused: boolean): void {
    const overlay = this.state.overlay.type
    if (paused ? overlay !== 'none' : overlay !== 'pause') return
    this.dependencies.race.setPaused(paused)
    this.dependencies.update({ ...this.state, paused, overlay: { type: paused ? 'pause' : 'none' } })
  }

  /** Restore the local presentation on navigation/account changes, not stale cloud data. */
  interrupt(state: AppSnapshot): AppSnapshot {
    const pending = this.pendingRead
    if (pending && (state.mode !== 'home' || state.overlay !== pending.context.overlay || !this.sameProfile(pending.context))) this.destroy()
    const context = this.context
    if (!context || this.state.mode !== 'race') return state
    if (state.mode !== 'race' || !this.sameProfile(context)) return this.restore(state, context)
    return state
  }

  private leave(context: TrainingContext): void {
    this.dependencies.update(this.restore(this.state, context))
  }

  private restore(state: AppSnapshot, context: TrainingContext): AppSnapshot {
    this.context = undefined
    const { newTimeMedal: _temporaryMedal, ...rest } = state
    return { ...rest, mode: 'home', currentTrack: context.previousTrack, paused: context.previousPaused,
      overlay: context.overlay, ...(context.previousMedal === undefined ? {} : { newTimeMedal: context.previousMedal }),
      notice: this.sameProfile(context) ? context.previousNotice : 'Training ended because your profile changed.' }
  }
}

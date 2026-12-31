import type { AppCommand, AppSnapshot } from '@/application/appState'
import type { CloudProgressPort } from '@/application/progression/cloudProgress'
import type { RaceSessionPort, RaceSessionSnapshot, RaceSetup } from './raceSession'
import { normalizeRouteKind, type Track } from '@/domain/model'
import type { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { cupRoundRaceSettings } from '@/domain/race/cupRoundSettings'
import { MIXED_DRIFT_INDEX } from '@/domain/race/mixedCup'
import { DriftTrial } from '@/domain/race/driftTrial'
import { SOLO_CUP_DIFFICULTY } from '@/domain/race/cupLeaderboard'
import { cupCourseRaceRevision, isRemoteCupCourseId } from '@/domain/race/remoteCupCourse'
import { OFFICIAL_COURSES } from '@/domain/track/officialCircuits'
import { validateTrack } from '@/domain/track/trackValidation'
import { DEFAULT_VERIFIED_CUP_RIVAL } from '@/domain/race/verifiedCupRival'
import { isVerifiedCup, type WeeklyCupConfiguration } from '@/domain/race/weeklyCupConfiguration'
import { activeOfficialCupAttempt, decodeOfficialAttempt, decodeOfficialRival, savedOfficialCupTuning } from './officialCupTransport'
import type { PlayerTuning } from '@/domain/race/playerTuning'
import { activeWeeklyCup } from './weeklyCupMenuCache'
import { TrainingSetupHistory } from './trainingSetupComparison'
import { prepareFrozenDriftCourse } from './driftPreview'

type TrainCommand = Extract<AppCommand, { type: 'train-cup-round' }>
type CupOverlay = Extract<AppSnapshot['overlay'], { type: 'cup' }>
type RivalReader = NonNullable<CloudProgressPort['verifiedCupLeaderRound']>
type TrainingRound = { readonly track: Track; readonly setup: RaceSetup; readonly configuration: WeeklyCupConfiguration }
type TrainingPreparation = { readonly saved: PlayerTuning | undefined; readonly readFrozen: boolean; readonly fetchRival: RivalReader | undefined }
const CUP_ENTRY_COMMANDS: ReadonlySet<AppCommand['type']> = new Set([
  'review-verified-cup', 'prepare-weekly-cup', 'start-weekly-cup', 'restart-verified-cup', 'abandon-verified-cup',
])
type Profile = { readonly owner: string | undefined; readonly epoch: number | undefined }
interface Dependencies {
  readonly snapshot: () => AppSnapshot
  readonly update: (state: AppSnapshot) => void
  readonly cloud: Pick<CloudProgressPort, 'snapshot' | 'accountEpoch' | 'rehearsalKey' | 'verifiedCupLeaderRound' | 'officialCupAttempt'> | undefined
  readonly race: Pick<RaceSessionPort, 'start' | 'restart' | 'stop' | 'setPaused' | 'snapshot'>
  readonly geometry: TrackGeometryService
  readonly now: () => number
  readonly isOnline: () => boolean
  readonly nearbyBusy: () => boolean
}
interface TrainingContext {
  readonly profile: Profile
  readonly comparisonScope: string | undefined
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

function currentTrainingMenu(state: AppSnapshot, command: TrainCommand, now: number) {
  const menu = state.weeklyCupMenu
  if (menu?.status !== 'ready' || menu.week !== command.week || menu.configuration.snapshot.week !== command.week ||
      menu.configuration.revision !== command.revision || !activeWeeklyCup(menu.configuration, now)) return undefined
  return menu
}

function resolveRound(state: AppSnapshot, command: TrainCommand, now: number): TrainingRound | undefined {
  const menu = currentTrainingMenu(state, command, now)
  if (!menu) return undefined
  const { car, trackIds, roundSettings, calibration } = menu.configuration.snapshot
  const id = Number.isInteger(command.roundIndex) && trackIds[command.roundIndex]
  const track = id ? courseFor(id, menu.courses) : undefined
  if (!track) return undefined
  const settings = cupRoundRaceSettings(roundSettings, command.roundIndex, track.lighting)
  if (normalizeRouteKind(track.routeKind) === 'point-to-point' && settings.laps !== 1) return undefined
  const setup: RaceSetup = { car, difficulty: SOLO_CUP_DIFFICULTY, mode: 'time-trial', cupTraining: true, ...settings }
  const seconds = command.roundIndex === MIXED_DRIFT_INDEX ? calibration?.driftSeconds : undefined
  if (seconds === undefined) return { track, configuration: menu.configuration, setup }
  return { track: prepareFrozenDriftCourse(track, settings.laps, seconds), configuration: menu.configuration,
    setup: { ...setup, mixedCup: true, driftTrial: new DriftTrial(seconds, undefined, state.preferences.pedalMode !== 'manual') } }
}

/** Local training with the frozen run build and an optional read-only verified rival. */
export class CupTrainingFlow {
  private readonly setupHistory = new TrainingSetupHistory()
  private pending: { readonly abort: AbortController; readonly context: TrainingContext } | undefined
  private context: TrainingContext | undefined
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

  destroy(): void {
    this.cancelPending()
    this.setupHistory.setScope(undefined)
  }

  private cancelPending(): void {
    const pending = this.pending
    this.pending = undefined
    pending?.abort.abort()
  }

  private launch(command: TrainCommand): void {
    const state = this.state
    const { overlay } = state
    if (!trainingOverlay(overlay) || !this.available(state)) return
    let round: TrainingRound | undefined
    try { round = resolveRound(state, command, this.dependencies.now()) }
    catch (error) {
      this.dependencies.update({ ...state, notice: error instanceof Error ? error.message : 'Could not load the Cup course.' })
      return
    }
    if (!round || (!round.setup.driftTrial && !this.raceReady(round.track))) {
      this.dependencies.update({ ...state, notice: 'This Cup round is unavailable. Refresh the Weekly Cup and try again.' })
      return
    }
    const context = { profile: this.profile(), comparisonScope: this.syncComparisonScope(state), overlay, previousTrack: state.currentTrack,
      previousNotice: state.notice, previousMedal: state.newTimeMedal, previousPaused: state.paused }
    const preparation = this.prepareTraining(round, state, context.profile)
    if (preparation.readFrozen || preparation.fetchRival) {
      void this.launchPrepared(round, command, context, preparation)
      return
    }
    this.startRound(round, context, null, preparation.saved)
  }

  private prepareTraining(round: TrainingRound, state: AppSnapshot, profile: Profile): TrainingPreparation {
    const cloud = this.dependencies.cloud
    const saved = savedOfficialCupTuning(round.configuration, state.preferences.playerBuilds)
    const account = cloud?.snapshot()
    const readFrozen = Boolean(saved && account && account.accountKind !== 'guest')
    const { snapshot } = round.configuration
    const fetchRival = !snapshot.calibration && profile.owner && this.dependencies.isOnline() && isVerifiedCup(snapshot)
      ? cloud?.verifiedCupLeaderRound?.bind(cloud)
      : undefined
    return { saved, readFrozen, fetchRival }
  }

  private raceIdle(): boolean {
    const race = this.dependencies.race.snapshot()
    return !race?.state && !race?.result
  }

  private available(state: AppSnapshot): boolean {
    return !this.context && !this.pending && state.mode === 'home' && !state.weeklyCupLoading && !state.cupPractice &&
      !this.dependencies.nearbyBusy() && !this.dependencies.cloud?.rehearsalKey?.() && this.raceIdle()
  }

  private raceReady(track: Track): boolean {
    const { path } = this.dependencies.geometry.get(track)
    return validateTrack(track, path.totalLength, path).ready
  }

  private async launchPrepared(round: TrainingRound, command: TrainCommand, context: TrainingContext, preparation: TrainingPreparation): Promise<void> {
    const pending = { abort: new AbortController(), context }
    this.pending = pending
    this.dependencies.update({ ...this.state, weeklyCupLoading: true })
    try {
      const { signal } = pending.abort
      const [tuning, { ghost, notice }] = await Promise.all([
        this.readBuild(round, preparation, signal),
        preparation.fetchRival
          ? this.readRival(round, command, preparation.fetchRival, signal, context)
          : Promise.resolve({ ghost: null, notice: null }),
      ])
      if (this.pending !== pending) return
      this.pending = undefined
      const state = { ...this.state, weeklyCupLoading: false }
      const latest = resolveRound(state, command, this.dependencies.now())
      if (!this.sameProfile(context) || state.overlay !== context.overlay || !this.available(state) || latest?.track !== round.track) {
        this.dependencies.update(state)
        return
      }
      const setup = ghost ? { ...round.setup, weeklyGhost: ghost.run, weeklyGhostName: ghost.name } : round.setup
      this.startRound({ ...round, setup }, context, notice, tuning)
    } catch (error) {
      if (this.pending !== pending) return
      this.cancelPending()
      this.dependencies.update({ ...this.state, weeklyCupLoading: false, notice: error instanceof Error ? error.message : 'Cup build unavailable.' })
    }
  }

  private async readBuild(round: TrainingRound, preparation: TrainingPreparation, signal: AbortSignal): Promise<PlayerTuning | undefined> {
    if (!preparation.readFrozen) return preparation.saved
    const cloud = this.dependencies.cloud
    if (!cloud?.officialCupAttempt) throw new Error('Cup build unavailable. Reconnect and try again.')
    const { configuration } = round
    const response = await cloud.officialCupAttempt({ protocol: 1, action: 'read',
      week: configuration.snapshot.week, revision: configuration.revision }, signal)
    const attempt = decodeOfficialAttempt(response, configuration)
    const tuning = activeOfficialCupAttempt(attempt) ? attempt.playerTuning : preparation.saved
    if (!tuning) throw new Error('The current Cup run build is unavailable.')
    return tuning
  }

  private async readRival(round: TrainingRound, command: TrainCommand, fetchRival: RivalReader, signal: AbortSignal, context: TrainingContext) {
    const choice = command.rival ?? DEFAULT_VERIFIED_CUP_RIVAL
    const { roundIndex, week } = command
    const { car, laps } = round.setup
    const load = async (rival: typeof choice) => {
      const payload = await fetchRival(week, roundIndex, undefined, signal, rival)
      return decodeOfficialRival(payload, round.configuration, { roundIndex, car, laps }, rival)
    }
    try {
      const ghost = await load(choice)
      if (ghost) return { ghost, notice: null }
      if (!signal.aborted && this.sameProfile(context) && choice.kind !== 'leader') {
        const leader = await load(DEFAULT_VERIFIED_CUP_RIVAL)
        if (leader) return { ghost: leader, notice: 'Selected rival unavailable. Racing the world leader instead.' }
      }
      return { ghost: null, notice: 'Rival ghost unavailable. Training solo.' }
    } catch {
      return { ghost: null, notice: 'Rival replay could not be loaded. Training solo.' }
    }
  }

  private startRound(round: TrainingRound, context: TrainingContext, notice: string | null = null, tuning?: PlayerTuning): void {
    this.context = context
    const race = this.dependencies.race
    try {
      this.startSession(round, tuning)
    } catch (error) {
      this.context = undefined
      if (race.snapshot()?.setup?.cupTraining) race.stop()
      this.dependencies.update({ ...this.state, weeklyCupLoading: false, notice: error instanceof Error ? error.message : 'Could not start training.' })
      return
    }
    this.dependencies.update({ ...this.state, currentTrack: round.track, mode: 'race', paused: false,
      overlay: { type: 'none' }, weeklyCupLoading: false, newTimeMedal: null, notice })
    if (this.context === context && !this.sameProfile(context)) this.leave(context)
  }

  private startSession(round: TrainingRound, tuning: PlayerTuning | undefined): void {
    const race = this.dependencies.race
    race.start(round.track, { ...round.setup, ...(tuning ? { playerTuning: tuning } : {}) })
    const started = race.snapshot()
    if (!started?.setup?.cupTraining || started.track !== round.track)
      throw new Error('Could not start training.')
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
      this.showResults(snapshot, context)
    }
    return true
  }

  private showResults(snapshot: RaceSessionSnapshot, context: TrainingContext): void {
    const state = this.state
    const scope = this.syncComparisonScope(state)
    const comparison = scope === context.comparisonScope ? this.setupHistory.finish(snapshot) : undefined
    this.dependencies.update({ ...state, paused: true, newTimeMedal: null,
      overlay: { type: 'results', ...(comparison ? { trainingSetupComparison: comparison } : {}) } })
  }

  private syncComparisonScope(state: AppSnapshot): string | undefined {
    const menu = state.weeklyCupMenu
    if (menu?.status !== 'ready' || !activeWeeklyCup(menu.configuration, this.dependencies.now()) ||
        this.dependencies.cloud?.rehearsalKey?.()) {
      this.setupHistory.setScope(undefined)
      return undefined
    }
    const { owner, epoch } = this.profile()
    const scope = JSON.stringify([owner, epoch, menu.week, menu.configuration.revision])
    this.setupHistory.setScope(scope)
    return scope
  }

  /** Once begun, block stale Cup/ordinary race commands and all mutations. */
  intercept(command: AppCommand): boolean {
    const context = this.context
    if (!context) return Boolean(this.pending) && CUP_ENTRY_COMMANDS.has(command.type)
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
    this.syncComparisonScope(state)
    const pending = this.pending
    if (pending && (state.overlay !== pending.context.overlay || state.mode !== 'home' || !this.sameProfile(pending.context))) {
      this.cancelPending()
      return { ...state, weeklyCupLoading: false }
    }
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

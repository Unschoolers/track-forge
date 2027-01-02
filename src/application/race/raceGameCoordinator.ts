import type { SoloDriftProgress } from '../progression/soloDriftProgress'
import { matchesDriftLayout } from '@/domain/track/driftTrack'
import { DriftPublicationCapture } from './driftPublicationCapture'
import { driftLayout } from '../editor/driftDraft'
import type { ReceivedChallengeGhostStore } from '@/application/library/receivedChallengeGhosts'
import { restoreLastChallenge } from './restoreLastChallenge'
import { friendChallengeSetup } from './friendChallengeSetup'
import type { AppCommand, AppSnapshot } from '@/application/appState'
import { editorTestCar, raceAgainTrackFields } from '@/application/appState'
import { driftResult } from './driftResult'
import { type DriftAttempt, driftBestTargets, prepareSoloGhost, returnToDrift, withDriftBests } from './driftBests'
import { DriftCourseFlow } from './driftCourseFlow'
import { isCarId, type CarId, type Track } from '@/domain/model'
import type { ArcadeCard } from '@/domain/playground/arcade'
import type { PlaygroundLevel } from '@/domain/playground/model'
import type { LastRace, LastRaceStore, ScoreEntry, TrackStore } from '@/application/ports/storage'
import type { TrackGeometryService } from '@/domain/track/trackGeometryService'
import type { RaceSessionPort, RaceSessionSnapshot, RaceSetup } from './raceSession'
import type { CupFlow } from './cupFlow'
import type { RankedGameCoordinator } from './rankedGameCoordinator'
import type { CloudGameCoordinator } from '@/application/progression/cloudGameCoordinator'
import { questEventForRace } from '@/application/progression/questService'
import { decodeFixedRoundGhost, decodeWeeklyRoundGhost, MAX_WEEKLY_GHOST_JSON } from '@/domain/race/weeklyCupGhost'
import { OFFICIAL_COURSES } from '@/domain/track/officialCircuits'
import { createEditorState } from '@/domain/editor/editorState'
import { validateTrack } from '@/domain/track/trackValidation'
import { DEFAULT_WEATHER } from '@/domain/race/weather'
import { courseIdentity, timeMedal, promotedTimeMedal } from './raceRecords'
import { recordCupResult, retryCupRace, cupWeeklyResolver, type CircuitCup } from './circuitCup'
import { isRaceTestDrive } from './raceSessionTypes'
import { shopTrialAvailable, startShopTrial, type ShopTrialContext } from './shopTrial'
import type { ReadShopTrialConfig, ShopTrialConfig } from './shopTrialConfig'
import { DEFAULT_SHOP_CONFIG } from '@/domain/progression/shopOffers'
import { SHOP_TRIAL_TRACK } from './shopTrialTrack'
import { matchesVehicleSkin } from '@/domain/progression/vehicleSkins'
import { isSharedTrack } from '@/domain/track/trackAccess'
import { safeSector, sectorSetup } from './sectorPractice'
import { prepareEditorTestDrive } from './editorTestDrive'
import { previewSummary } from '@/domain/playground/summary'
import { showPlaygroundFinish } from '@/application/playground/finishPresentation'
import { canAuthorPlayground } from '@/application/playground/access'
import type { prepareArcadeAttempt } from '@/application/playground/arcadeRun'
import { allowsSectorPractice, personalRematch, raceAgainPreferences, raceAgainSelection, raceSetupFromPreferences, skinTrialAvailable } from './raceSetup'

interface RaceGameDependencies {
  readonly soloDrift: SoloDriftProgress
  readonly driftBests: import('../ports/driftBestStore').DriftBestStore | undefined
  readonly driftProofs: import('../ports/driftPublicationProofStore').DriftPublicationProofStore | undefined
  readonly startDriftDraft: (layout: import('@/domain/race/driftLayouts').Layout) => void
  readonly editDriftTrack: (track: Track) => void
  readonly raceSession: RaceSessionPort
  readonly driftOwner?: () => string | undefined
  readonly challengeOwner?: () => string | undefined
  readonly challengeEpoch?: () => number | undefined
  readonly receivedGhosts?: ReceivedChallengeGhostStore
  readonly localSigner?: () => Promise<string>
  readonly isDestroyed?: () => boolean
  readonly lastRaceStore: LastRaceStore | undefined
  readonly trackStore: Pick<TrackStore, 'find' | 'isLegacyDrift'>
  readonly geometry: TrackGeometryService
  readonly ranked: Pick<RankedGameCoordinator, 'cancel' | 'observe'>
  readonly cloud: Pick<CloudGameCoordinator, 'recordQuestActivity' | 'hasCupPractice'> & Partial<Pick<CloudGameCoordinator, 'activityScope'>>
  readonly cupFlow: () => Pick<CupFlow, 'persistCup'>
  readonly nearbyActive: () => boolean
  readonly nearbyBusy: () => boolean
  readonly readShopTrialConfig?: ReadShopTrialConfig
  readonly recordNearbyQuestWin: () => boolean
  readonly snapshot: () => AppSnapshot
  readonly update: (state: AppSnapshot) => void
  readonly now: () => number
  readonly scoresForTracks: (tracks: readonly Track[]) => Readonly<Record<string, readonly ScoreEntry[]>>
  readonly librarySnapshot: () => Pick<AppSnapshot, 'tracks' | 'scoresByTrack'>
}

const DRIVE_TIME_DECIMALS = 2

type EditorTestDriveReturn = Pick<AppSnapshot, 'currentTrack' | 'editor' | 'editorUi'>
type DriftCommand = Extract<AppCommand, { type: 'start-drift' }>
type DriftEditorCommand = Extract<AppCommand, { type: 'open-drift' | 'start-drift' | 'tune-drift' | 'appearance-drift' }>
type DriftReturn = DriftAttempt & Pick<AppSnapshot, 'currentTrack'> & {
  readonly capture?: DriftPublicationCapture | undefined
  readonly epoch: number | undefined
}
type ArcadeReturn = Pick<AppSnapshot, 'currentTrack'> & { readonly card: ArcadeCard; readonly proof: () => unknown }
type ArcadeOverlay = Extract<AppSnapshot['overlay'], { readonly type: 'arcade' }>
type PreparedArcadeAttempt = Exclude<ReturnType<typeof prepareArcadeAttempt>, { readonly error: string }>

function isDriftEditorCommand(command: AppCommand): command is DriftEditorCommand {
  return command.type === 'open-drift' || command.type === 'start-drift' ||
      command.type === 'tune-drift' || command.type === 'appearance-drift'
}

/** Orchestrates solo starts, race lifecycle, last-race persistence and terminal presentation. */
export class RaceGameCoordinator {
  private lastQuestRunId: number | undefined
  private activityRunId: number | undefined
  private activityScope: string | undefined
  private restoringChallenge = false
  private shopTrial: ShopTrialContext | undefined
  private pendingShopTrial: AppSnapshot['overlay'] | undefined
  private editorTestDriveReturn: EditorTestDriveReturn | undefined
  private driftReturn: DriftReturn | undefined
  private arcadeReturn: ArcadeReturn | undefined

  private readonly courses: DriftCourseFlow

  constructor(private readonly dependencies: RaceGameDependencies) {
    this.courses = new DriftCourseFlow({
      play: (state, draft) => {
        const owner = this.driftEditorOwner(state)
        if (owner) void this.launchDrift(state.overlay, { owner, epoch: dependencies.challengeEpoch?.(),
          layout: driftLayout(state, draft), car: editorTestCar(state), currentTrack: state.currentTrack })
      },
      bests: dependencies.driftBests,
      snapshot: dependencies.snapshot,
      startDraft: dependencies.startDriftDraft, editTrack: dependencies.editDriftTrack,
      owner: () => dependencies.driftOwner?.(), epoch: () => dependencies.challengeEpoch?.(),
      available: state => !!this.driftEditorOwner(state),
      trackLibrary: dependencies.librarySnapshot,
      update: dependencies.update,
    })
  }

  get soloDrift(): SoloDriftProgress { return this.dependencies.soloDrift }

  private get state(): AppSnapshot { return this.dependencies.snapshot() }

  handleRaceSnapshot(snapshot: RaceSessionSnapshot): void {
    if (snapshot.setup?.cupTraining) return
    this.captureActivityScope(snapshot)
    this.dependencies.ranked.observe(snapshot)
    const result = snapshot.result
    if (!result || this.state.mode !== 'race' || this.state.overlay.type === 'nearby') return
    if (this.isRaceResultAlreadyPresented()) {
      this.updateCupRaceResult(result)
      return
    }
    if (result.practiceOnly || result.outcome === 'abandoned') {
      this.dependencies.update({ ...this.state, paused: true, newTimeMedal: null, overlay: { type: 'results' } })
      return
    }
    this.recordRaceQuest(snapshot, result)
    if (result.mode === 'nearby') this.dependencies.recordNearbyQuestWin()
    if (result.mode === 'nearby' || result.mode === 'boost-practice') {
      this.dependencies.update({ ...this.state, paused: true, newTimeMedal: null, overlay: { type: 'results' } })
      return
    }
    this.saveFinishedRaceResult(snapshot, result)
  }

  private captureActivityScope(snapshot: RaceSessionSnapshot): void {
    if (snapshot.runId !== undefined && this.activityRunId !== snapshot.runId) {
      this.activityRunId = snapshot.runId
      this.activityScope = this.dependencies.cloud.activityScope?.()
    }
  }

  private recordRaceQuest(snapshot: RaceSessionSnapshot, result: NonNullable<RaceSessionSnapshot['result']>): void {
    if (result.mode === 'nearby' && snapshot.setup?.driftTrial) return
    const questEvent = questEventForRace(result, snapshot.setup?.car, snapshot.ghostOrigin)
    if (questEvent && (snapshot.runId === undefined || snapshot.runId !== this.lastQuestRunId)) {
      this.lastQuestRunId = snapshot.runId
      if (this.activityScope === this.dependencies.cloud.activityScope?.())
        this.dependencies.cloud.recordQuestActivity(questEvent)
    }
  }

  dispatchEditorTestDrive(command: AppCommand): boolean {
    if (this.driftReturn) return this.dispatchPreview(command)
    if (this.courses.dispatch(this.state, command)) return true
    const { overlay } = this.state
    if (overlay.type === 'garage' && overlay.returnTo === 'drift') return this.driftGarageAction(overlay, command)
    if (isDriftEditorCommand(command)) {
      this.dispatchDrift(command)
      return true
    }
    if (command.type === 'test-drive-editor') {
      const { editor, currentTrack } = this.state
      if (editor.objectives && currentTrack) void this.launchPlayground({ track: currentTrack, rules: editor.objectives })
      else this.startEditorTestDrive(command.startIndex)
      return true
    }
    if (!this.editorTestDriveReturn) return command.type === 'exit-editor-test-drive'
    return this.dispatchPreview(command)
  }

  selectDrift(track: Track) {
    this.courses.selectTrack(track)
  }

  private driftEditorOwner(state: AppSnapshot): string | undefined {
    if (state.mode !== 'home' && state.mode !== 'editor') return undefined
    if (this.dependencies.nearbyBusy()) return undefined
    return this.dependencies.driftOwner?.()
  }

  private dispatchDrift(command: DriftEditorCommand): void {
    const state = this.state
    const owner = this.driftEditorOwner(state)
    if (!owner || this.courses.expired()) return
    if (command.type === 'open-drift') {
      if (state.overlay.type === 'none') this.courses.openEditor(state)
    } else if (state.overlay.type === 'drift' && isCarId(command.car)) {
      if (command.type === 'start-drift') this.startDrift(state.overlay, owner, command)
      else this.openDriftGarage(state, command)
    }
  }

  private openDriftGarage(state: AppSnapshot, command: Extract<DriftEditorCommand, { type: 'tune-drift' | 'appearance-drift' }>): void {
    const editor = state.overlay
    if (editor.type !== 'drift') return
    if (command.type === 'appearance-drift' && (!editor.solo || editor.result)) return
    this.dependencies.update({ ...state, overlay: { type: 'garage', returnTo: 'drift', car: command.car, editor,
      ...(command.type === 'appearance-drift' ? { restoreTab: 'paint' as const } : {}) }, notice: null })
  }

  private startDrift(overlay: import('../appState').DriftOverlay, owner: string, command: DriftCommand): void {
    // Only the editor can submit a draft. Retry keeps both the original course and car.
    const layout = overlay.solo ? overlay.layout : command.layout
    const car = overlay.solo && overlay.result ? overlay.car : command.car
    if (!layout || !car) return
    void this.launchDrift(overlay, { ...overlay, owner, epoch: this.dependencies.challengeEpoch?.(),
      layout, car, currentTrack: this.state.currentTrack })
  }

  private driftGarageAction(overlay: Extract<AppSnapshot['overlay'], { returnTo: 'drift' }>, command: AppCommand): boolean {
    const owner = this.driftEditorOwner(this.state)
    if (!owner || this.courses.expired()) {
      this.dependencies.update({ ...this.state, overlay: { type: 'none' }, notice: null })
      return true
    }
    if (command.type !== 'close-overlay') return isDriftEditorCommand(command)
    const selection = overlay.editor.solo && overlay.car ? { ...overlay.editor, car: overlay.car } : overlay.editor
    const editor = withDriftBests(selection, owner, this.state.preferences, this.dependencies.driftBests)
    this.dependencies.update({ ...this.state, overlay: editor, notice: null })
    return true
  }

  private sameDriftOwner(context: DriftReturn): boolean {
    return context.owner === this.dependencies.driftOwner?.() && context.epoch === this.dependencies.challengeEpoch?.()
  }

  private canLaunchDrift(overlay: AppSnapshot['overlay'], context: DriftReturn): boolean {
    const { nearbyBusy, raceSession, isDestroyed } = this.dependencies
    return !isDestroyed?.() && this.driftEditorOwner(this.state) === context.owner && this.state.overlay === overlay &&
      this.sameDriftOwner(context) && !nearbyBusy() && !raceSession.snapshot().state
  }

  private async launchDrift(overlay: AppSnapshot['overlay'], context: DriftReturn): Promise<void> {
    const { editor, driftEditor } = this.state
    try {
      const { prepareDriftPreview } = await import('./driftPreview')
      if (driftEditor && (driftEditor !== this.state.driftEditor || editor !== this.state.editor)) return
      if (!this.canLaunchDrift(overlay, context)) return
      this.startDriftAttempt(context, prepareDriftPreview)
    } catch {
      if (this.canLaunchDrift(overlay, context)) {
        this.dependencies.update({ ...this.state, notice: 'Could not start Drift. Reset the course and try again.' })
      }
    }
  }

  private startDriftAttempt(context: DriftReturn, prepareDriftPreview: typeof import('./driftPreview').prepareDriftPreview): void {
    const build = this.state.preferences.driftBuilds?.[context.car]
    const capture = context.solo || this.publishableDrift(context) ? new DriftPublicationCapture(context.car, build) : undefined
    const ghost = prepareSoloGhost(context, this.dependencies.driftBests)
    const { track, setup } = prepareDriftPreview(context.layout, context.car, this.state.preferences, capture, context)
    const attempt = context.solo && this.dependencies.driftBests
      ? { ...context, bestTarget: driftBestTargets(context, this.state.preferences)(context.car) } : context
    if (!this.startEditorTestDriveSession(track, ghost ? { ...setup, soloDriftGhost: ghost } : setup)) throw new Error('Drift preview unavailable')
    this.driftReturn = { ...attempt, capture }
    if (context.solo) this.soloDrift.begin(context.owner, context.layout, context.car, build)
    this.dependencies.update({ ...this.state, mode: 'race', currentTrack: track, paused: false,
      previewOrigin: context.solo ? 'solo-drift' : 'editor',
      overlay: { type: 'none' }, notice: null })
  }

  private savedDriftAttempt(context: DriftReturn, track: Track) {
    return context.solo ? context.course?.id === track.id : Boolean(this.state.driftEditor)
  }

  private publishableDrift(context: DriftReturn) {
    const track = context.currentTrack
    if (!track?.drift || isSharedTrack(track) || !this.dependencies.driftProofs) return
    if (this.dependencies.trackStore.isLegacyDrift?.(track.id)) return
    if (!this.savedDriftAttempt(context, track)) return
    const saved = this.dependencies.trackStore.find(track.id)
    if (!saved?.drift || !matchesDriftLayout(saved, context.layout)) return
    return saved
  }

  private retainDriftProof(context: DriftReturn): string | undefined {
    const { capture, owner } = context
    if (!capture || !this.sameDriftOwner(context)) return
    const proof = capture.completed()
    const saved = this.publishableDrift(context)
    if (!proof || !saved) return
    try {
      this.dependencies.driftProofs?.save(owner, saved, proof)
    } catch {
      return 'Finished, but the run could not be saved for publication.'
    }
  }

  private leaveDrift(state: AppSnapshot, context: DriftReturn): AppSnapshot {
    this.driftReturn = undefined
    const result = driftResult(this.dependencies.raceSession.snapshot())
    const { currentTrack } = context
    const warning = result?.finished ? this.retainDriftProof(context) : undefined
    if (state.driftEditor) {
      const restored: AppSnapshot = { ...state, currentTrack, mode: 'editor', previewOrigin: undefined,
        paused: false, overlay: { type: 'none' }, notice: warning ?? driftTestResult(result) }
      return restored
    }
    const overlay = this.driftFinishOverlay(context, result)
    return { ...state, currentTrack, mode: 'home', previewOrigin: undefined, paused: false, overlay, notice: warning ?? null }
  }

  private driftFinishOverlay(context: DriftReturn, result: ReturnType<typeof driftResult>): AppSnapshot['overlay'] {
    if (!this.sameDriftOwner(context)) {
      this.soloDrift.cancel()
      return { type: 'none' }
    }
    const ghost = this.dependencies.raceSession.snapshot().setup?.soloDriftGhost
    if (!context.solo || !result?.finished || !result.score) {
      this.soloDrift.cancel()
      return returnToDrift(context, result, this.dependencies.driftBests)
    }
    const verification = this.soloDrift.finish(context.capture?.completed())
    return returnToDrift(context, { ...result, verification }, this.dependencies.driftBests, ghost)
  }

  dispatchArcade(command: AppCommand): boolean {
    if (this.driftReturn || this.state.driftEditor) return false
    if (this.arcadeReturn) return this.dispatchPreview(command)
    if (command.type === 'play-arcade') {
      void this.launchArcade(command.card, command.level, command.car)
      return true
    }
    if (command.type !== 'open-arcade') return false
    const { mode, overlay } = this.state
    if (mode === 'home' && (overlay.type === 'none' || overlay.type === 'arcade')) {
      this.dependencies.update({ ...this.state, overlay: { type: 'arcade', ...(command.card ? { card: command.card } : {}) } })
    }
    return true
  }

  private dispatchPreview(command: AppCommand): boolean {
    switch (command.type) {
      case 'go-home':
      case 'abandon-race':
      case 'exit-editor-test-drive':
        this.dependencies.update(this.arcadeReturn ? this.leaveArcade(this.state) : this.leaveEditorTestDrive(this.state, null))
        return true
      case 'restart-race':
        this.dependencies.raceSession.restart()
        if (this.driftReturn?.solo) this.soloDrift.restart()
        this.dependencies.update({ ...this.state, paused: false, overlay: { type: 'none' } })
        return true
      case 'pause-race':
      case 'resume-race':
        this.dispatchRaceLifecycle(command)
        return true
      case 'close-overlay':
        if (this.state.overlay.type === 'pause') this.dispatchRaceLifecycle({ type: 'resume-race' })
        return true
      default:
        return true
    }
  }

  private async launchArcade(card: ArcadeCard, level: PlaygroundLevel, car: CarId): Promise<void> {
    const overlay = this.arcadeOverlay(card)
    if (!overlay) return
    const currentTrack = this.state.currentTrack
    if (level.rules.kind !== card.kind) {
      this.notifyArcadeFailure('This Arcade challenge is unavailable. Refresh and try again.')
      return
    }
    try {
      const { prepareArcadeAttempt } = await import('../playground/arcadeRun')
      if (!this.isCurrentArcadeLaunch(overlay, currentTrack)) return
      const attempt = prepareArcadeAttempt(level, this.dependencies.geometry, { ...this.state.preferences, car })
      if ('error' in attempt) {
        this.notifyArcadeFailure(attempt.error)
        return
      }
      if (!this.startPreparedArcade(card, attempt)) this.notifyArcadeFailure('Arcade could not start. Try again.')
    } catch (error) {
      console.error('Arcade launch failed.', error)
      if (this.isCurrentArcadeLaunch(overlay, currentTrack)) this.notifyArcadeFailure('Could not load Arcade. Try again.')
    }
  }

  private arcadeOverlay(card: ArcadeCard): ArcadeOverlay | undefined {
    const { mode, overlay, arcade } = this.state
    if (mode !== 'home' || overlay.type !== 'arcade' || arcade || !overlay.card) return undefined
    return overlay.card.kind === card.kind && overlay.card.name === card.name && overlay.card.revision === card.revision ? overlay : undefined
  }

  private isCurrentArcadeLaunch(overlay: ArcadeOverlay, currentTrack: AppSnapshot['currentTrack']): boolean {
    return this.state.mode === 'home' && this.state.overlay === overlay && this.state.currentTrack === currentTrack && !this.dependencies.isDestroyed?.()
  }

  private startPreparedArcade(card: ArcadeCard, attempt: PreparedArcadeAttempt): boolean {
    const { proof, track, setup } = attempt
    const { raceSession, nearbyBusy, update } = this.dependencies
    if (nearbyBusy() || raceSession.snapshot().state || !this.startEditorTestDriveSession(track, { ...setup, arcade: true })) return false
    this.arcadeReturn = { currentTrack: this.state.currentTrack, card, proof }
    update({ ...this.state, mode: 'race', currentTrack: track, paused: false, overlay: { type: 'none' }, arcade: card, notice: null })
    return true
  }

  private notifyArcadeFailure(notice: string): void {
    this.dependencies.update({ ...this.state, notice })
  }

  interruptArcade(state: AppSnapshot): AppSnapshot {
    return state.arcade && state.mode !== 'race' ? this.leaveArcade(state) : state
  }

  private leaveArcade(state: AppSnapshot): AppSnapshot {
    const context = this.arcadeReturn
    if (!context) return state
    const game = this.dependencies.raceSession.snapshot().setup?.playground
    const result = game?.read()
    const proof = context.proof()
    this.arcadeReturn = undefined
    return { ...state, currentTrack: context.currentTrack, mode: 'home', arcade: undefined, paused: false,
      overlay: { type: 'arcade', card: context.card, ...(result?.outcome ? { result } : {}), ...(proof !== undefined ? { proof } : {}) } }
  }

  private isCurrentPlaygroundRequest({ editor, overlay, currentTrack }: AppSnapshot): boolean {
    const state = this.state
    return state.editor === editor && canAuthorPlayground(state) && state.overlay === overlay &&
      state.currentTrack === currentTrack && !this.dependencies.isDestroyed?.()
  }

  private async launchPlayground(level: PlaygroundLevel): Promise<void> {
    const state = this.state
    const { overlay } = state
    if (!canAuthorPlayground(state) || !this.canStartPreview()) return
    try {
      const { prepareAttempt } = await import('../playground/launch')
      if (!this.isCurrentPlaygroundRequest(state)) return
      this.startEditorTestDrive(undefined, prepareAttempt(level, this.state.preferences, this.dependencies.geometry))
    } catch (error) {
      console.error('Playground launch failed.', error)
      if (this.state.overlay === overlay) this.dependencies.update({ ...this.state, notice: 'Could not load this game. Try again.' })
    }
  }

  private canStartPreview(): boolean {
    const { mode, editor, overlay } = this.state
    return mode === 'editor' && !editor.gestureStart && (overlay.type === 'none' || overlay.type === 'editor-menu')
  }

  private startEditorTestDrive(startIndex: number | undefined, attempt?: ReturnType<typeof prepareEditorTestDrive>): void {
    if (!this.canStartPreview()) return
    const { currentTrack, editor, editorUi, preferences } = this.state
    const { raceSession, geometry, nearbyBusy, update } = this.dependencies
    if (!currentTrack || isSharedTrack(currentTrack) || currentTrack.inboxChallengeOrigin) {
      update({ ...this.state, notice: 'Open an editable track to start a test drive.' })
      return
    }
    if (nearbyBusy() || raceSession.snapshot().state) {
      update({ ...this.state, notice: 'Finish or leave the current activity before starting a test drive.' })
      return
    }
    const prepared = attempt ?? prepareEditorTestDrive(currentTrack,
      { ...preferences, car: editorTestCar(this.state) }, geometry, startIndex)
    if ('error' in prepared) {
      update({ ...this.state, notice: prepared.error })
      return
    }

    if (!this.startEditorTestDriveSession(prepared.track, prepared.setup)) {
      update({ ...this.state, notice: 'Test drive could not start. Try again.' })
      return
    }
    this.editorTestDriveReturn = { currentTrack, editor, editorUi }
    update({ ...this.state, currentTrack: prepared.track, previewOrigin: 'editor',
      mode: 'race', paused: false, overlay: { type: 'none' }, notice: null })
  }

  private startEditorTestDriveSession(track: Track, setup: RaceSetup): boolean {
    const { raceSession } = this.dependencies
    try {
      raceSession.start(track, setup)
      return raceSession.snapshot().setup?.editorTestDrive === true
    } catch {
      if (raceSession.snapshot().setup?.editorTestDrive) raceSession.stop()
      return false
    }
  }

  observeEditorTestDrive(snapshot: RaceSessionSnapshot): boolean {
    if (!snapshot.setup?.editorTestDrive) return false
    if (this.driftReturn) {
      if (snapshot.state?.phase === 'finished' || !this.sameDriftOwner(this.driftReturn)) {
        this.dependencies.update(this.leaveDrift(this.state, this.driftReturn))
      }
      return true
    }
    const { result, runId } = snapshot
    if (!result) return true
    const leave = () => {
      if (this.dependencies.isDestroyed?.() || this.dependencies.raceSession.snapshot().runId !== runId) return
      if (snapshot.setup?.arcade) {
        if (this.arcadeReturn) this.dependencies.update(this.leaveArcade(this.state))
      } else if (this.editorTestDriveReturn) {
        const notice = result.playerTime === null ? 'Test drive ended.' : `Test drive complete · ${result.playerTime.toFixed(DRIVE_TIME_DECIMALS)} s`
        this.dependencies.update(this.leaveEditorTestDrive(this.state, notice))
      }
    }
    if (!showPlaygroundFinish(snapshot, leave)) leave()
    return true
  }

  interruptEditorTestDrive(state: AppSnapshot): AppSnapshot {
    return this.courses.project(this.normalizeEditorTestDrive(state))
  }

  private normalizeEditorTestDrive(state: AppSnapshot): AppSnapshot {
    if (this.driftReturn && !this.sameDriftOwner(this.driftReturn)) return this.leaveDrift(state, this.driftReturn)
    return state.previewOrigin && state.mode !== 'race' ? this.leaveEditorTestDrive(state, null) : state
  }

  private leaveEditorTestDrive(state: AppSnapshot, notice: string | null): AppSnapshot {
    if (this.driftReturn) return this.leaveDrift(state, this.driftReturn)
    const draft = this.editorTestDriveReturn
    if (!draft) return state
    this.editorTestDriveReturn = undefined
    const game = this.dependencies.raceSession.snapshot().setup?.playground
    const restored = { ...state, ...draft, mode: 'editor' as const, previewOrigin: undefined, paused: false }
    if (game) {
      const result = game.read()
      return { ...restored, overlay: { type: 'none' }, notice: result.outcome ? previewSummary(game.rules, result) : null }
    }
    return { ...restored, overlay: { type: 'none' }, notice }
  }

  dispatchShopTrial(command: AppCommand): boolean {
    if (command.type === 'test-drive-shop') {
      const pending = this.requestShopTrial(command)
      void pending?.catch(error => this.reportFailedShopTrial(error))
      return true
    }
    if (!this.shopTrial) return false
    if (!this.sameShopTrialProfile(this.shopTrial)) {
      this.finishShopTrial()
      return true
    }
    switch (command.type) {
      case 'go-home':
      case 'abandon-race':
        this.finishShopTrial()
        break
      case 'restart-race':
        this.dependencies.raceSession.restart()
        this.dependencies.update({ ...this.state, paused: false, overlay: { type: 'none' } })
        break
      case 'pause-race':
      case 'resume-race':
        this.dispatchRaceLifecycle(command)
        break
      case 'close-overlay':
        if (this.state.overlay.type === 'pause') this.dispatchRaceLifecycle({ type: 'resume-race' })
        break
    }
    return true
  }

  requestShopTrial(command: Extract<AppCommand, { type: 'test-drive-shop' }>, signal?: AbortSignal): void | Promise<void> {
    if (signal?.aborted || this.pendingShopTrial || !shopTrialAvailable(this.state)) return
    const { overlay } = this.state
    const profile = this.shopTrialProfile()
    const read = this.dependencies.readShopTrialConfig
    const config = read ? read() : DEFAULT_SHOP_CONFIG
    if (!config || !('then' in config)) {
      this.launchShopTrial(command, config)
      return
    }
    this.pendingShopTrial = overlay
    return config.then(terms => {
      const current = this.shopTrialProfile()
      if (signal?.aborted || this.dependencies.isDestroyed?.() || this.state.overlay !== overlay ||
          current.owner !== profile.owner || current.epoch !== profile.epoch) return
      this.launchShopTrial(command, terms)
    }).finally(() => { this.pendingShopTrial = undefined })
  }

  private reportFailedShopTrial(error: unknown): void {
    if (this.state.overlay.type !== 'garage') return
    const notice = error instanceof Error ? error.message : 'Shop test drive could not start.'
    this.dependencies.update({ ...this.state, notice })
  }

  private launchShopTrial(command: Extract<AppCommand, { type: 'test-drive-shop' }>, config: ShopTrialConfig): void {
    const { raceSession, geometry, nearbyBusy } = this.dependencies
    const snapshot = raceSession.snapshot()
    const trial = startShopTrial({ state: this.state, command, geometry, profile: this.shopTrialProfile(),
      config, now: this.dependencies.now(),
      busy: nearbyBusy() || Boolean(snapshot?.state || snapshot?.result) })
    if (trial.kind === 'blocked') {
      if (this.state.overlay.type === 'garage') this.dependencies.update({ ...this.state, notice: trial.notice })
      return
    }
    this.shopTrial = trial.context
    try {
      raceSession.start(SHOP_TRIAL_TRACK, trial.setup)
    } catch (error) {
      // The first race snapshot can fail after the session has already published.
      if (this.shopTrial === trial.context) {
        this.shopTrial = undefined
        if (raceSession.snapshot().setup?.shopTrial) raceSession.stop()
      }
      throw error
    }
    if (this.shopTrial !== trial.context) return
    this.dependencies.update({ ...this.state, currentTrack: SHOP_TRIAL_TRACK,
      mode: 'race', shopTrial: true, paused: false, overlay: { type: 'none' }, newTimeMedal: null, notice: null })
  }

  observeShopTrial(snapshot: RaceSessionSnapshot): boolean {
    if (!snapshot.setup?.shopTrial) return false
    if (this.shopTrial && (snapshot.result || !this.sameShopTrialProfile(this.shopTrial))) this.finishShopTrial()
    return true
  }

  interruptShopTrial(state: AppSnapshot): AppSnapshot {
    const trial = this.shopTrial
    if (!trial) return state
    if (!this.sameShopTrialProfile(trial) || (state.shopTrial && state.mode !== 'race'))
      return this.leaveShopTrial(state, trial)
    return state
  }

  private shopTrialProfile(): ShopTrialContext['profile'] {
    return { owner: this.dependencies.challengeOwner?.(), epoch: this.dependencies.challengeEpoch?.() }
  }

  private sameShopTrialProfile({ profile }: ShopTrialContext): boolean {
    const current = this.shopTrialProfile()
    return profile.owner === current.owner && profile.epoch === current.epoch
  }

  private finishShopTrial(): void {
    if (this.shopTrial) this.dependencies.update(this.leaveShopTrial(this.state, this.shopTrial))
  }

  private leaveShopTrial(state: AppSnapshot, context: ShopTrialContext): AppSnapshot {
    this.shopTrial = undefined
    const currentProfile = this.sameShopTrialProfile(context)
    return { ...state, currentTrack: context.previousTrack, mode: 'home', shopTrial: undefined, paused: false,
      overlay: currentProfile ? context.garage : { type: 'none' },
      notice: currentProfile ? null : 'The test drive ended because your profile changed.' }
  }

  private isRaceResultAlreadyPresented(): boolean {
    return this.state.overlay.type === 'results' ||
      (this.state.overlay.type === 'garage' && this.state.overlay.returnTo === 'results') ||
      (this.state.overlay.type === 'track-share' && this.state.overlay.returnTo.type === 'results')
  }

  private updateCupRaceResult(result: NonNullable<RaceSessionSnapshot['result']>): void {
    if (result.practiceOnly || result.outcome === 'abandoned') return
    const { cup } = this.state
    const { standings } = result
    if (!this.state.cupPublishing && cup?.rounds[cup.index]?.some((driver, index) => driver.id !== standings[index]?.id)) {
      const updated = recordCupResult(retryCupRace(cup), standings, cup.completedAt ?? this.dependencies.now())
      const { progress, notice } = this.dependencies.cupFlow().persistCup(updated)
      this.dependencies.update({ ...this.state, cup: updated, cupProgress: progress, notice })
    }
  }

  private saveFinishedRaceResult(snapshot: RaceSessionSnapshot, result: NonNullable<RaceSessionSnapshot['result']>): void {
    const cup = this.completedRaceCup(snapshot, result)
    const scores = this.dependencies.scoresForTracks(this.state.tracks)
    const track = this.state.currentTrack
    const previousMedal = track ? timeMedal(track, this.state.scoresByTrack[track.id] ?? []) : null
    const earnedMedal = track ? timeMedal(track, scores[track.id] ?? []) : null
    const savedCup = cup ? this.dependencies.cupFlow().persistCup(cup) : null
    this.dependencies.update({
      ...this.state,
      paused: true,
      scoresByTrack: scores,
      newTimeMedal: promotedTimeMedal(previousMedal, earnedMedal),
      cupProgress: savedCup?.progress ?? this.state.cupProgress,
      cup,
      overlay: { type: 'results' },
      notice: savedCup?.notice ?? this.state.notice,
    })
  }

  private completedRaceCup(snapshot: RaceSessionSnapshot, result: NonNullable<RaceSessionSnapshot['result']>): CircuitCup | null {
    const cup = this.state.cup ? recordCupResult(this.state.cup, result.standings, this.dependencies.now()) : null
    if (!cup?.solo || cup.rounds.length !== cup.index + 1 || !snapshot.track || !snapshot.setup) return cup
    return this.captureCupReplay(cup, snapshot.track, snapshot.setup)
  }

  private captureCupReplay(cup: CircuitCup, track: Track, setup: RaceSetup): CircuitCup {
    const replay = this.dependencies.raceSession.creatorGhostChallenge?.(track, setup, true)
    const candidate = { trackId: track.id, revision: track.raceRevision ?? track.updatedAt, replay }
    const timeMs = cup.rounds[cup.index]?.[0]?.finishTimeMs
    const ghost = cup.fixedBoard ? decodeFixedRoundGhost(candidate, cup.fixedBoard, cup.index, cup.car, timeMs)
      : cup.weeklyId === undefined ? undefined : decodeWeeklyRoundGhost(candidate, cup.weeklyId, cup.index, timeMs, cupWeeklyResolver(cup))
    const rounds = [...(cup.roundGhosts ?? Array.from({ length: cup.index }, () => null))].slice(0, cup.index)
    const roundGhosts = [...rounds, ghost ?? null]
    return { ...cup, roundGhosts: cup.fixedBoard && JSON.stringify(roundGhosts).length > MAX_WEEKLY_GHOST_JSON ? [...rounds, null] : roundGhosts }
  }

  private repeatSavedRace(): void {
    if (this.state.mode !== 'home' || this.state.overlay.type !== 'none' || this.dependencies.nearbyActive()) return
    const saved = this.resolveLastRace()
    if (!saved) {
      this.dependencies.update({ ...this.state, mode: 'home', ...raceAgainTrackFields(undefined), overlay: { type: 'track-library', purpose: 'race' }, ...this.dependencies.librarySnapshot(), notice: 'Last race is no longer available. Choose a track.' })
      return
    }
    if (saved.race.challenge) {
      void this.resumeSavedChallenge(saved)
    } else this.prepareSavedRace(saved)
  }

  private startSkinTrial(command: Extract<AppCommand, { type: 'test-drive-skin' }>): void {
    const state = this.state
    if (!skinTrialAvailable(state) || this.dependencies.nearbyActive() ||
        !this.dependencies.cloud.hasCupPractice() || !matchesVehicleSkin(command.skin, command.car)) return
    const track = state.currentTrack
    const path = track && this.dependencies.geometry.get(track).path
    if (!track || track.drift || !path || !validateTrack(track, path.totalLength, path).ready) {
      this.dependencies.update({ ...state, notice: 'Choose a race-ready track in Race Setup before starting a test drive.' })
      return
    }
    this.dependencies.ranked.cancel()
    this.dependencies.raceSession.start(track, this.soloSetup(track, undefined, command))
    this.dependencies.update({ ...this.state, mode: 'race', paused: false, overlay: { type: 'none' }, newTimeMedal: null, notice: null })
  }

  dispatchRaceStart(command: AppCommand): boolean {
    const locked = friendChallengeSetup(this.state.currentTrack)
    switch (command.type) {
      case 'test-drive-skin':
        this.startSkinTrial(command)
        break
      case 'start-race':
        // A Nearby lobby must never launch a solo race, even via stale UI commands.
        if (this.state.overlay.type === 'nearby' ||
            (this.state.overlay.type === 'track-library' && this.state.overlay.purpose === 'nearby-host')) break
        this.startRace(command.ghostOpponent, command.setupMode)
        break
      case 'set-race-lighting':
        if (this.state.overlay.type === 'race-setup' && !locked) this.dependencies.update({ ...this.state, raceLighting: command.lighting })
        break
      case 'set-race-weather':
        if (this.state.overlay.type === 'race-setup' && !locked) this.dependencies.update({ ...this.state, raceWeather: command.weather })
        break
      case 'race-again': {
        this.repeatSavedRace()
        break
      }
      default:
        return false
    }
    return true
  }

  private canPauseRace(): boolean {
    if (this.state.mode !== 'race') return false
    const overlay = this.state.overlay
    switch (overlay.type) {
      case 'results':
      case 'garage': return false
      case 'track-share': return overlay.returnTo.type !== 'results'
      case 'nearby': return overlay.shareReturnTo?.type !== 'results'
      default: return true
    }
  }

  /** Only a paused solo run may be abandoned; cancel any ranked proof before publishing DNF. */
  private abandonPausedRace(): void {
    if (this.state.mode !== 'race' || this.state.overlay.type !== 'pause' || this.dependencies.nearbyActive()) return
    this.dependencies.ranked.cancel()
    this.dependencies.raceSession.abandon()
  }

  dispatchRaceLifecycle(command: AppCommand): boolean {
    switch (command.type) {
      case 'pause-race':
              if (this.canPauseRace()) {
                if (!this.dependencies.nearbyActive()) this.dependencies.raceSession.setPaused(true)
                this.dependencies.update({
                  ...this.state,
                  paused: true,
                  overlay: { type: 'pause' },
                })
              }
              break
      case 'abandon-race':
        this.abandonPausedRace()
        break
      case 'resume-race':
              if (this.state.mode === 'race' && this.state.overlay.type !== 'results' && this.state.overlay.type !== 'garage') {
                this.dependencies.raceSession.setPaused(false)
                this.dependencies.update({
                  ...this.state,
                  paused: false,
                  overlay: { type: 'none' },
                })
              }
              break
      case 'race-best-ghost': {
              const race = personalRematch(this.dependencies.raceSession.snapshot())
              if (this.state.mode === 'race' && !this.state.cup?.solo && race &&
                  this.dependencies.raceSession.ghostTime?.(race.track, race.setup) != null) {
                this.dependencies.raceSession.start(race.track, race.setup)
                if (!this.state.cup) this.rememberRace()
                this.dependencies.update({ ...this.state, paused: false, overlay: { type: 'none' }, notice: null })
              }
              break
            }
      default:
        return false
    }
    return true
  }

  private switchPractice(command: Extract<AppCommand, { type: 'practice-sector' | 'return-to-full-race' }>): void {
    const { raceSession, update } = this.dependencies
    const race = raceSession.snapshot()
    const { track } = race
    if (!track || this.state.overlay.type !== 'results' || this.dependencies.nearbyBusy()) return
    const target = this.practiceTarget(race, command)
    if (!target) return
    raceSession.start(track, target)
    update({ ...this.state, paused: false, overlay: { type: 'none' }, newTimeMedal: null, notice: null })
  }

  private practiceTarget(race: RaceSessionSnapshot, command: Extract<AppCommand, { type: 'practice-sector' | 'return-to-full-race' }>) {
    const { state, setup } = race
    if (!setup || !state) return
    if (command.type === 'return-to-full-race') return race.result?.practiceOnly ? setup.sectorPractice?.source : undefined
    if (!allowsSectorPractice(this.state, race) || !this.dependencies.raceSession.coaching?.() || !safeSector(state, command.gate)) return
    return sectorSetup(setup, command.gate)
  }

  dispatchRaceRestart(command: AppCommand): boolean {
    if (command.type === 'practice-sector' || command.type === 'return-to-full-race') {
      this.switchPractice(command)
      return true
    }
    if (command.type !== 'restart-race') return false
    if (this.state.mode !== 'race' || this.state.overlay.type === 'garage' || this.dependencies.nearbyActive()) return true
    const session = this.dependencies.raceSession
    if (session.snapshot()?.setup?.skinTrial && !this.dependencies.cloud.hasCupPractice()) {
      this.dependencies.update({ ...this.state, notice: 'Test drive access has expired.' })
      return true
    }
    this.restartWithCupProgress(session)
    return true
  }

  private restartWithCupProgress(session: RaceSessionPort): void {
    const cup = this.state.cup ? retryCupRace(this.state.cup) : null
    const savedCup = cup ? this.dependencies.cupFlow().persistCup(cup) : null
    session.restart()
    this.dependencies.update({
      ...this.state,
      paused: false,
      cup,
      cupProgress: savedCup?.progress ?? this.state.cupProgress,
      overlay: { type: 'none' },
      notice: savedCup?.notice ?? null,
    })
  }

  private prepareSavedRace(saved: { race: LastRace; track: Track }): void {
    const { setup } = saved.race
    this.dependencies.update({ ...this.state, currentTrack: saved.track,
      editor: createEditorState(saved.track.points, saved.track.trees, saved.track.start, saved.track.terrain, saved.track),
      raceAgainSelection: raceAgainSelection(saved.track, setup),
      raceLighting: setup.lighting ?? saved.track.lighting,
      raceWeather: setup.weather ?? DEFAULT_WEATHER,
      mode: 'home', paused: false, cup: null, overlay: { type: 'race-setup' }, notice: null })
  }

  private async resumeSavedChallenge(saved: { race: LastRace; track: Track }): Promise<void> {
    if (this.restoringChallenge || this.state.mode !== 'home' || this.state.overlay.type !== 'none') return
    this.restoringChallenge = true
    const state = this.state
    const epoch = this.dependencies.challengeEpoch?.()
    const current = () => !this.dependencies.isDestroyed?.() && this.state === state &&
      this.dependencies.challengeEpoch?.() === epoch && this.dependencies.challengeOwner?.() === saved.race.challenge?.owner
    try {
      const track = await restoreLastChallenge(saved.race, saved.track, this.dependencies.receivedGhosts, this.dependencies.localSigner)
      if (!current()) return
      this.prepareSavedRace({ race: saved.race, track })
    } catch (error) {
      console.error('Saved challenge could not be reopened.', error)
      if (current()) this.dependencies.update({ ...this.state, ...raceAgainTrackFields(undefined), notice: 'Challenge unavailable. Reopen it from your inbox.' })
    } finally {
      this.restoringChallenge = false
    }
  }

  rememberRace(): void {
    if (!this.dependencies.lastRaceStore) return
    const { track, setup } = this.dependencies.raceSession.snapshot()
    if (!track || !setup || setup.cupPractice || setup.cupTraining || isRaceTestDrive(setup)) return
    this.dependencies.lastRaceStore?.save({ trackId: track.id, course: courseIdentity(track), ...(track.inboxChallengeOrigin ? { challenge: track.inboxChallengeOrigin } : {}), setup: { ...setup, mode: setup.mode ?? 'normal', lighting: setup.lighting ?? track.lighting } })
  }

  resolveLastRace(): { race: LastRace; track: Track } | null {
    const race = this.dependencies.lastRaceStore?.load()
    if (!race || race.setup.cupTraining || isRaceTestDrive(race.setup)) return null
    const track = this.dependencies.trackStore.find(race.trackId) ?? OFFICIAL_COURSES.find((entry) => entry.track.id === race.trackId)?.track
    if (!track || track.drift || courseIdentity(track) !== race.course) return null
    const { path } = this.dependencies.geometry.get(track)
    if (!validateTrack(track, path.totalLength, path).ready) return null
    return this.lastRaceAvailable(race, track) ? { race, track } : null
  }

  private lastRaceAvailable(race: LastRace, track: Track) {
    if (race.challenge) return Boolean(this.dependencies.receivedGhosts && this.dependencies.challengeOwner?.() === race.challenge.owner)
    return race.setup.mode !== 'ghost' || this.dependencies.raceSession.ghostTime?.(track, race.setup) != null
  }

  private soloSetup(track: Track, ghostOpponent?: RaceSetup['ghostOpponent'], trial?: Extract<AppCommand, { type: 'test-drive-skin' }>,
    setupMode?: AppSnapshot['preferences']['raceMode']): RaceSetup {
    const { overlay, preferences: saved, raceLighting, raceWeather } = this.state
    const preparing = overlay.type === 'race-setup' || (trial && overlay.type === 'garage' && overlay.returnTo === 'race-setup')
    const selected = raceAgainPreferences(this.state)
    const fallback = this.state.raceAgainSelection?.trackId === track.id && selected.raceMode === 'ghost' &&
      (setupMode === 'normal' || setupMode === 'time-trial') && !track.inboxChallengeOrigin
    const preferences = trial ? { ...saved, car: trial.car, raceMode: 'normal' as const }
      : fallback ? { ...selected, raceMode: setupMode } : selected
    const setup = raceSetupFromPreferences(track, preferences, preparing ? raceLighting ?? track.lighting : track.lighting,
      Math.random, preparing ? raceWeather : DEFAULT_WEATHER)
    if (trial) return { ...setup, skinTrial: trial.skin }
    if (setup.mode === 'ghost' && ghostOpponent && !track.inboxChallengeOrigin) return { ...setup, ghostOpponent }
    return setup
  }

  private canOpenChallenge(track: Track) {
    return !track.inboxChallengeOrigin ||
      (this.state.overlay.type === 'race-setup' && this.dependencies.challengeOwner?.() === track.inboxChallengeOrigin.owner)
  }

  private startRace(ghostOpponent?: 'personal' | 'creator', setupMode?: AppSnapshot['preferences']['raceMode']): void {
    if (this.state.currentTrack?.drift) return
    this.dependencies.ranked.cancel()
    const track = this.state.currentTrack
    if (!track) {
      this.dependencies.update({
        ...this.state,
        mode: 'editor',
        notice: 'Create a track before starting a race',
      })
      return
    }
    if (!this.canOpenChallenge(track)) {
      this.dependencies.update({ ...this.state, notice: 'Reopen the challenge from its original inbox account.' })
      return
    }
    const { path } = this.dependencies.geometry.get(track)
    const validation = validateTrack(track, path.totalLength, path)
    if (validation.ready) {
      const setup = this.soloSetup(track, ghostOpponent, undefined, setupMode)
      if (this.state.raceAgainSelection?.trackId === track.id && setup.mode === 'ghost' &&
          this.dependencies.raceSession.ghostTime?.(track, setup) == null) {
        this.dependencies.update({ ...this.state, notice: 'This ghost is no longer available. Choose another race mode.' })
        return
      }
      this.dependencies.raceSession.start(track, setup)
      this.rememberRace()
    }
    this.dependencies.update(
      validation.ready
        ? {
            ...this.state,
            raceAgainSelection: undefined,
            mode: 'race',
            paused: false,
            overlay: { type: 'none' },
            notice: null,
          }
        : {
            ...this.state,
            mode: 'editor',
            paused: false,
            notice: validation.message,
          },
    )
  }
}

function driftTestResult(result: import('../appState').DriftOverlay['result']): string | null {
  if (!result) return null
  return result.finished ? `${result.score} pts · Best slide +${result.bestSlide}` : 'DNF · Finish before time runs out.'
}

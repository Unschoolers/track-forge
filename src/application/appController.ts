import { RankedRaceFlow, type RankedPublication, type RankedRunStatus } from '@/application/race/rankedRaceFlow'
import { isFeatureLabSkin } from '@/domain/progression/featureLab'
import { VEHICLE_SKINS, type VehicleSkinId } from '@/domain/progression/vehicleSkins'
import { decodeWeeklyRoundGhost } from '@/domain/race/weeklyCupGhost'
import { createPlayerBuilds } from '@/domain/race/playerStatAllocation'
import type { PersonalSync } from '@/application/progression/personalSync'
import type { CloudRewardQueue } from '@/application/progression/cloudRewardQueue'
import { decodeWeeklyRewardSubmission, type RewardIntegrity } from '@/domain/progression/rewards'
import type { CloudActivityQueue } from '@/application/progression/cloudActivityQueue'
import { CloudHttpError } from '@/application/progression/cloudHttp'
import { syncRetryAt } from '@/application/progression/cloudSyncRetry'
import type { CloudProgressPort, CloudSyncInfo, CloudSyncProgress } from '@/application/progression/cloudProgress'
import type { QuestSnapshot } from '@/application/progression/questService'
import { getCarPaint, PAINT_IDS, type PaintReward } from '@/domain/progression/carPaint'
import { pendingQuestRewards, type QuestEvent, type QuestClaim, type QuestPeriod } from '@/domain/progression/quests'
import { isNearbyQuestWin, questEventForRace } from '@/application/progression/questService'
import { normalizeSceneryTransform } from '@/domain/track/sceneryTransform'
import type { NearbyRace } from '@/application/multiplayer/nearbyRace'
import { CupFlow } from '@/application/race/cupFlow'
import { normalizeEditorSceneryChoice } from '@/application/appState'
import { courseIdentity, timeMedal, promotedTimeMedal } from '@/application/race/raceRecords'
import { collectTrackScores } from '@/application/race/trackScoreCollection'
import { decideTrackSelection, raceSetupFromSelection, retainRaceSetupReturn, restoreRaceSetup, type TrackSelectionDecision } from '@/application/race/trackSelectionPolicy'
import { OFFICIAL_COURSES } from '@/domain/track/officialCircuits'
import { DEFAULT_CUP_TRACK_IDS, completedCupSubmission, recordCupResult, retryCupRace, type CircuitCup } from '@/application/race/circuitCup'
import type {
  CupStore,
  LastRace,
  LastRaceStore,
  Persistence,
  Preferences,
  PreferencesStore,
  ScoreEntry,
  ScoreStore,
  TrackStore,
} from '@/application/ports/storage'
import {
  createEditorState,
  type EditorCommand,
} from '@/domain/editor/editorState'
import { DEFAULT_TERRAIN_BRUSH_RADIUS } from '@/domain/config'
import { gridPositionsForPlayer } from '@/domain/race/startGrid'
import { DEFAULT_WEATHER } from '@/domain/race/weather'
import { garageRematchAvailable, raceSetupFromPreferences, retuneRaceSetup, withFreshStartGrid } from '@/application/race/raceSetup'
import {
  TrackLibraryService,
  type TrackMutationResult,
} from '@/application/library/trackLibraryService'
import { parseSharedTrackImport } from '@/application/library/trackImport'
import type { IncomingTrackImportError } from '@/application/library/incomingTrackImport'
import { asTrackId, type Track, type TrackId } from '@/domain/model'
import { validateTrack } from '@/domain/track/trackValidation'
import { isTrackShortCode } from '@/domain/track/trackDiscovery'
import { EventBus, type Unsubscribe } from '@/application/eventBus'
import type {
  AppCommand,
  AppEvent,
  AppSnapshot,
  OverlayReturn,
} from '@/application/appState'
import type { RaceSessionPort, RaceSessionSnapshot } from '@/application/race/raceSession'
import type { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { EditorSession } from '@/application/editor/editorSession'
import { EditorExitFlow } from '@/application/editor/editorExitFlow'
import { reduceEditorUi } from '@/application/editor/editorUiReducer'
import { isSeededTrack, normalizeDisplayName } from '@/domain/track/trackCreator'
import { isSharedTrack, SHARED_TRACK_READ_ONLY_MESSAGE } from '@/domain/track/trackAccess'

export interface AppControllerDependencies {
  readonly nearby?: NearbyRace | undefined
  readonly lastRaceStore?: LastRaceStore
  readonly cupStore?: CupStore
  readonly cloudProgress?: CloudProgressPort
  readonly cloudActivityQueue?: CloudActivityQueue
  readonly cloudRewardQueue?: CloudRewardQueue
  readonly personalSync?: Pick<PersonalSync, 'enabled' | 'sync'>
  readonly trackStore: TrackStore
  readonly scoreStore: ScoreStore
  readonly preferencesStore: PreferencesStore
  readonly raceSession: RaceSessionPort
  readonly geometry: TrackGeometryService
  readonly isOnline?: () => boolean
  readonly now?: () => number
  readonly createTrackId?: () => TrackId
  readonly createCreatorId?: () => string
}

/** A deliberate lifecycle pause, not a failed synchronization. */
class AutomaticSyncPause extends Error {
  constructor(readonly causeKind: 'background' | 'offline' | 'navigation' | 'account') {
    super('Automatic synchronization paused: ' + causeKind)
  }
}

export class AppController {
  private readonly events = new EventBus<AppEvent>()
  private readonly cloudSyncEvents = new EventBus<void>()
  private readonly now: () => number
  private readonly library: TrackLibraryService
  private state: AppSnapshot
  private readonly cupFlow: CupFlow
  private readonly rankedFlow: RankedRaceFlow | undefined
  private rankedCandidate: { readonly publication: RankedPublication; readonly localId: TrackId; readonly owner: string; readonly epoch: number } | undefined
  private pendingCreatorId: string | undefined
  private persistencePending = false
  private persistenceSettled: Promise<void> = Promise.resolve()
  private releasePersistence: (() => void) | undefined
  private incomingTrackImports: Promise<void> = Promise.resolve()
  private readonly importAvailabilityWaiters = new Set<() => void>()
  private destroyed = false
  private editorSessionInstance: EditorSession | undefined
  private editorExitFlowInstance: EditorExitFlow | undefined
  private beforeNearbyTrack: Track | null | undefined
  private readonly unsubscribeNearby: (() => void) | undefined
  private readonly unsubscribeNearbyStart: (() => void) | undefined
  private readonly unsubscribeNearbyCountdown: (() => void) | undefined
  private unsubscribeRace: (() => void) | undefined
  private lastQuestRunId: number | undefined
  private nearbyQuestWinRecorded = false
  private cloudBusy = false
  private nameRegistrationKey: string | undefined
  private nameRegistrationPending = false
  private nameRegistrationFailed = false
  private readonly presentedRacerCards = new Set<string>()
  private startupFollowupPending = false
  private followupOwner: string | undefined
  private followupReuseFresh = true
  private followupAttempts = 0
  private followupRetryAt: number | null = null
  private followupTimer: ReturnType<typeof setTimeout> | undefined
  private automaticSync: AbortController | undefined
  private cloudForeground = true
  private cloudError: string | null = null
  private personalSyncNotice: string | null = null
  private rewardHistory: { owner: string; integrity: RewardIntegrity } | undefined
  private syncHistory: { owner: string; lastAttempt: number; lastSuccess: number | null; lastError: string | null; lastResult: string | null; phase: string | null; errorPhase: string | null; phaseDurationsMs: Record<string, number>; lastPause: CloudSyncInfo['lastPause'] } | undefined

  constructor(private readonly dependencies: AppControllerDependencies) {
    this.now = dependencies.now ?? (() => Date.now())
    this.rankedFlow = dependencies.cloudProgress ? new RankedRaceFlow(dependencies.cloudProgress, dependencies.raceSession, status => this.onRankedStatus(status)) : undefined
    this.library = new TrackLibraryService({
      trackStore: dependencies.trackStore,
      scoreStore: dependencies.scoreStore,
      createId:
        dependencies.createTrackId ??
        (() =>
          asTrackId(
            `track-${this.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
          )),
      now: this.now,
    })
    const tracks = this.library.list()
    // New installations can race a built-in without persisting a legacy starter.
    const currentTrack = tracks[0] ?? OFFICIAL_COURSES[0]?.track ?? null
    this.state = {
      mode: 'home',
      quests: this.gameplayQuests(),
      featureLab: this.hasFeatureLab(),
      raceAgainTrackName: this.resolveLastRace()?.track.name,
      cupProgress: dependencies.cupStore?.load() ?? { checkpoint: null, bestPlacement: null, lineup: DEFAULT_CUP_TRACK_IDS },
      paused: false,
      overlay: { type: 'none' },
      tracks,
      currentTrack,
      editor: createEditorState(
        currentTrack?.points ?? [],
        currentTrack?.trees ?? [],
        currentTrack?.start,
        currentTrack?.terrain,
        currentTrack ?? {},
      ),
      editorUi: {
        tool: 'draw',
        surface: 'street',
        structure: 'overpass',
        terrainBrush: {
          mode: 'raise',
          radius: DEFAULT_TERRAIN_BRUSH_RADIUS,
        },
        grid: false,
        cameraRequest: null,
        selectedCrossing: null,
        selectedPoint: null,
      },
      preferences: dependencies.preferencesStore.load(),
      scoresByTrack: this.scoresForTracks(tracks),
      notice: null,
    }
    this.cupFlow = new CupFlow({
      snapshot: () => this.state,
      update: (state) => this.update(state),
      tracks: () => this.library.list(),
      librarySnapshot: () => this.librarySnapshot(),
      goHome: () => this.dispatch({ type: 'go-home' }),
      rewardOwner: () => this.cloudOwner(),
      queueWeeklyReward: cup => this.queueWeeklyReward(cup),
      cupStore: dependencies.cupStore,
      cloud: dependencies.cloudProgress,
      isOnline: () => dependencies.isOnline?.() ?? true,
      nearby: dependencies.nearby,
      raceSession: dependencies.raceSession,
      geometry: dependencies.geometry,
    })
    dependencies.nearby?.setIdentity(this.state.preferences.playerIdentity)
    dependencies.nearby?.setPaintProvider?.(car => getCarPaint(this.state.quests?.ledger.paintGarage, car).equipped)
    dependencies.nearby?.setNeonColorProvider?.(() => this.state.preferences.neonColor)
    dependencies.nearby?.setSkinProvider?.(car => car === 'yellow' && this.state.quests?.vintageSkin === 'equipped' ? 'yellow:vintage' : undefined)
    dependencies.nearby?.setDisplayName(this.state.preferences.displayName)
    this.unsubscribeNearbyStart = dependencies.nearby?.onStart(({ track, car, laps, lighting, gridSlot, startsAt }) => {
      if (this.state.overlay.type !== 'nearby' &&
          !(this.state.mode === 'race' && this.state.overlay.type === 'results')) return
      this.nearbyQuestWinRecorded = false
      if (this.beforeNearbyTrack === undefined) this.beforeNearbyTrack = this.state.currentTrack
      dependencies.raceSession.start(track, {
        car, laps, lighting, difficulty: this.state.preferences.difficulty, mode: 'nearby',
        gridPositions: gridPositionsForPlayer(gridSlot),
      }, startsAt)
      this.update({ ...this.state, mode: 'race', currentTrack: track, paused: false, cup: null, overlay: { type: 'none' }, notice: null })
    })
    this.unsubscribeNearbyCountdown = dependencies.nearby?.onCountdown((startsAt) => {
      dependencies.raceSession.scheduleNearbyStart?.(startsAt)
    })
    this.unsubscribeNearby = dependencies.nearby?.subscribe(() => {
      const status = dependencies.nearby?.snapshot()
      if (status?.phase === 'racing' && this.recordNearbyQuestWin() && this.state.overlay.type === 'results') {
        this.update({ ...this.state, notice: null })
      }
      if (this.state.overlay.type === 'nearby' && !this.state.overlay.shareReturnTo && this.state.mode === 'race' &&
          status?.phase === 'idle' && status.error) {
        this.update({ ...this.state, mode: 'home', paused: false, overlay: { type: 'none' }, notice: status.error })
        return
      }
      if (this.state.overlay.type === 'nearby') {
        // A failed/disconnected initial lobby must not keep a stale confirmation.
        this.update(status?.phase === 'idle' && this.state.overlay.confirmLeave
          ? { ...this.state, overlay: { type: 'nearby' } }
          : { ...this.state })
        return
      }
      if (status?.phase === 'lobby' && this.state.mode === 'race' && this.beforeNearbyTrack !== undefined && this.state.overlay.type === 'results') {
        this.update({ ...this.state, overlay: { type: 'nearby' }, notice: null })
        return
      }
      if (status?.phase !== 'idle' || !status.error || this.state.mode !== 'race' ||
          this.beforeNearbyTrack === undefined) return
      if (this.state.overlay.type === 'results') {
        this.update({ ...this.state, notice: status.error })
      } else {
        this.update({ ...this.state, mode: 'home', paused: false, overlay: { type: 'none' }, notice: status.error })
      }
    })
    this.unsubscribeRace = dependencies.raceSession.subscribe(snapshot => this.handleRaceSnapshot(snapshot))
  }

  // Keep the lightweight snapshot available for existing consumers, but do not
  // instantiate editor services on Home, race, or unrelated navigation paths.
  private get editorSession(): EditorSession {
    this.editorSessionInstance ??= new EditorSession(this.dependencies.trackStore, this.now, this.dependencies.cloudProgress
      ? (track, previous) => {
        if (isSeededTrack(track) || isSharedTrack(track)) return
        const ready = (candidate: Track): boolean => {
          const { path } = this.dependencies.geometry.get(candidate)
          return validateTrack(candidate, path.totalLength, path).ready
        }
        if (ready(track) && (!previous || !ready(previous))) {
          this.recordQuestActivity({ kind: 'build', trackId: track.id })
        }
      } : undefined)
    return this.editorSessionInstance
  }

  private get editorExitFlow(): EditorExitFlow {
    this.editorExitFlowInstance ??= new EditorExitFlow({
      snapshot: () => this.state,
      update: (state) => this.update(state),
      dispatch: (command) => this.dispatch(command),
      editorSession: this.editorSession,
      library: this.library,
      trackStore: this.dependencies.trackStore,
      librarySnapshot: () => this.librarySnapshot(),
      creator: () => this.creator(),
      applyTrackMutation: (result) => this.applyTrackMutation(result, true),
      persist: (result, complete) => this.completePersistence(result, complete),
    })
    return this.editorExitFlowInstance
  }

  private handleRaceSnapshot(snapshot: RaceSessionSnapshot): void {
    this.rankedFlow?.observe(snapshot)
    const result = snapshot.result
    if (!result || this.state.mode !== 'race' || this.state.overlay.type === 'nearby') return
    if (this.isRaceResultAlreadyPresented()) {
      this.updateCupRaceResult(result)
      return
    }
    if (result.featureLab) {
      this.update({ ...this.state, paused: true, newTimeMedal: null, overlay: { type: 'results' } })
      return
    }
    const questEvent = questEventForRace(result)
    if (questEvent && (snapshot.runId === undefined || snapshot.runId !== this.lastQuestRunId)) {
      this.lastQuestRunId = snapshot.runId
      this.recordQuestActivity(questEvent)
    }
    if (result.mode === 'nearby') this.recordNearbyQuestWin()
    if (result.mode === 'nearby' || result.mode === 'boost-practice') {
      this.update({ ...this.state, paused: true, newTimeMedal: null, overlay: { type: 'results' } })
      return
    }
    this.saveFinishedRaceResult(snapshot, result)
  }

  private isRaceResultAlreadyPresented(): boolean {
    return this.state.overlay.type === 'results' ||
      (this.state.overlay.type === 'garage' && this.state.overlay.returnTo === 'results') ||
      (this.state.overlay.type === 'track-share' && this.state.overlay.returnTo.type === 'results')
  }

  private updateCupRaceResult(result: NonNullable<RaceSessionSnapshot['result']>): void {
    const { cup } = this.state
    const { standings } = result
    if (!this.state.cupPublishing && cup?.rounds[cup.index]?.some((driver, index) => driver.id !== standings[index]?.id)) {
      const updated = recordCupResult(retryCupRace(cup), standings, cup.completedAt ?? this.now())
      const { progress, notice } = this.cupFlow.persistCup(updated)
      this.update({ ...this.state, cup: updated, cupProgress: progress, notice })
    }
  }

  private saveFinishedRaceResult(snapshot: RaceSessionSnapshot, result: NonNullable<RaceSessionSnapshot['result']>): void {
    const cup = this.completedRaceCup(snapshot, result)
    const scores = this.scoresForTracks(this.state.tracks)
    const track = this.state.currentTrack
    const previousMedal = track ? timeMedal(track, this.state.scoresByTrack[track.id] ?? []) : null
    const earnedMedal = track ? timeMedal(track, scores[track.id] ?? []) : null
    const savedCup = cup ? this.cupFlow.persistCup(cup) : null
    this.update({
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
    const cup = this.state.cup ? recordCupResult(this.state.cup, result.standings, this.now()) : null
    if (!cup?.solo || cup.weeklyId === undefined || cup.rounds.length !== cup.index + 1 || !snapshot.track || !snapshot.setup) return cup
    const track = snapshot.track
    const replay = this.dependencies.raceSession.creatorGhostChallenge?.(track, snapshot.setup, true)
    const ghost = decodeWeeklyRoundGhost({ trackId: track.id, revision: track.raceRevision ?? track.updatedAt, replay },
      cup.weeklyId, cup.index, cup.rounds[cup.index]?.find(driver => driver.id === 'player')?.finishTimeMs)
    const rounds = [...(cup.roundGhosts ?? Array.from({ length: cup.index }, () => null))].slice(0, cup.index)
    return { ...cup, roundGhosts: [...rounds, ghost ?? null] }
  }

  snapshot(): AppSnapshot {
    return this.state
  }

  subscribe(listener: (snapshot: AppSnapshot) => void): Unsubscribe {
    return this.events.subscribe((event) => listener(event.snapshot))
  }

  /** Import a native file and resolve only after its library write and UI update finish. */
  importIncomingTrack(content: string): Promise<void> {
    const operation = this.incomingTrackImports.then(async () => {
      if (this.destroyed) return
      return this.importTrack(content, () => this.shouldPreserveNativeImportUi())
    })
    this.incomingTrackImports = operation.catch((error: unknown) => {
      console.error('Incoming track import failed unexpectedly.', error)
    })
    return operation
  }

  /** Marketplace imports are account-bound and resolve only after the shared import commits. */
  async importMarketplaceTrack(content: string, owner: string, epoch: number | undefined, isCurrent: () => boolean, shortCode?: string, intent?: 'race', publication?: RankedPublication): Promise<void> {
    if (shortCode !== undefined && !isTrackShortCode(shortCode)) throw new Error('Marketplace returned an invalid track code.')
    const cloud = this.dependencies.cloudProgress
    const sameAccount = (): boolean => {
      const account = cloud?.snapshot()
      return Boolean(account?.userId === owner && account.trackBackupsAllowed && cloud?.accountEpoch?.() === epoch)
    }
    const origin = this.state.overlay
    const race = intent === 'race'
    const active = () => !this.destroyed && sameAccount() && isCurrent() &&
      (!race || (this.state.mode === 'home' && origin.type === 'track-market' && this.state.overlay === origin))
    const result = await this.importSharedTrack(content, active, undefined, shortCode, race)
    if (!result.ok) throw new Error(result.message)
    if (!active()) return
    if (race) {
      this.rankedCandidate = publication && epoch !== undefined && cloud?.snapshot()?.rankedRacingAllowed
        ? { publication, localId: result.track.id, owner, epoch } : undefined
      this.selectTrackForRace(result.track.id)
    } else this.update({ ...this.state, ...this.librarySnapshot() })
  }

  /** Only open the exact signed ghost from the current authenticated inbox. */
  async importInboxChallenge(content: string, owner: string, epoch: number | undefined, isCurrent: () => boolean): Promise<void> {
    const cloud = this.dependencies.cloudProgress
    const origin = this.state.overlay
    const active = () => !this.destroyed && isCurrent() && this.state.mode === 'home' &&
      origin.type === 'inbox' && this.state.overlay === origin &&
      cloud?.snapshot()?.userId === owner && cloud.snapshot()?.trackChallengesAllowed === true && cloud.accountEpoch?.() === epoch
    if (!active()) throw new Error('Inbox account or screen changed.')
    const result = await this.importSharedTrack(content, active, undefined, undefined, true, true)
    if (!result.ok) throw new Error(result.message)
    if (!active()) return
    const challenge = result.track.creatorChallenge
    if (!challenge) throw new Error('Saved challenge ghost unavailable.')
    const preferences: Preferences = { ...this.state.preferences, raceMode: 'ghost', raceLaps: challenge.laps }
    if (!this.dependencies.preferencesStore.save(preferences)) throw new Error('Race preferences could not be saved.')
    this.rankedCandidate = undefined
    this.selectSoloRaceTrack(result.track, preferences)
  }

  async persistPublishedShortCode(id: TrackId, shortCode: string): Promise<void> {
    if (!isTrackShortCode(shortCode)) return
    await this.waitForImportAvailability()
    if (this.destroyed) throw new Error('Track code save was canceled.')
    if (this.persistencePending || this.state.cupPublishing) return this.persistPublishedShortCode(id, shortCode)
    const track = this.library.select(id)
    if (!track || isSeededTrack(track) || isSharedTrack(track)) return
    if (track.shortCode === shortCode) return
    const finishPersistence = this.beginPersistence()
    try {
      if (!await this.dependencies.trackStore.save({ ...track, shortCode })) {
        throw new Error('Published track code could not be saved on this device.')
      }
      if (this.state.overlay.type !== 'track-publication') {
        const tracks = this.library.list()
        this.update({ ...this.state, tracks, ...(this.state.currentTrack?.id === id ? { currentTrack: { ...this.state.currentTrack, shortCode } } : {}) })
      }
    } finally {
      finishPersistence()
    }
  }

  async reportIncomingTrackError(reason: IncomingTrackImportError): Promise<void> {
    await this.waitForImportAvailability()
    if (this.destroyed) return
    this.update({ ...this.state, notice: this.incomingTrackErrorMessage(reason) })
  }

  private async waitForImportAvailability(): Promise<void> {
    while (!this.destroyed) {
      if (this.persistencePending) {
        await this.persistenceSettled
        continue
      }
      if (!this.state.cupPublishing) return
      await this.waitForCupPublication()
    }
  }

  private waitForCupPublication(): Promise<void> {
    return new Promise(resolve => {
      let unsubscribe: Unsubscribe = () => undefined
      const finish = (): void => {
        unsubscribe()
        this.importAvailabilityWaiters.delete(finish)
        resolve()
      }
      this.importAvailabilityWaiters.add(finish)
      unsubscribe = this.subscribe(snapshot => {
        if (!snapshot.cupPublishing) finish()
      })
      if (this.destroyed || !this.state.cupPublishing) finish()
    })
  }

  private async importSharedTrack(content: string, isCurrent: () => boolean = () => !this.destroyed,
    onStart?: () => void, trustedShortCode?: string, race = false, requireGhost = false): Promise<TrackMutationResult> {
    await this.waitForImportAvailability()
    if (this.destroyed) return { ok: false, message: 'Track import was canceled.' }
    // Multiple waiters can wake together; only the first may claim the released gate.
    if (this.persistencePending || this.state.cupPublishing) return this.importSharedTrack(content, isCurrent, onStart, trustedShortCode, race, requireGhost)
    if (!isCurrent()) return { ok: false, message: 'Account or marketplace view changed. Retry the download.' }
    // Acquire before parsing: parse/signature verification is asynchronous and must be covered by the same gate as writes.
    const finishPersistence = this.beginPersistence()
    try {
      onStart?.()
      const parsed = await parseSharedTrackImport(content)
      if (!parsed.ok) return parsed
      const track = {
        ...parsed.track,
        ...(parsed.signedSource ? { signedSource: parsed.signedSource } : {}),
        ...(parsed.signedChallengeSource ? { signedChallengeSource: parsed.signedChallengeSource } : {}),
      }
      if (this.destroyed) return { ok: false, message: 'Track import was canceled.' }
      if (!isCurrent()) return { ok: false, message: 'Account or marketplace view changed. Retry the download.' }
      if (requireGhost && !track.creatorChallenge) return { ok: false, message: 'A saved challenge ghost is required.' }
      if (race) return await this.prepareMarketplaceRace(track, trustedShortCode)
      return await this.library.importShared(track, trustedShortCode)
    } finally {
      finishPersistence()
    }
  }

  private prepareMarketplaceRace(track: Track, shortCode?: string): Persistence<TrackMutationResult> {
    if (!track.signedSource) return { ok: false, message: 'A community race requires a signed track.' }
    const path = this.dependencies.geometry.get(track).path
    const validation = validateTrack(track, path.totalLength, path)
    if (!validation.ready) return { ok: false, message: validation.message }
    const existing = this.library.findMarketplaceCopy(track, shortCode)
    return existing ? { ok: true, track: existing } : this.library.importShared(track, shortCode)
  }

  private importTrack(content: string, keepUi: boolean | (() => boolean) = false): Promise<void> {
    if (this.destroyed) return Promise.resolve()
    let keepCurrentUi = typeof keepUi === 'boolean' ? keepUi : false
    let overlay: AppSnapshot['overlay'] | undefined
    return this.importSharedTrack(content, undefined, () => {
      overlay = this.state.overlay
      keepCurrentUi = typeof keepUi === 'function' ? keepUi() : keepUi
      this.update({ ...this.state, notice: keepCurrentUi ? 'Opening track file…' : 'Saving track library…' })
    }).then(result => {
      if (this.destroyed) return
      if (keepCurrentUi) {
        this.update({
          ...this.state,
          ...(result.ok ? this.librarySnapshot() : {}),
          notice: result.ok ? `Imported "${result.track.name}" to your library.` : result.message,
        })
      } else if (result.ok && result.track.creatorChallenge && overlay !== undefined && this.state.overlay === overlay &&
          overlay.type === 'track-library' && overlay.purpose === 'race') {
        this.selectTrackForRace(result.track.id)
      } else {
        this.applyTrackMutation(result, true)
      }
    }).catch((error: unknown) => {
      console.error('Incoming track import transaction failed unexpectedly.', error)
      if (!this.destroyed) this.update({ ...this.state, notice: 'Track import failed. Try opening the file again from Files.' })
    })
  }

  private shouldPreserveNativeImportUi(): boolean {
    return this.state.mode !== 'home' || this.state.overlay.type !== 'none'
  }

  private beginPersistence(): () => void {
    this.persistencePending = true
    this.persistenceSettled = new Promise(resolve => { this.releasePersistence = resolve })
    return () => {
      this.persistencePending = false
      this.releasePersistence?.()
      this.releasePersistence = undefined
    }
  }

  private incomingTrackErrorMessage(reason: IncomingTrackImportError): string {
    if (reason === 'too_many_files') {
      return 'Too many track files were opened at once. Some were not queued; open them again from Files.'
    }
    if (reason === 'too_large') return 'This track file is too large to import. Choose a smaller export.'
    if (reason === 'invalid_encoding') return 'This track file has invalid text encoding. Re-export it from Track Forge.'
    if (reason === 'read_failed') return 'Could not read this track file. The next queued file will still be checked.'
    return 'Could not open the track file. Try opening it again from Files.'
  }

    dispatch(command: AppCommand): void {
    // Do not allow another edit, navigation or share response to race a commit.
    const closeMarketDuringCommit = this.persistencePending && command.type === 'close-overlay' && this.state.overlay.type === 'track-market'
    if ((this.persistencePending && !closeMarketDuringCommit) || this.destroyed || this.state.cupPublishing) return
    if (this.state.mode === 'editor' && this.editorExitFlow.intercept(command)) return
    if (this.dispatchRanked(command)) return
    if (this.dispatchGarage(command) || this.dispatchQuests(command) || this.dispatchCup(command) ||
        this.dispatchNearbyLobby(command) || this.dispatchNearbySharing(command) || this.dispatchNearbyTrackTransfer(command) ||
        this.dispatchRaceStart(command) || this.dispatchRaceLifecycle(command) || this.dispatchRaceRestart(command) ||
        this.dispatchEditorUi(command) || this.dispatchEditorFlow(command) ||
        this.dispatchLibraryNavigation(command) || this.dispatchLibraryMutation(command) || this.dispatchNavigation(command)) return
  }

    private dispatchGarage(command: AppCommand): boolean {
    switch (command.type) {
      case 'open-garage':
        if (command.returnTo === 'results') {
          this.openResultsGarage()
          break
        }
        if ((command.returnTo === 'home' && this.state.mode === 'home' && this.state.overlay.type === 'none') ||
            (command.returnTo === 'race-setup' && this.state.overlay.type === 'race-setup')) {
          this.update({ ...this.state, overlay: { type: 'garage', returnTo: command.returnTo, ...retainRaceSetupReturn(this.state.overlay, command.returnTo) }, notice: null })
          this.refreshCloudGameplay()
        }
        break
case 'save-player-builds': {
        const overlay = this.state.overlay
        if (overlay.type !== 'garage') break
        if (overlay.returnTo === 'results' && !garageRematchAvailable(this.dependencies.raceSession.snapshot())) {
          this.update({ ...this.state, notice: 'The previous race is no longer available.' })
          break
        }
        const builds = createPlayerBuilds(command.builds)
        const preferences = { ...this.state.preferences, playerBuilds: builds }
        if (!this.dependencies.preferencesStore.save(preferences)) {
          this.update({ ...this.state, overlay: { ...overlay, draft: builds, car: command.car },
            notice: 'Garage builds could not be saved. Try again.' })
          break
        }
        if (overlay.returnTo === 'results') {
          this.startGarageRematch(preferences)
          break
        }
        this.update({ ...this.state, preferences, overlay: overlay.returnTo === 'race-setup'
          ? restoreRaceSetup(overlay) : { type: 'none' }, notice: 'Garage builds saved.' })
        break
      }
case 'select-car-paint':
        if (this.state.overlay.type === 'garage' && this.economyAvailable()) {
          this.runCloudMutation(async cloud => { await cloud.paint(command.car, command.paint) })
        }
        break
case 'open-racer-cards':
        if (this.state.mode === 'home' && this.state.overlay.type === 'cup') {
          this.update({ ...this.state, overlay: { type: 'garage', returnTo: 'cup', showCards: true }, notice: null })
          this.runCloudMutation(async cloud => {
            if (!cloud.snapshot()?.progress) return
            await cloud.reconcileRewards?.()
            await cloud.refresh(undefined, false)
          }, true)
        }
        break
case 'racer-card-revealed':
        this.runCloudMutation(async cloud => { await cloud.acknowledgeRacerCard?.(command.week) })
        return true
case 'select-cloud-outfit':
        if (this.state.overlay.type === 'garage' && this.economyAvailable()) {
          this.runCloudMutation(async cloud => { await cloud.equipOutfit(command.car, command.outfitId, command.revealWeek) })
        }
        break
      default:
        return false
    }
    return true
  }

  private openResultsGarage(): void {
    if (this.state.mode !== 'race' || this.state.overlay.type !== 'results' || this.state.cup || this.beforeNearbyTrack !== undefined) return
    const race = this.dependencies.raceSession.snapshot()
    if (!garageRematchAvailable(race) || !race.setup) return
    this.update({ ...this.state, overlay: { type: 'garage', returnTo: 'results', car: race.setup.car }, notice: null })
    this.refreshCloudGameplay()
  }

  private startGarageRematch(preferences: Preferences): void {
    const race = this.dependencies.raceSession.snapshot()
    if (!race.track || !race.setup) {
      this.update({ ...this.state, preferences, notice: 'The previous race is no longer available.' })
      return
    }
    this.dependencies.raceSession.start(race.track, retuneRaceSetup(race.setup, preferences))
    this.rememberRace()
    this.update({ ...this.state, preferences, paused: false, newTimeMedal: null, overlay: { type: 'none' }, notice: null })
  }

  private dispatchQuests(command: AppCommand): boolean {
    switch (command.type) {
      case 'select-quest-period':
        if (this.state.overlay.type === 'quests') {
          this.update({ ...this.state, overlay: { type: 'quests', period: command.period }, notice: null })
        }
        break
case 'refresh-cloud-gameplay':
        if (this.state.mode === 'home') this.refreshCloudGameplay()
        break
case 'claim-cloud-quests':
        if (this.state.overlay.type === 'quests' && this.economyAvailable()) this.claimCloudQuests(command.claims, command.period)
        break
case 'claim-quest':
        if (this.state.overlay.type === 'quests' && this.economyAvailable()) this.claimCloudQuests([command.claim], command.claim.period)
        break
case 'open-account-welcome':
        if (this.state.mode === 'home' && this.state.overlay.type === 'none') {
          this.update({ ...this.state, overlay: { type: 'account-welcome' }, notice: null })
        }
        break
case 'open-quests':
        if (this.state.mode === 'home' && this.economyAvailable()) {
          this.update({ ...this.state, overlay: { type: 'quests' }, notice: null })
          this.refreshCloudGameplay()
        }
        break
      default:
        return false
    }
    return true
  }


  private dispatchCup(command: AppCommand): boolean {
    switch (command.type) {
      case 'open-cup':
      case 'cup-navigate':
      case 'cup-add-track':
      case 'cup-load-curated':
      case 'cup-load-classic':
      case 'cup-remove-track':
      case 'cup-move-track':
      case 'start-cup':
      case 'start-weekly-cup':
      case 'host-nearby-cup':
      case 'resume-cup':
      case 'next-cup-race':
      case 'cup-publish-completed':
      case 'cup-discard-publication':
              this.cupFlow.dispatch(command)
              break
      default:
        return false
    }
    return true
  }

    private dispatchNearbyLobby(command: AppCommand): boolean {
    switch (command.type) {
      case 'open-nearby':
        if (this.dependencies.nearby || this.dependencies.cloudProgress) this.update({ ...this.state, overlay: { type: 'nearby' }, notice: null })
        break
case 'scan-nearby':
        if (this.state.overlay.type === 'nearby') {
          this.dependencies.nearby?.scan(this.state.preferences.car)
        }
        break
case 'scan-nearby-track':
        if (this.state.overlay.type === 'nearby') {
          this.dependencies.nearby?.scan(this.state.preferences.car, 'share')
        }
        break
case 'nearby-scene-ready':
        if (this.state.mode === 'race' && this.beforeNearbyTrack !== undefined) {
          this.dependencies.nearby?.sceneReady()
        }
        break
case 'nearby-race-again':
        if (this.state.mode === 'race' && this.state.overlay.type === 'results') {
          this.dependencies.nearby?.start()
        }
        break
case 'nearby-select-next-track':
        if (this.state.mode === 'race' && this.state.overlay.type === 'results' &&
            this.dependencies.nearby?.snapshot().canRematch) {
          this.update({ ...this.state, overlay: { type: 'track-library', purpose: 'nearby' }, ...this.librarySnapshot() })
        }
        break
case 'leave-nearby':
        if (this.state.mode === 'race' && this.beforeNearbyTrack !== undefined) {
          this.dispatch({ type: 'go-home' })
        } else if (this.state.overlay.type === 'nearby' && this.state.overlay.confirmLeave) {
          this.update({ ...this.state, overlay: { type: 'none' }, notice: null })
        }
        break
      default:
        return false
    }
    return true
  }

    private dispatchNearbySharing(command: AppCommand): boolean {
    switch (command.type) {
      case 'open-track-market':
              if (this.state.mode === 'home' && (!this.dependencies.nearby || this.dependencies.nearby.snapshot().phase === 'idle')) {
                this.openTrackMarket()
              }
              break
      case 'open-track-publication': {
              const returnTo = this.state.overlay
              if (returnTo.type !== 'track-library' && returnTo.type !== 'editor-menu') break
              const track = returnTo.type === 'editor-menu' ? this.state.currentTrack : this.library.list().find(item => item.id === command.track.id)
              if (!track || isSeededTrack(track) || isSharedTrack(track)) break
              if (returnTo.type === 'editor-menu' && this.editorExitFlow.isDirty()) {
                this.update({ ...this.state, notice: 'Save your track before publishing.' })
                break
              }
              this.update({ ...this.state, overlay: { type: 'track-publication', track, returnTo }, notice: null })
              break
            }
      case 'open-track-share': {
              const returnTo = this.state.overlay
              if (returnTo.type !== 'track-library' && returnTo.type !== 'editor-menu' && returnTo.type !== 'results' && returnTo.type !== 'friends') break
              if (isSeededTrack(command.track)) {
                this.update({ ...this.state, notice: 'Built-in tracks cannot be shared.' })
                break
              }
              this.update({ ...this.state, overlay: { type: 'track-share', track: command.track, challenge: command.challenge, friendId: command.friendId, returnTo }, notice: null })
              break
            }
      case 'save-nearby-track': {
              const nearby = this.dependencies.nearby
              const track = nearby?.pendingSharedTrack()
              if (!track) break
              this.completePersistence(this.library.importShared(track), saved => {
                const currentShare = nearby?.pendingSharedTrack() === track
                if (!saved.ok) {
                  if (currentShare) nearby?.recordShareSaveFailure(this.dependencies.trackStore.failureReason?.() ?? 'storage_rejected')
                  this.update({ ...this.state, notice: saved.message })
                  return
                }
                if (currentShare) nearby?.respondToShare(true)
                this.update({ ...this.state, ...this.librarySnapshot(), notice: `Saved "${saved.track.name}" to your library.` })
              })
              break
            }
      case 'decline-nearby-track':
              this.dependencies.nearby?.respondToShare(false)
              break
      default:
        return false
    }
    return true
  }

  private dispatchNearbyTrackTransfer(command: AppCommand): boolean {
    switch (command.type) {
      case 'send-nearby-track': {
  const nearby = this.dependencies.nearby
  if (nearby?.snapshot().phase !== 'idle') {
    this.update({ ...this.state, notice: 'Nearby sharing is unavailable right now.' })
    break
  }
  const overlay = this.state.overlay
  if (overlay.type !== 'track-share' || overlay.track !== command.track) break
  const track = overlay.track
  if (isSeededTrack(track)) {
    this.update({ ...this.state, notice: 'Built-in tracks cannot be shared.' })
    break
  }
  nearby.hostShare(track, overlay.challenge)
  this.update({ ...this.state, overlay: { type: 'nearby', shareReturnTo: overlay.returnTo }, notice: null })
  break
}
      default:
        return false
    }
    return true
  }



    private dispatchRaceStart(command: AppCommand): boolean {
    switch (command.type) {
      case 'go-home':
        this.update({
          ...this.state,
          mode: 'home',
          raceAgainTrackName: this.resolveLastRace()?.track.name,
          currentTrack: this.state.cup ? this.cupFlow.previousTrack : this.state.currentTrack,
          cup: null,
          paused: false,
          overlay: { type: 'none' },
          notice: null,
        })
        break
case 'open-editor':
        if (this.state.currentTrack && !isSharedTrack(this.state.currentTrack) && isSeededTrack(this.state.currentTrack)) {
          this.completePersistence(this.library.forkSeededForEdit(this.state.currentTrack, this.creator()), copy => this.applyTrackMutation(copy, true))
          break
        }
        this.update({ ...this.state, cup: null, mode: 'editor', paused: false, overlay: { type: 'none' }, notice: null })
        break
case 'race-current-track':
        if (this.state.mode === 'editor' && this.state.currentTrack) {
          // Resolve the ID now, after any Save As, not before the save dialog.
          this.selectTrackForRace(this.state.currentTrack.id)
        }
        break
case 'start-race':
        // A Nearby lobby must never launch a solo race, even via stale UI commands.
        if (this.state.overlay.type === 'nearby' ||
            (this.state.overlay.type === 'track-library' && this.state.overlay.purpose === 'nearby-host')) break
        this.startRace()
        break
case 'start-feature-lab-race':
        if (this.state.overlay.type === 'race-setup' && this.hasFeatureLab() && !this.state.cup && isFeatureLabSkin(command.skinId)) this.startRace(command.skinId)
        break
case 'set-race-lighting':
        if (this.state.overlay.type === 'race-setup') this.update({ ...this.state, raceLighting: command.lighting })
        break
case 'set-race-weather':
        if (this.state.overlay.type === 'race-setup') this.update({ ...this.state, raceWeather: command.weather })
        break
case 'race-again': {
        const saved = this.resolveLastRace()
        if (!saved) {
          this.update({ ...this.state, mode: 'home', raceAgainTrackName: undefined, overlay: { type: 'track-library', purpose: 'race' }, ...this.librarySnapshot(), notice: 'Last race is no longer available. Choose a track.' })
          break
        }
        this.dependencies.raceSession.start(saved.track, withFreshStartGrid(saved.race.setup, Math.random))
        this.rememberRace()
        this.update({
          ...this.state,
          currentTrack: saved.track,
          editor: createEditorState(saved.track.points, saved.track.trees, saved.track.start, saved.track.terrain, saved.track),
          mode: 'race',
          paused: false,
          cup: null,
          overlay: { type: 'none' },
          notice: null,
        })
        break
      }
      default:
        return false
    }
    return true
  }

    private dispatchRaceLifecycle(command: AppCommand): boolean {
    switch (command.type) {
      case 'pause-race':
              if (this.state.mode === 'race' && this.state.overlay.type !== 'results' &&
                  !(this.state.overlay.type === 'track-share' && this.state.overlay.returnTo.type === 'results') &&
                  !(this.state.overlay.type === 'nearby' && this.state.overlay.shareReturnTo?.type === 'results')) {
                if (this.beforeNearbyTrack === undefined) this.dependencies.raceSession.setPaused(true)
                this.update({
                  ...this.state,
                  paused: true,
                  overlay: { type: 'pause' },
                })
              }
              break
      case 'resume-race':
              if (this.state.mode === 'race' && this.state.overlay.type !== 'results') {
                this.dependencies.raceSession.setPaused(false)
                this.update({
                  ...this.state,
                  paused: false,
                  overlay: { type: 'none' },
                })
              }
              break
      case 'race-best-ghost': {
              const { track, setup } = this.dependencies.raceSession.snapshot()
              if (this.state.mode === 'race' && !this.state.cup?.solo && track && setup && !setup.previewSkin && setup.mode !== 'nearby' &&
                  this.dependencies.raceSession.ghostTime?.(track, setup) != null) {
                this.dependencies.raceSession.start(track, { ...setup, mode: 'ghost' })
                if (!this.state.cup) this.rememberRace()
                this.update({ ...this.state, paused: false, overlay: { type: 'none' }, notice: null })
              }
              break
            }
      default:
        return false
    }
    return true
  }

  private dispatchRaceRestart(command: AppCommand): boolean {
    switch (command.type) {
      case 'restart-race':
  if (this.state.mode === 'race' && this.beforeNearbyTrack === undefined) {
    const cup = this.state.cup ? retryCupRace(this.state.cup) : null
    const savedCup = cup ? this.cupFlow.persistCup(cup) : null
    this.dependencies.raceSession.restart()
    this.update({
      ...this.state,
      paused: false,
      cup,
      cupProgress: savedCup?.progress ?? this.state.cupProgress,
      overlay: { type: 'none' },
      notice: savedCup?.notice ?? null,
    })
  }
  break
      default:
        return false
    }
    return true
  }



    private dispatchEditorUi(command: AppCommand): boolean {
    switch (command.type) {
      case 'select-editor-scenery':
case 'set-editor-scenery':
case 'set-editor-tool':
case 'select-editor-crossing':
case 'select-editor-point':
case 'set-editor-surface':
case 'set-editor-structure':
case 'set-editor-terrain-mode':
case 'set-editor-terrain-radius':
case 'toggle-editor-grid':
case 'request-editor-camera':
        this.update({
          ...this.state,
          editorUi: reduceEditorUi(this.state.editorUi, command, this.state.editor.environmentId),
        })
        break
      default:
        return false
    }
    return true
  }

  private dispatchEditorFlow(command: AppCommand): boolean {
    switch (command.type) {
      case 'open-editor-menu':
        if (this.state.mode === 'editor') {
          this.update({
            ...this.state,
            overlay: { type: 'editor-menu' },
            notice: null,
          })
        }
        break
case 'save-current-track':
        this.saveCurrentTrack()
        break
case 'save-as-track':
        this.editorExitFlow.saveAs(command.name)
        break
      case 'save-new-track':
        this.editorExitFlow.saveNew(command.name, command.tags)
        break
case 'resolve-editor-exit':
        this.editorExitFlow.resolve(command.choice)
        break
case 'preview-scenery-rotation': {
        const { target, rotation } = command
        const { selectedScenery, tool } = this.state.editorUi
        if (this.state.mode !== 'editor' || this.state.overlay.type !== 'none' || tool !== 'tree' ||
          isSharedTrack(this.state.currentTrack) || selectedScenery?.type !== target.type || selectedScenery.index !== target.index) break
        const item = target.type === 'tree' ? this.state.editor.trees[target.index] : this.state.editor.scenery[target.index]
        if (!item || (rotation !== null && !normalizeSceneryTransform({ rotation }))) break
        if ((this.state.sceneryRotationPreview?.rotation ?? null) === rotation) break
        this.state = { ...this.state, sceneryRotationPreview: rotation === null ? null : { target, rotation } }
        this.events.publish({ type: 'state-changed', snapshot: this.state })
        break
      }
case 'editor':
        this.edit(command.command)
        break
case 'report-editor-rejection':
        this.update({
          ...this.state,
          notice: command.rejection.message,
        })
        break
      default:
        return false
    }
    return true
  }


    private dispatchLibraryNavigation(command: AppCommand): boolean {
    switch (command.type) {
      case 'select-track':
        this.selectTrack(command.id)
        break
case 'open-track-library': {
        if (command.purpose === 'nearby-host' &&
            (this.state.overlay.type !== 'nearby' || this.dependencies.nearby?.snapshot().phase !== 'idle')) break
        const library = this.librarySnapshot()
        this.update({
          ...this.state,
          ...(this.state.mode === 'race' ? { mode: 'home' as const, paused: false, cup: null } : {}),
          overlay: {
            type: 'track-library',
            purpose: command.purpose,
          },
          ...library,
        })
        break
      }
case 'open-track-name':
        if (command.purpose === 'rename' && isSharedTrack(this.state.currentTrack)) {
          this.update({ ...this.state, notice: SHARED_TRACK_READ_ONLY_MESSAGE })
          break
        }
        this.update({
          ...this.state,
          overlay: {
            type: 'track-name',
            purpose: command.purpose,
            returnTo: this.overlayReturn(),
          },
          notice: null,
        })
        break
case 'toggle-track-favorite': {
        if (this.state.overlay.type !== 'track-library') break
        const track = this.library.select(command.id) ??
          OFFICIAL_COURSES.find(({ track: candidate }) => candidate.id === command.id)?.track
        if (!track) break
        const previous = this.state.preferences.favoriteTrackIds ?? []
        const favoriteTrackIds = previous.includes(track.id)
          ? previous.filter((id) => id !== track.id)
          : [...previous, track.id]
        if (favoriteTrackIds.length > 256) {
          this.update({ ...this.state, notice: 'You can favorite up to 256 tracks.' })
          break
        }
        const preferences = { ...this.state.preferences, favoriteTrackIds }
        if (!this.dependencies.preferencesStore.save(preferences)) {
          this.update({ ...this.state, notice: 'Could not save track favorites on this device.' })
          break
        }
        this.update({ ...this.state, preferences, notice: null })
        break
      }
case 'delete-track': {
        const returnTo = this.state.overlay
        if (returnTo.type !== 'track-library' ||
            (returnTo.purpose !== 'edit' && returnTo.purpose !== 'race')) break
        const track = this.library.list().find(candidate => candidate.id === command.id)
        if (!track || isSeededTrack(track)) break
        this.update({ ...this.state, overlay: { type: 'track-delete', track, returnTo }, notice: null })
        break
      }
case 'confirm-track-delete': {
        const overlay = this.state.overlay
        if (overlay.type !== 'track-delete' || overlay.track.id !== command.id) break
        this.update({ ...this.state, overlay: overlay.returnTo, notice: null })
        this.deleteTrack(command.id)
        break
      }
      default:
        return false
    }
    return true
  }

  private dispatchLibraryMutation(command: AppCommand): boolean {
    switch (command.type) {
      case 'set-track-tags':
        if (this.state.overlay.type === 'track-library' && this.state.overlay.purpose === 'edit') {
          this.completePersistence(this.library.setTags(command.id, command.tags), result => {
            if (!result.ok) {
              this.update({ ...this.state, notice: result.message })
              return
            }
            this.update({ ...this.state, tracks: this.library.list(), notice: null })
          })
        }
        break
      case 'start-track-draft':
        this.editorExitFlow.startDraft()
        break
      case 'create-track':
        this.completePersistence(this.library.create(command.name, this.creator()), result => this.applyTrackMutation(result, true))
        break
case 'rename-track':
        if (this.state.currentTrack) {
          const mutation = this.state.mode === 'editor'
            ? this.library.renameDraft(this.state.currentTrack, command.name)
            : this.library.rename(this.state.currentTrack.id, command.name)
          this.completePersistence(mutation, result => {
            if (!result.ok) {
              this.update({ ...this.state, notice: result.message })
            } else {
              const track = this.state.mode === 'editor'
                ? { ...result.track, updatedAt: this.now() }
                : result.track
              this.update({
                ...this.state,
                currentTrack: track,
                tracks: this.library.list().map((item) => item.id === track.id ? track : item),
                overlay: { type: 'none' },
                notice: null,
              })
            }
          })
        }
        break
case 'import-track':
        this.importTrack(command.content, command.preserveUi)
        break
case 'select-track-for-edit':
        this.selectTrackForEdit(command.id)
        break
case 'select-track-for-race':
        this.selectTrackForRace(command.id)
        break
      default:
        return false
    }
    return true
  }


  private dispatchNavigation(command: AppCommand): boolean {
    switch (command.type) {
      case 'open-inbox-action':
        if (this.state.mode === 'home' && this.state.overlay.type === 'inbox') {
          const action = command.action
          if (action.kind === 'view-friends') {
            this.update({ ...this.state, overlay: { type: 'friends' }, notice: null })
            break
          }
          this.update({ ...this.state, overlay: { type: 'garage', returnTo: 'home',
            ...(action.kind === 'view-racer-cards' ? { showCards: true as const, car: action.car } : {}) }, notice: null })
          this.refreshCloudGameplay()
        }
        break
      case 'open-inbox':
      case 'open-friends':
        if (this.state.mode === 'home' && this.state.overlay.type === 'none') {
          this.update({ ...this.state, overlay: { type: command.type === 'open-friends' ? 'friends' : 'inbox' }, notice: null })
        }
        break
      case 'open-app-exit':
              if (this.state.mode === 'home' && this.state.overlay.type === 'none') {
                this.update({ ...this.state, overlay: { type: 'app-exit' }, notice: null })
              }
              break
      case 'close-overlay':
              this.closeOverlay()
              break
      case 'open-player-name':
              if (this.state.overlay.type === 'options') {
                this.update({ ...this.state, overlay: { type: 'player-name', returnTo: this.state.overlay }, notice: null })
              } else if (this.state.mode === 'home' && !this.state.preferences.displayName) {
                this.update({ ...this.state, overlay: { type: 'player-name' }, notice: null })
              }
              break
      case 'set-player-name':
              this.setPlayerName(command.name)
              break
      case 'open-options':
              this.update({
                ...this.state,
                overlay: {
                  type: 'options',
                  returnTo: command.returnTo,
                  ...retainRaceSetupReturn(this.state.overlay, command.returnTo),
                  ...(command.tab ? { tab: command.tab } : {}),
                },
                notice: null,
              })
              break
      case 'set-preferences':
              this.setPreferences(command.preferences)
              break
      default:
        return false
    }
    return true
  }


  destroy(): void {
    this.destroyed = true
    this.rankedFlow?.cancel(false)
    for (const wake of this.importAvailabilityWaiters) wake()
    this.importAvailabilityWaiters.clear()
    this.cupFlow.destroy()
    this.automaticSync?.abort(new Error('Synchronization stopped.'))
    this.clearFollowup()
    this.editorSessionInstance?.discardPendingSave()
    this.events.clear()
    this.cloudSyncEvents.clear()
    this.unsubscribeRace?.()
    this.unsubscribeRace = undefined
    this.unsubscribeNearby?.()
    this.unsubscribeNearbyStart?.()
    this.unsubscribeNearbyCountdown?.()
    this.dependencies.nearby?.destroy()
    this.dependencies.raceSession.destroy()
  }

  private rememberRace(): void {
    if (!this.dependencies.lastRaceStore) return
    const { track, setup } = this.dependencies.raceSession.snapshot()
    if (!track || !setup || setup.previewSkin) return
    this.dependencies.lastRaceStore?.save({ trackId: track.id, course: courseIdentity(track), setup: { ...setup, mode: setup.mode ?? 'normal', lighting: setup.lighting ?? track.lighting } })
  }

  private resolveLastRace(): { race: LastRace; track: Track } | null {
    const race = this.dependencies.lastRaceStore?.load()
    if (!race) return null
    const track = this.dependencies.trackStore.find(race.trackId) ?? OFFICIAL_COURSES.find((entry) => entry.track.id === race.trackId)?.track
    if (!track || courseIdentity(track) !== race.course || !validateTrack(track, this.dependencies.geometry.get(track).path.totalLength).ready) return null
    if (race.setup.mode === 'ghost' && this.dependencies.raceSession.ghostTime?.(track, race.setup) == null) return null
    return { race, track }
  }

  private hasFeatureLab(): boolean {
    return this.economyAvailable() && this.dependencies.cloudProgress?.snapshot()?.featureLab === true
  }

  private dispatchRanked(command: AppCommand): boolean {
    if (command.type === 'start-ranked-race') { void this.startRankedRace(); return true }
    if (command.type !== 'submit-ranked-race') return false
    if (this.state.mode === 'race' && this.state.overlay.type === 'results') void this.rankedFlow?.submit()
    return true
  }

  private rankedSetupAvailable(state: AppSnapshot): boolean {
    const candidate = this.rankedCandidate
    const cloud = this.dependencies.cloudProgress
    const account = cloud?.snapshot()
    return Boolean(candidate && this.rankedFlow && cloud?.issueRankedRace && cloud.submitRankedRace &&
      this.dependencies.raceSession.startProofCapture && this.dependencies.raceSession.proofCaptureResult &&
      state.mode === 'home' && state.overlay.type === 'race-setup' && !state.cup &&
      state.currentTrack?.id === candidate.localId && account?.rankedRacingAllowed &&
      account.userId === candidate.owner && cloud.accountEpoch?.() === candidate.epoch)
  }

  private async startRankedRace(): Promise<void> {
    const candidate = this.rankedCandidate
    const track = this.state.currentTrack
    const flow = this.rankedFlow
    if (!candidate || !track || !flow || !this.rankedSetupAvailable(this.state) || flow.snapshot().kind === 'issuing') return
    const car = this.state.preferences.car
    const current = () => !this.destroyed && this.rankedCandidate === candidate &&
      this.state.currentTrack === track && this.state.preferences.car === car && this.rankedSetupAvailable(this.state)
    try {
      await flow.begin(track, candidate.publication, car, current)
    } catch (error) {
      if (current()) this.update({ ...this.state, notice: error instanceof Error ? error.message : 'Ranked race unavailable.' })
    }
  }

  private onRankedStatus(status: RankedRunStatus): void {
    if (this.destroyed) return
    if (status.kind === 'running') {
      this.update({ ...this.state, mode: 'race', paused: false, overlay: { type: 'none' }, newTimeMedal: null, notice: null })
    } else this.update(this.state)
  }

  private rankedPresentation(state: AppSnapshot): AppSnapshot {
    const flow = this.rankedFlow
    if (!flow) return state
    const overlay = state.overlay
    const setupContext = state.mode === 'home' && (overlay.type === 'race-setup' ||
      ((overlay.type === 'garage' || overlay.type === 'options') && overlay.returnTo === 'race-setup') ||
      (overlay.type === 'player-name' && overlay.returnTo?.returnTo === 'race-setup'))
    if (!setupContext || state.currentTrack?.id !== this.rankedCandidate?.localId) this.rankedCandidate = undefined
    const available = this.rankedSetupAvailable(state)
    const status = flow.snapshot()
    if (!flow.currentRunAvailable() || (state.mode !== 'race' &&
      (!available || (status.kind !== 'issuing' && status.kind !== 'failed' && status.kind !== 'idle')))) flow.cancel(false)
    const rankedRun = flow.snapshot()
    return { ...state, rankedSetupAvailable: available, rankedRun: rankedRun.kind === 'idle' ? undefined : rankedRun }
  }

  private startRace(previewSkin?: VehicleSkinId): void {
    this.rankedFlow?.cancel(false)
    const track = this.state.currentTrack
    if (!track) {
      this.update({
        ...this.state,
        mode: 'editor',
        notice: 'Create a track before starting a race',
      })
      return
    }
    const validation = validateTrack(
      track,
      this.dependencies.geometry.get(track).path.totalLength,
    )
    if (validation.ready) {
      const preferences = previewSkin ? { ...this.state.preferences, car: VEHICLE_SKINS[previewSkin].car, raceMode: 'normal' as const } : this.state.preferences
      const setup = raceSetupFromPreferences(
        track,
        preferences,
        this.state.overlay.type === 'race-setup'
          ? this.state.raceLighting ?? track.lighting
          : track.lighting,
        Math.random,
        this.state.overlay.type === 'race-setup' ? this.state.raceWeather : DEFAULT_WEATHER,
      )
      this.dependencies.raceSession.start(track, previewSkin ? { ...setup, previewSkin, showBestGhost: false } : setup)
      if (!previewSkin) this.rememberRace()
    }
    this.update(
      validation.ready
        ? {
            ...this.state,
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

  private selectTrack(id: TrackId): void {
    const track = this.library.select(id)
    if (!track) return
    this.editorSessionInstance?.discardPendingSave()
    this.update({
      ...this.state,
      currentTrack: track,
      editor: createEditorState(
        track.points,
        track.trees,
        track.start,
        track.terrain,
        track,
      ),
      notice: null,
    })
  }

  private selectTrackForEdit(id: TrackId): void {
    const source = this.library.select(id)
    if (!source) return
    if (!isSharedTrack(source) && isSeededTrack(source)) {
      this.completePersistence(this.library.forkSeededForEdit(source, this.creator()), result => this.applyTrackMutation(result, true))
      return
    }
    const track = source
    this.editorSessionInstance?.discardPendingSave()
    const library = this.librarySnapshot()
    this.update({
      ...this.state,
      mode: 'editor',
      paused: false,
      overlay: { type: 'none' },
      currentTrack: track,
      ...library,
      editor: createEditorState(
        track.points,
        track.trees,
        track.start,
        track.terrain,
        track,
      ),
      notice: null,
    })
  }

  private selectTrackForRace(id: TrackId): void {
    const track = OFFICIAL_COURSES.find((entry) => entry.track.id === id)?.track ?? this.library.select(id)
    if (!track) return
    const validation = validateTrack(
      track,
      this.dependencies.geometry.get(track).path.totalLength,
    )
    const overlay = this.state.overlay
    const decision = decideTrackSelection({
      ready: validation.ready,
      trackLibraryPurpose: overlay.type === 'track-library' ? overlay.purpose : undefined,
      cupLineupLength: this.state.cupProgress?.lineup?.length ?? DEFAULT_CUP_TRACK_IDS.length,
      nearbyHostAvailable: validation.ready && overlay.type === 'track-library' && overlay.purpose === 'nearby-host' &&
        this.dependencies.nearby?.snapshot().phase === 'idle',
    })
    this.applyTrackSelection(decision, track, overlay, validation.message)
  }

  private applyTrackSelection(decision: TrackSelectionDecision, track: Track, overlay: AppSnapshot['overlay'], message: string): void {
    switch (decision.type) {
      case 'invalid':
        this.update({
          ...this.state,
          ...this.librarySnapshot(),
          ...(this.state.mode === 'editor' ? { overlay: { type: 'none' as const } } : {}),
          notice: message,
        })
        return
      case 'cup':
        this.selectCupTrack(track, overlay, decision.lineupFull)
        return
      case 'nearby-rematch':
        this.selectNearbyRematch(track)
        return
      case 'nearby-host':
        this.selectNearbyHost(track, decision.available)
        return
      case 'solo':
        this.selectSoloRaceTrack(track)
        return
    }
  }

  private selectCupTrack(track: Track, overlay: AppSnapshot['overlay'], lineupFull: boolean): void {
    const returnTo = overlay.type === 'track-library' && overlay.purpose === 'cup' ? overlay.cupReturnTo : undefined
    const cupView = overlay.type === 'track-library' && overlay.purpose === 'cup' ? overlay.cupView : undefined
    const cupOverlay = { type: 'cup' as const, ...(returnTo ? { returnTo } : {}), ...(cupView ? { view: cupView } : {}) }
    const lineup = this.state.cupProgress?.lineup ?? DEFAULT_CUP_TRACK_IDS
    if (lineupFull) {
      this.update({ ...this.state, overlay: cupOverlay, notice: 'Cup is limited to 12 races.' })
      return
    }
    this.cupFlow.setCupLineup([...lineup, track.id])
    this.update({ ...this.state, overlay: cupOverlay })
  }

  private selectNearbyRematch(track: Track): void {
    if (!this.dependencies.nearby?.selectNextTrack(track)) return
    this.update({ ...this.state, overlay: { type: 'results' }, notice: null })
    this.dependencies.nearby.start()
  }

  private selectNearbyHost(track: Track, available: boolean): void {
    const nearby = this.dependencies.nearby
    if (!nearby || !available) {
      this.update({ ...this.state, notice: 'Nearby hosting is unavailable. Try again.' })
      return
    }
    this.editorSessionInstance?.discardPendingSave()
    this.update({
      ...this.state,
      currentTrack: track,
      editor: createEditorState(track.points, track.trees, track.start, track.terrain, track),
      raceLighting: track.lighting,
      overlay: { type: 'nearby' },
      notice: null,
    })
    nearby.host({
      track, car: this.state.preferences.car, lighting: track.lighting,
      laps: track.routeKind === 'point-to-point' ? 1 : this.state.preferences.raceLaps ?? 2,
    })
  }

  private selectSoloRaceTrack(track: Track, preferences = this.state.preferences): void {
    this.editorSessionInstance?.discardPendingSave()
    this.update({
      ...this.state,
      overlay: raceSetupFromSelection(this.state.overlay),
      preferences,
      currentTrack: track,
      ...this.librarySnapshot(),
      editor: createEditorState(track.points, track.trees, track.start, track.terrain, track),
      raceLighting: track.lighting,
      raceWeather: DEFAULT_WEATHER,
      notice: null,
    })
  }

  private applyTrackMutation(
    result: TrackMutationResult,
    enterEditor: boolean,
  ): void {
    if (!result.ok) {
      this.update({ ...this.state, notice: result.message })
      return
    }
    this.editorSessionInstance?.discardPendingSave()
    const library = this.librarySnapshot()
    this.update({
      ...this.state,
      mode: enterEditor ? 'editor' : this.state.mode,
      cup: enterEditor ? null : this.state.cup ?? null,
      paused: false,
      overlay: { type: 'none' },
      currentTrack: result.track,
      ...library,
      editor: createEditorState(
        result.track.points,
        result.track.trees,
        result.track.start,
        result.track.terrain,
        result.track,
      ),
      notice: null,
    })
  }

  private deleteTrack(id: TrackId): void {
    const deletingCurrent = this.state.currentTrack?.id === id
    const previousNotice = this.state.notice
    this.completePersistence(this.library.delete(id), deleted => {
      if (!deleted) {
        const conflict = this.dependencies.trackStore.failureReason?.() === 'track_conflict'
        this.update({ ...this.state, notice: conflict
          ? 'This track changed in another window. Refresh the page before deleting it.'
          : 'Track could not be deleted.' })
        return
      }
      if (this.state.currentTrack?.id === id) {
        this.editorSessionInstance?.discardPendingSave()
      }
      const tracks = this.library.list()
      const currentTrack =
        this.state.currentTrack?.id === id
          ? (tracks[0] ?? null)
          : this.state.currentTrack
      this.update({
        ...this.state,
        tracks,
        scoresByTrack: this.scoresForTracks(tracks),
        currentTrack,
        editor:
          this.state.currentTrack?.id === id
            ? createEditorState(
                currentTrack?.points ?? [],
                currentTrack?.trees ?? [],
                currentTrack?.start,
                currentTrack?.terrain,
                currentTrack ?? {},
              )
            : this.state.editor,
        notice: deletingCurrent ? null : previousNotice,
      })
    })
  }

  private closeOverlay(): void {
    const overlay = this.state.overlay
    if (this.closePrimaryOverlay(overlay) || this.closeNearbyOverlay(overlay) ||
      this.closeCupOverlay(overlay) || this.closeNameAndPauseOverlay(overlay) ||
      this.closeTrackLibraryOverlay(overlay) || this.closeRaceSetupAndOptions(overlay)) return
    this.update({ ...this.state, overlay: { type: 'none' }, notice: null })
  }

  private openTrackMarket(): void {
    const origin = this.state.overlay
    if (origin.type === 'track-library' && origin.purpose === 'race') {
      this.update({ ...this.state, overlay: { type: 'track-market', returnTo: 'race-library' }, notice: null })
    } else if (origin.type === 'none' || origin.type === 'nearby') {
      const overlay = origin.type === 'none' ? { type: 'track-market' as const, returnTo: 'home' as const } : { type: 'track-market' as const }
      this.update({ ...this.state, overlay, ...this.librarySnapshot(), notice: null })
    }
  }

  private closePrimaryOverlay(overlay: AppSnapshot['overlay']): boolean {
    if (overlay.type === 'garage') {
      const next = overlay.returnTo === 'results' ? { type: 'results' as const } : overlay.returnTo === 'race-setup' ? restoreRaceSetup(overlay) : overlay.returnTo === 'cup' ? { type: 'cup' as const, view: 'weekly' as const } : { type: 'none' as const }
      this.update({ ...this.state, overlay: next, notice: null })
      return true
    }
    if (overlay.type === 'editor-exit') {
      this.editorExitFlow.resolve('cancel')
      return true
    }
    if (overlay.type === 'track-market') {
      const next: AppSnapshot['overlay'] = overlay.returnTo === 'race-library' ? { type: 'track-library', purpose: 'race' }
        : overlay.returnTo === 'home' ? { type: 'none' } : { type: 'nearby' }
      this.update({ ...this.state, ...this.librarySnapshot(), overlay: next, notice: null })
      return true
    }
    if (overlay.type === 'track-publication') {
      const track = this.library.select(overlay.track.id)
      this.update({ ...this.state, ...this.librarySnapshot(),
        ...(track?.shortCode && this.state.currentTrack?.id === track.id ? { currentTrack: { ...this.state.currentTrack, shortCode: track.shortCode } } : {}),
        overlay: overlay.returnTo, notice: null })
      return true
    }
    if (overlay.type === 'track-share' || overlay.type === 'track-delete') {
      this.update({ ...this.state, overlay: overlay.returnTo, notice: null })
      return true
    }
    return false
  }

  private closeNearbyOverlay(overlay: AppSnapshot['overlay']): boolean {
    if (overlay.type !== 'nearby') return false
    if (overlay.shareReturnTo) {
      this.update({ ...this.state, overlay: overlay.shareReturnTo, notice: null })
      if (this.state.mode === 'race') this.dependencies.nearby?.close()
      return true
    }
    if (overlay.confirmLeave) {
      this.update({ ...this.state, overlay: { type: 'nearby' } })
      return true
    }
    const status = this.dependencies.nearby?.snapshot()
    const connectedRace = status?.purpose === 'race' &&
      (status.phase === 'hosting' || status.phase === 'waiting' || status.phase === 'preparing' ||
        status.phase === 'lobby' || status.phase === 'staging')
    if (connectedRace || (this.state.mode === 'race' && this.beforeNearbyTrack !== undefined)) {
      this.update({ ...this.state, overlay: { type: 'nearby', confirmLeave: true } })
      return true
    }
    this.update({ ...this.state, overlay: { type: 'none' }, notice: null })
    return true
  }

  private closeCupOverlay(overlay: AppSnapshot['overlay']): boolean {
    if (overlay.type === 'cup-final' || overlay.type === 'results') {
      this.dispatch({ type: 'go-home' })
      return true
    }
    if (overlay.type !== 'cup') return false
    const next = overlay.returnTo === 'nearby' ? { type: 'nearby' as const } : overlay.view ? { type: 'cup' as const } : { type: 'none' as const }
    this.update({ ...this.state, overlay: next, notice: null })
    return true
  }

  private closeNameAndPauseOverlay(overlay: AppSnapshot['overlay']): boolean {
    if (overlay.type === 'player-name') {
      if (overlay.saving) return true
      if (overlay.returnTo) this.update({ ...this.state, overlay: overlay.returnTo, notice: null })
      else if (this.state.preferences.displayName) this.update({ ...this.state, overlay: { type: 'none' }, notice: null })
      return true
    }
    if (overlay.type === 'track-name') {
      this.update({ ...this.state, overlay: overlay.returnTo, notice: null })
      return true
    }
    if (overlay.type === 'pause' && this.beforeNearbyTrack !== undefined) {
      this.dispatch({ type: 'resume-race' })
      return true
    }
    return false
  }

  private closeTrackLibraryOverlay(overlay: AppSnapshot['overlay']): boolean {
    if (overlay.type !== 'track-library') return false
    if (overlay.purpose === 'cup') {
      this.update({ ...this.state, overlay: { type: 'cup', ...(overlay.cupReturnTo ? { returnTo: overlay.cupReturnTo } : {}), ...(overlay.cupView ? { view: overlay.cupView } : {}) }, notice: null })
      return true
    }
    if (overlay.purpose === 'nearby') {
      this.update({ ...this.state, overlay: { type: 'results' }, notice: null })
      return true
    }
    if (overlay.purpose === 'nearby-host') {
      this.update({ ...this.state, overlay: { type: 'nearby' }, notice: null })
      return true
    }
    return false
  }

  private closeRaceSetupAndOptions(overlay: AppSnapshot['overlay']): boolean {
    if (overlay.type === 'race-setup') {
      this.update({
        ...this.state,
        overlay: this.state.mode === 'editor' ? { type: 'none' } : overlay.returnTo ?? { type: 'track-library', purpose: 'race' },
        notice: null,
      })
      return true
    }
    if (overlay.type !== 'options') return false
    this.cloudError = null
    const next = overlay.returnTo === 'race-setup' ? restoreRaceSetup(overlay) : overlay.returnTo === 'race' ? { type: 'pause' as const } : overlay.returnTo === 'editor' ? { type: 'editor-menu' as const } : { type: 'none' as const }
    this.update({ ...this.state, ...(this.state.mode === 'home' && this.dependencies.personalSync ? this.librarySnapshot() : {}), overlay: next, notice: null })
    return true
  }

  private overlayReturn(): OverlayReturn {
    const overlay = this.state.overlay
    if (overlay.type === 'track-library') return overlay
    if (overlay.type === 'editor-menu' || overlay.type === 'editor-exit') return overlay
    return { type: 'none' }
  }

  private creator(): { readonly id: string; readonly name: string } | undefined {
    const { creatorId, displayName } = this.state.preferences
    return creatorId && displayName ? { id: creatorId, name: displayName } : undefined
  }

  /** One claim per connected account/name; retry transient failures on the next
   * foreground/online follow-up, not on every UI render. */
  private registerLocalPlayerName(): void {
    const cloud = this.dependencies.cloudProgress
    const account = cloud?.snapshot()
    const name = normalizeDisplayName(this.state.preferences.displayName)
    if (!cloud?.ensurePlayerName || !account || !name || this.nameRegistrationPending ||
        this.cloudBusy || this.persistencePending || !this.canRunAutomaticSync() || cloud.requiresReconnect?.()) return
    const epoch = cloud.accountEpoch?.()
    const key = JSON.stringify([account.userId, epoch, name])
    if (this.nameRegistrationKey === key) return
    this.nameRegistrationKey = key
    this.nameRegistrationPending = true
    this.nameRegistrationFailed = false
    const current = () => !this.destroyed && cloud.snapshot()?.userId === account.userId &&
      cloud.accountEpoch?.() === epoch && this.state.preferences.displayName === name
    const applicable = () => current() && this.canRunAutomaticSync() && !this.persistencePending && !this.cloudBusy
    void cloud.ensurePlayerName(name).then(accepted => {
      if (!applicable()) {
        this.nameRegistrationKey = undefined
        return
      }
      if (accepted !== name) this.persistPlayerName(accepted, true, current)
    }, (error: unknown) => {
      if (!applicable()) {
        this.nameRegistrationKey = undefined
        return
      }
      const failure = error instanceof CloudHttpError ? error : undefined
      if (failure?.status === 409 || failure?.status === 400) {
        this.update({ ...this.state, overlay: { type: 'player-name', draft: name },
          notice: failure.status === 409 ? 'That player name is already taken. Choose another to let friends find you.' :
            'Choose a valid player name to let friends find you.' })
      } else {
        this.nameRegistrationFailed = true
        console.error('Automatic player name registration failed', error)
        this.update({ ...this.state, notice: 'Could not register your player name. Retry when connected.' })
      }
    }).finally(() => {
      this.nameRegistrationPending = false
      if (!this.nameRegistrationKey && !this.destroyed) queueMicrotask(() => this.registerLocalPlayerName())
    })
  }

  private retryPlayerNameRegistration(): void {
    if (this.nameRegistrationFailed) this.nameRegistrationKey = undefined
    this.nameRegistrationFailed = false
  }

  private setPlayerName(value: string): void {
    const name = normalizeDisplayName(value)
    if (!name) {
      this.update({ ...this.state, notice: 'Choose a name of 2–24 letters, numbers or simple punctuation.' })
      return
    }
    const cloud = this.dependencies.cloudProgress
    if (cloud?.reservePlayerName && this.cloudOwner()) {
      const overlay = this.state.overlay
      if (overlay.type !== 'player-name' || overlay.saving) return
      if (!cloud.snapshot()?.userId || cloud.requiresReconnect?.() || !(this.dependencies.isOnline?.() ?? true)) {
        this.update({ ...this.state, overlay: { ...overlay, draft: name }, notice: 'Reconnect to reserve a unique player name.' })
        return
      }
      const owner = cloud.snapshot()?.userId
      const epoch = cloud.accountEpoch?.()
      this.update({ ...this.state, overlay: { ...overlay, draft: name, saving: true }, notice: null })
      void cloud.reservePlayerName(name).then(accepted => {
        if (this.destroyed) return
        if (cloud.snapshot()?.userId !== owner || cloud.accountEpoch?.() !== epoch) {
          this.update({ ...this.state, overlay: { ...overlay, draft: name }, notice: 'Account changed. Retry your name.' })
          return
        }
        this.update({ ...this.state, overlay: { ...overlay, draft: accepted }, notice: null })
        this.persistPlayerName(accepted)
      }, error => {
        if (this.destroyed) return
        this.update({ ...this.state, overlay: { ...overlay, draft: name }, notice: error instanceof CloudHttpError && error.status === 409
          ? 'That player name is already taken. Choose another.' : 'Could not reserve your player name. Try again.' })
      })
      return
    }
    this.persistPlayerName(name)
  }

  private persistPlayerName(name: string, quiet = false, current: () => boolean = () => true): void {
    const id = this.state.preferences.creatorId ?? this.pendingCreatorId ??
      (this.dependencies.createCreatorId ?? (() => crypto.randomUUID()))()
    this.pendingCreatorId = id
    this.completePersistence(this.library.recredit({ id, name }), result => {
      if (!current()) return
      if (!result.ok) {
        if (quiet) this.nameRegistrationFailed = true
        this.update({ ...this.state, notice: 'Could not update track credits. Try again.' })
        return
      }
      const preferences = { ...this.state.preferences, displayName: name, creatorId: id }
      if (!this.dependencies.preferencesStore.save(preferences)) {
        if (quiet) this.nameRegistrationFailed = true
        this.update({ ...this.state, notice: 'Could not save your player name. Try again.' })
        return
      }
      this.dependencies.nearby?.setDisplayName(name)
      const tracks = this.library.list()
      const storedTrack = tracks.find((track) => track.id === this.state.currentTrack?.id)
      const currentTrack = storedTrack && this.state.currentTrack && this.state.mode === 'editor' && this.editorExitFlow.isDirty()
        ? { ...this.state.currentTrack, ...(storedTrack.creator ? { creator: storedTrack.creator } : {}) }
        : storedTrack ?? this.state.currentTrack
      this.update({
        ...this.state,
        preferences,
        tracks,
        currentTrack,
        overlay: this.state.overlay.type === 'player-name' ? this.state.overlay.returnTo ?? { type: 'none' } : this.state.overlay,
        notice: quiet ? null : result.count > 0 ? `Player name saved · ${result.count} track credit${result.count === 1 ? '' : 's'} updated.` : 'Player name saved.',
      })
    })
  }

  private setPreferences(
    preferences: Preferences,
  ): void {
    if (!this.dependencies.preferencesStore.save(preferences)) {
      this.update({ ...this.state, notice: 'Preferences could not be saved on this device.' })
      return
    }
    this.dependencies.nearby?.setIdentity(preferences.playerIdentity)
    this.dependencies.nearby?.setDisplayName(preferences.displayName)
    this.update({ ...this.state, preferences })
  }

  private economyAvailable(): boolean {
    const cloud = this.dependencies.cloudProgress
    return (this.dependencies.isOnline?.() ?? true) && Boolean(cloud?.snapshot()?.progress) && !cloud?.requiresReconnect?.()
  }

  /** Offline gameplay remains available; only the reward economy is disabled. */
  connectivityChanged(syncAllowed = true): void {
    if (this.destroyed) return
    if (syncAllowed && (this.dependencies.isOnline?.() ?? true)) this.retryPlayerNameRegistration()
    this.update({ ...this.state,
      ...(!this.economyAvailable() && this.state.overlay.type === 'quests' ? { overlay: { type: 'none' as const } } : {}) })
    if (!(this.dependencies.isOnline?.() ?? true)) this.pauseAutomaticSync()
    else if (syncAllowed) this.queueAutomaticSync(false)
  }

  private recordQuestActivity(event: QuestEvent): void {
    if (!this.economyAvailable()) return
    const cloud = this.dependencies.cloudProgress
    const owner = cloud?.snapshot()?.userId
    if (owner && this.dependencies.cloudActivityQueue && cloud?.recordActivity) {
      try { this.dependencies.cloudActivityQueue.enqueue(owner, this.now(), event) }
      catch (error) { this.cloudError = error instanceof Error ? error.message : 'Could not save cloud activity.' }
    }
  }

  private usesCloudProgress(): boolean {
    const cloud = this.dependencies.cloudProgress
    return (this.dependencies.isOnline?.() ?? true) && Boolean(cloud?.snapshot()?.progress || cloud?.canRestore?.())
  }

  private gameplayQuests(): QuestSnapshot | undefined {
    if (!this.economyAvailable()) return undefined
    const progress = this.dependencies.cloudProgress?.snapshot()?.progress
    if (!progress) return undefined
    return { source: 'cloud', ledger: progress.ledger, readOnly: this.cloudBusy || Boolean(this.cloudError),
      ownedOutfits: progress.ownedOutfits, equippedOutfits: progress.equippedOutfits,
      ...(progress.vintageSkin === undefined ? {} : { vintageSkin: progress.vintageSkin }),
      ...(progress.racerCards ? { racerCards: progress.racerCards } : {}),
      ...(progress.avatarRewards ? { avatarRewards: progress.avatarRewards } : {}),
      error: this.cloudError ?? (this.cloudBusy ? 'Synchronizing cloud inventory…' : null) }
  }

  subscribeCloudSync(listener: () => void): Unsubscribe {
    return this.cloudSyncEvents.subscribe(listener)
  }

  private setCloudBusy(busy: boolean): void {
    this.cloudBusy = busy
    this.cloudSyncEvents.publish()
  }

  private queueWeeklyReward(cup: CircuitCup): void {
    if (!cup.rewardOwner || cup.completedAt === undefined || !this.dependencies.cloudRewardQueue) return
    const submission = decodeWeeklyRewardSubmission({ run: completedCupSubmission(cup), completedAt: cup.completedAt })
    if (submission) this.dependencies.cloudRewardQueue.enqueue(cup.rewardOwner, submission)
  }

  cloudSyncInfo(): CloudSyncInfo {
    const cloud = this.dependencies.cloudProgress
    const owner = cloud?.snapshot()?.userId ?? cloud?.rememberedUserId?.() ?? undefined
    const history = owner && this.syncHistory?.owner === owner ? this.syncHistory : undefined
    const queues = this.pendingCloudQueueCounts(owner)
    return this.createCloudSyncInfo(owner, history, queues)
  }

  private createCloudSyncInfo(
    owner: string | undefined,
    history: NonNullable<AppController['syncHistory']> | undefined,
    queues: ReturnType<AppController['pendingCloudQueueCounts']>,
  ): CloudSyncInfo {
    return {
      enabled: this.dependencies.personalSync?.enabled() ?? false,
      busy: this.cloudBusy,
      lastAttempt: history?.lastAttempt ?? null,
      lastSuccess: history?.lastSuccess ?? null,
      lastError: queues.queueError ?? history?.lastError ?? (owner ? this.cloudError : null),
      lastResult: history?.lastResult ?? null,
      pendingActivities: queues.pendingActivities,
      pendingRewards: queues.pendingRewards,
      rewardIntegrity: this.rewardHistory?.owner === owner ? this.rewardHistory?.integrity ?? null : null,
      startupFollowupPending: this.startupFollowupPending && this.followupOwner === owner,
      nextRetryAt: this.followupOwner === owner ? this.followupRetryAt : null,
      phase: history?.phase ?? null,
      errorPhase: history?.errorPhase ?? null,
      phaseDurationsMs: history?.phaseDurationsMs ?? {},
      lastPause: history?.lastPause ?? null,
    }
  }

  private pendingCloudQueueCounts(owner: string | undefined): {
    readonly pendingActivities: number | null
    readonly pendingRewards: number | null
    readonly queueError: string | null
  } {
    if (!owner) return { pendingActivities: null, pendingRewards: null, queueError: null }
    try {
      return {
        pendingActivities: this.dependencies.cloudActivityQueue?.pendingCount(owner) ?? null,
        pendingRewards: this.dependencies.cloudRewardQueue?.pendingCount(owner) ?? null,
        queueError: null,
      }
    } catch (error) {
      return {
        pendingActivities: null,
        pendingRewards: null,
        queueError: error instanceof Error ? error.message : 'Pending activity storage unavailable.',
      }
    }
  }

  private async synchronizeAccount(cloud: CloudProgressPort, explicit: boolean, signal?: AbortSignal, report?: CloudSyncProgress, accountOnly = false, reuseFresh = false): Promise<string> {
    const owner = cloud.snapshot()?.userId ?? cloud.rememberedUserId?.() ?? undefined
    const history = this.createSyncHistory(owner)
    if (history) this.syncHistory = history
    let phaseStarted = this.now()
    const phase = (name: string | null) => {
      if (!history || history.phase === name) return
      const now = this.now()
      if (history.phase) history.phaseDurationsMs[history.phase] = (history.phaseDurationsMs[history.phase] ?? 0) + Math.max(0, now - phaseStarted)
      history.phase = name
      phaseStarted = now
    }
    try {
      const context = await this.connectCloudAccount(cloud, owner, explicit, accountOnly, reuseFresh, signal, report, history, phase)
      if (accountOnly) {
        report?.(1, 'Account connected')
        return 'Cloud account initialized.'
      }
      const expired = await this.syncQuestActivities(cloud, signal, report, context.checkAccount, history, phase)
      const recoveredRewards = await this.syncEarnedRewards(cloud, explicit, signal, context.account, context.checkAccount, history, phase, report)
      const { result: libraryResult, fullSync } = await this.syncPersonalLibrary(explicit, signal, owner, context.account, context.checkAccount, history, phase, report)
      let result = libraryResult
      if (recoveredRewards) result += ' · ' + recoveredRewards + ' earned reward(s) recovered.'
      if (expired) this.personalSyncNotice = 'Some pending activities expired at the daily reset.'
      if (history && fullSync) {
        history.lastResult = result
        if (!history.lastError && context.account.progress) history.lastSuccess = this.now()
      }
      report?.(1, history?.lastError ? 'Cloud sync needs attention' : context.account.progress ? (fullSync ? 'Cloud synchronization complete' : 'Cloud inventory synchronized') : 'Account connected')
      return result
    } catch (error) {
      this.recordSyncFailure(error, signal, history)
      throw error
    } finally {
      phase(null)
    }
  }

  private createSyncHistory(owner: string | undefined): NonNullable<AppController['syncHistory']> | undefined {
    if (!owner) return undefined
    const previous = this.syncHistory?.owner === owner ? this.syncHistory : undefined
    return {
      owner,
      lastAttempt: this.now(),
      lastSuccess: previous?.lastSuccess ?? null,
      lastError: previous?.lastError ?? null,
      lastResult: previous?.lastResult ?? null,
      phase: null,
      errorPhase: previous?.errorPhase ?? null,
      phaseDurationsMs: {},
      lastPause: previous?.lastPause ?? null,
    }
  }

  private async connectCloudAccount(
    cloud: CloudProgressPort,
    owner: string | undefined,
    explicit: boolean,
    accountOnly: boolean,
    reuseFresh: boolean,
    signal: AbortSignal | undefined,
    report: CloudSyncProgress | undefined,
    history: NonNullable<AppController['syncHistory']> | undefined,
    phase: (name: string | null) => void,
  ): Promise<{ account: Awaited<ReturnType<CloudProgressPort['refresh']>>; checkAccount: () => void }> {
    signal?.throwIfAborted()
    phase('account')
    report?.(0, 'Connecting Google account')
    const cached = reuseFresh && cloud.needsRefresh?.() === false ? cloud.snapshot() : undefined
    const allowCredentialRequest = explicit || accountOnly || (this.state.mode === 'home' && this.state.overlay.type === 'none')
    const account = cached ?? await cloud.refresh(signal, allowCredentialRequest)
    signal?.throwIfAborted()
    if (owner && account.userId !== owner) throw new Error('Account changed.')
    const epoch = cloud.accountEpoch?.()
    const checkAccount = () => {
      signal?.throwIfAborted()
      if (cloud.snapshot()?.userId !== account.userId || cloud.accountEpoch?.() !== epoch) throw new Error('Account changed.')
    }
    checkAccount()
    if (history?.errorPhase === 'account') {
      history.lastError = null
      history.errorPhase = null
    }
    return { account, checkAccount }
  }

  private async syncQuestActivities(
    cloud: CloudProgressPort,
    signal: AbortSignal | undefined,
    report: CloudSyncProgress | undefined,
    checkAccount: () => void,
    history: NonNullable<AppController['syncHistory']> | undefined,
    phase: (name: string | null) => void,
  ): Promise<number | undefined> {
    phase('quests')
    report?.(.2, 'Synchronizing quests')
    const expired = await this.dependencies.cloudActivityQueue?.flush(cloud, this.now(), signal, (done, total) => {
      report?.(.2 + .15 * (total ? done / total : 1), 'Synchronizing quests · ' + done + '/' + total)
    })
    checkAccount()
    if (history?.errorPhase === 'quests') {
      history.lastError = null
      history.errorPhase = null
    }
    return expired
  }

  private async syncEarnedRewards(
    cloud: CloudProgressPort,
    explicit: boolean,
    signal: AbortSignal | undefined,
    account: Awaited<ReturnType<CloudProgressPort['refresh']>>,
    checkAccount: () => void,
    history: NonNullable<AppController['syncHistory']> | undefined,
    phase: (name: string | null) => void,
    report: CloudSyncProgress | undefined,
  ): Promise<number> {
    if (!account.progress || !cloud.reconcileRewards || (!explicit && !this.canRunAutomaticSync())) return 0
    phase('rewards')
    report?.(.35, 'Recovering earned rewards')
    for (const checkpoint of [this.state.cupProgress?.checkpoint, this.state.cupProgress?.lastCompleted, ...(this.state.cupProgress?.pendingPublications ?? [])]) {
      if (checkpoint?.rewardOwner === account.userId) this.queueWeeklyReward(checkpoint)
    }
    await this.dependencies.cloudRewardQueue?.flush(cloud, signal)
    checkAccount()
    const integrity = await cloud.reconcileRewards(signal)
    checkAccount()
    this.rewardHistory = { owner: account.userId, integrity }
    const recoveredRewards = integrity.recovered
    if (recoveredRewards || (integrity.inventoryRevision ?? 0) > account.progress.revision) {
      await cloud.refresh(signal, false)
      checkAccount()
    }
    if (integrity.pendingMore || integrity.pending > 0) throw new Error('Earned rewards are still pending; synchronization will retry.', { cause: new CloudHttpError('server') })
    if (history?.errorPhase === 'rewards') {
      history.lastError = null
      history.errorPhase = null
    }
    return recoveredRewards
  }

  private async syncPersonalLibrary(
    explicit: boolean,
    signal: AbortSignal | undefined,
    owner: string | undefined,
    account: Awaited<ReturnType<CloudProgressPort['refresh']>>,
    checkAccount: () => void,
    history: NonNullable<AppController['syncHistory']> | undefined,
    phase: (name: string | null) => void,
    report: CloudSyncProgress | undefined,
  ): Promise<{ result: string; fullSync: boolean }> {
    const sync = this.dependencies.personalSync
    let result = 'Cloud inventory and activities synchronized.'
    const fullSync = !account.trackBackupsAllowed || Boolean(sync && (explicit || (sync.enabled() && this.state.mode === 'home' && this.state.overlay.type === 'none')))
    if (account.trackBackupsAllowed && sync && fullSync) {
      try {
        phase('library')
        result = await sync.sync(explicit, false, signal, (fraction, label) => {
          phase(label.includes('tracks') ? 'tracks' : label.includes('records') ? 'records' : label.includes('ghosts') ? 'ghosts' : 'library')
          report?.(.35 + .65 * fraction, label)
        })
        checkAccount()
        if (history) {
          history.lastError = result.includes('conflict(s)') ? result : null
          history.errorPhase = history.lastError ? 'library' : null
        }
        if (result.includes('conflict(s)')) this.personalSyncNotice = result
      } catch (error) {
        if (signal?.aborted && signal.reason instanceof AutomaticSyncPause) throw error
        if (history) {
          history.lastError = error instanceof Error ? error.message : 'Device synchronization failed.'
          history.errorPhase = history.phase ?? 'library'
        }
        if (explicit || signal?.aborted) throw error
        if (signal && this.automaticSync?.signal === signal) this.deferAutomaticRetry(error, true, owner)
        this.personalSyncNotice = history?.lastError ?? 'Device synchronization failed.'
        return { result: this.personalSyncNotice, fullSync }
      }
    } else if (fullSync && history) {
      history.lastError = null
      history.errorPhase = null
    }
    return { result, fullSync }
  }

  private recordSyncFailure(error: unknown, signal: AbortSignal | undefined, history: NonNullable<AppController['syncHistory']> | undefined): void {
    if (!history) return
    if (signal?.aborted && signal.reason instanceof AutomaticSyncPause) {
      history.lastPause = { at: this.now(), phase: history.phase, reason: signal.reason.causeKind }
      return
    }
    history.lastError = error instanceof Error ? error.message : 'Cloud synchronization failed.'
    history.errorPhase = history.phase
  }

  async syncStartupCloud(signal: AbortSignal, report: CloudSyncProgress): Promise<void> {
    const cloud = this.dependencies.cloudProgress
    if (!cloud?.canRestore?.() || this.state.mode !== 'home' || this.state.overlay.type !== 'none' || this.cloudBusy) return
    this.setCloudBusy(true)
    try {
      await this.synchronizeAccount(cloud, false, signal, report, true)
      this.cloudError = null
    } catch (error) {
      this.personalSyncNotice = error instanceof Error ? error.message : 'Startup cloud synchronization failed.'
      const owner = this.cloudOwner()
      const at = syncRetryAt(error, Date.now(), 0, false)
      // The entry follow-up normally retries immediately. Only a longer
      // server-imposed delay needs to survive the transition from the title.
      if (owner && at !== null && at > Date.now() + 1000) {
        this.followupOwner = owner
        this.followupRetryAt = at
      }
      throw error
    } finally {
      this.setCloudBusy(false)
      if (!this.destroyed && this.state.mode === 'home' && this.state.overlay.type === 'none') {
        this.update({ ...this.state, ...this.librarySnapshot() })
      }
      this.drainStartupFollowup()
    }
  }

  /** Background/foreground changes never prompt or run library work off the home screen. */
  setCloudForeground(active: boolean): void {
    this.cloudForeground = active
    if (!active) this.pauseAutomaticSync()
    else this.drainStartupFollowup()
  }

  private cloudOwner(): string | undefined {
    const cloud = this.dependencies.cloudProgress
    return cloud?.snapshot()?.userId ?? cloud?.rememberedUserId?.() ?? undefined
  }

  private clearFollowup(): void {
    clearTimeout(this.followupTimer)
    this.followupTimer = undefined
    this.startupFollowupPending = false
    this.followupOwner = undefined
    this.followupAttempts = 0
    this.followupRetryAt = null
    this.followupReuseFresh = true
  }

  private canRunAutomaticSync(): boolean {
    return !this.destroyed && this.cloudForeground && (this.dependencies.isOnline?.() ?? true) &&
      this.state.mode === 'home' && this.state.overlay.type === 'none'
  }

  private pauseAutomaticSync(): void {
    clearTimeout(this.followupTimer)
    this.followupTimer = undefined
    const active = this.automaticSync
    if (!active || active.signal.aborted) return
    // Retain the request, not a captured payload or another account's credential.
    if (!this.destroyed && this.followupOwner === this.cloudOwner()) this.startupFollowupPending = true
    const reason = this.followupOwner !== this.cloudOwner() ? 'account' : !this.cloudForeground ? 'background'
      : !(this.dependencies.isOnline?.() ?? true) ? 'offline' : 'navigation'
    active.abort(new AutomaticSyncPause(reason))
    this.cloudSyncEvents.publish()
  }

  private deferAutomaticRetry(error: unknown, library: boolean, owner: string | undefined): void {
    if (this.destroyed || !owner || this.followupOwner !== owner || owner !== this.cloudOwner()) return
    const at = syncRetryAt(error, Date.now(), this.followupAttempts, library)
    if (at === null) return
    this.followupAttempts++
    this.followupRetryAt = at
    this.followupReuseFresh = library
    this.startupFollowupPending = true
    this.cloudSyncEvents.publish()
  }

  /** Called after entry and on foreground/online changes; requests coalesce by owner. */
  requestStartupFollowup(): void {
    this.retryPlayerNameRegistration()
    this.queueAutomaticSync(true)
    this.registerLocalPlayerName()
  }

  private queueAutomaticSync(reuseFresh: boolean): void {
    const cloud = this.dependencies.cloudProgress
    const owner = this.cloudOwner()
    if (this.destroyed || !owner || !cloud || (!cloud.snapshot() && !cloud.canRestore?.())) return
    if (this.followupOwner !== owner) this.clearFollowup()
    if (!this.startupFollowupPending && !this.automaticSync) {
      this.followupAttempts = 0
      if ((this.followupRetryAt ?? 0) <= Date.now()) this.followupRetryAt = null
      this.followupReuseFresh = reuseFresh
    } else this.followupReuseFresh &&= reuseFresh
    this.followupOwner = owner
    this.startupFollowupPending = true
    this.cloudSyncEvents.publish()
    this.drainStartupFollowup()
  }

  private drainStartupFollowup(): void {
    if (!this.startupFollowupPending || this.destroyed) return
    if (this.followupOwner !== this.cloudOwner()) {
      this.clearFollowup()
      this.cloudSyncEvents.publish()
      return
    }
    if (this.cloudBusy || !this.canRunAutomaticSync()) return
    const remaining = (this.followupRetryAt ?? 0) - Date.now()
    if (remaining > 0) {
      if (this.followupTimer === undefined) this.followupTimer = setTimeout(() => {
        this.followupTimer = undefined
        this.drainStartupFollowup()
      }, Math.min(remaining, 2_147_483_647))
      return
    }
    clearTimeout(this.followupTimer)
    this.followupTimer = undefined
    this.startupFollowupPending = false
    this.followupRetryAt = null
    const reuseFresh = this.followupReuseFresh
    const owner = this.followupOwner
    const active = new AbortController()
    this.automaticSync = active
    this.runCloudMutation(async cloud => {
      try {
        await this.synchronizeAccount(cloud, false, active.signal, undefined, false, reuseFresh)
        if (this.followupOwner === owner && !this.startupFollowupPending) this.clearFollowup()
      } catch (error) {
        if (active.signal.aborted) return
        this.deferAutomaticRetry(error, false, owner)
        throw error
      } finally {
        if (this.automaticSync === active) this.automaticSync = undefined
      }
    }, true)
  }

  async syncPersonalData(recoverMissing = false): Promise<string> {
    const cloud = this.dependencies.cloudProgress
    if (!cloud || this.state.mode !== 'home') throw new Error('Return home before synchronizing device data.')
    if (this.cloudBusy) throw new Error('Synchronization already in progress.')
    if (this.followupOwner === this.cloudOwner() && (this.followupRetryAt ?? 0) > Date.now()) {
      throw new Error('Cloud synchronization is waiting to retry. Try again shortly.')
    }
    this.setCloudBusy(true)
    try {
      if (recoverMissing) {
        if (!this.dependencies.personalSync) throw new Error('Cloud recovery unavailable.')
        return await this.dependencies.personalSync.sync(true, true)
      }
      const result = await this.synchronizeAccount(cloud, true)
      this.cloudError = null
      return result
    } finally { this.setCloudBusy(false); this.drainStartupFollowup() }
  }

  private refreshCloudGameplay(reuseFresh = false): void {
    if (!(this.dependencies.isOnline?.() ?? true) || !this.cloudForeground ||
        (!this.dependencies.cloudProgress?.snapshot() && !this.dependencies.cloudProgress?.canRestore?.())) return
    if (this.state.mode === 'home' && this.state.overlay.type === 'none') {
      this.queueAutomaticSync(reuseFresh)
      return
    }
    // Navigation may refresh inventory, but never bypass a server retry hint.
    if (this.followupOwner === this.cloudOwner() && (this.followupRetryAt ?? 0) > Date.now()) return
    this.runCloudMutation(async cloud => {
      await this.synchronizeAccount(cloud, false, undefined, undefined, false, reuseFresh)
    }, true)
  }

  private claimCloudQuests(claims: readonly QuestClaim[], period?: QuestPeriod): void {
    this.runCloudMutation(cloud => this.processCloudQuestClaims(cloud, claims, period))
  }

  private async processCloudQuestClaims(cloud: CloudProgressPort, claims: readonly QuestClaim[], period?: QuestPeriod): Promise<void> {
    const userId = cloud.snapshot()?.userId
    const epoch = cloud.accountEpoch?.()
    const rewards = new Map<PaintReward['color'], number>()
    const sameAccount = () => Boolean(userId) && cloud.snapshot()?.userId === userId && cloud.accountEpoch?.() === epoch
    try {
      for (const claim of claims) {
        if (!this.canContinueQuestClaims(sameAccount)) break
        const shouldContinue = await this.claimOneQuestReward(cloud, claim, userId, sameAccount, rewards)
        if (!shouldContinue) break
      }
    } finally {
      this.publishQuestClaimReceipt(sameAccount, rewards, period)
    }
  }

  private canContinueQuestClaims(sameAccount: () => boolean): boolean {
    return !this.destroyed && this.economyAvailable() && this.state.overlay.type === 'quests' && sameAccount()
  }

  private async claimOneQuestReward(
    cloud: CloudProgressPort,
    claim: QuestClaim,
    userId: string | undefined,
    sameAccount: () => boolean,
    rewards: Map<PaintReward['color'], number>,
  ): Promise<boolean> {
    const before = cloud.snapshot()?.progress
    if (!before || before.ledger[claim.period].id !== claim.periodId || before.ledger[claim.period].claimed.includes(claim.reward)) return false
    const result = await cloud.claim(claim)
    if (!sameAccount() || result.userId !== userId) return false
    const transaction = result.transaction
    if (!transaction) {
      if (result.progress?.ledger[claim.period].id === claim.periodId && result.progress.ledger[claim.period].claimed.includes(claim.reward)) {
        throw new Error('Claim committed without a ledger receipt. Check your paint history.')
      }
      return false
    }
    if (transaction.type !== 'quest-reward' || transaction.sourceId !== 'quest:' + claim.period + ':' + claim.periodId + ':' + claim.reward) {
      throw new Error('Claim returned an unexpected ledger receipt.')
    }
    for (const color of PAINT_IDS) {
      const count = transaction.delta[color] ?? 0
      if (count > 0) rewards.set(color, (rewards.get(color) ?? 0) + count)
    }
    return true
  }

  private publishQuestClaimReceipt(
    sameAccount: () => boolean,
    rewards: Map<PaintReward['color'], number>,
    period: QuestPeriod | undefined,
  ): void {
    if (this.destroyed || this.state.overlay.type !== 'quests' || !sameAccount()) return
    const receipt = PAINT_IDS.flatMap(color => {
      const count = rewards.get(color)
      return count ? [{ color, count }] : []
    })
    if (period || receipt.length) this.update({ ...this.state,
      ...(period ? { overlay: { type: 'quests' as const, period } } : {}),
      ...(receipt.length ? { questRedemption: receipt } : {}) })
  }

  private runCloudMutation(operation: (cloud: CloudProgressPort) => Promise<void>, read = false): void {
    const cloud = this.dependencies.cloudProgress
    if (!cloud || !(this.dependencies.isOnline?.() ?? true) || this.cloudBusy || (!read && (!this.economyAvailable() || this.cloudError))) return
    const owner = cloud.snapshot()?.userId
    this.cloudError = null
    this.personalSyncNotice = null
    this.setCloudBusy(true)
    this.update({ ...this.state, notice: null })
    // Do not open Google UI from a gameplay write or retry an ambiguous mutation.
    const perform = async () => {
      if (!read && cloud.needsCredentialRenewal?.()) {
        const account = await cloud.refresh(undefined, false)
        if (this.destroyed || account.userId !== owner) throw new Error('Account changed.')
      }
      if (!this.destroyed) await operation(cloud)
    }
    void perform().catch((error: unknown) => {
      const currentOwner = cloud.snapshot()?.userId
      if (owner && currentOwner && owner !== currentOwner) return
      this.cloudError = error instanceof Error ? error.message : 'Cloud inventory request failed.'
    }).finally(() => {
      this.setCloudBusy(false)
      if (!this.destroyed && this.state.mode === 'home' && this.state.overlay.type !== 'options') this.update({ ...this.state, ...(this.dependencies.personalSync ? this.librarySnapshot() : {}), notice: this.cloudError ?? this.personalSyncNotice })
      this.drainStartupFollowup()
    })
  }

  private recordNearbyQuestWin(): boolean {
    const { nearby } = this.dependencies
    if (!this.economyAvailable() || !nearby || this.nearbyQuestWinRecorded || this.state.mode !== 'race' ||
        this.beforeNearbyTrack === undefined || nearby.snapshot().phase !== 'racing' ||
        !isNearbyQuestWin(nearby.standings())) return false
    this.nearbyQuestWinRecorded = true
    this.recordQuestActivity({ kind: 'race', activities: ['win'] })
    return true
  }

  private saveCurrentTrack(): void {
    const track = this.state.currentTrack
    if (!track) return
    if (isSharedTrack(track)) {
      if (this.state.mode === 'editor') this.dispatch({ type: 'open-track-name', purpose: 'save-as' })
      return
    }
    if (this.editorExitFlow.openFirstSave()) return
    this.completePersistence(this.editorSession.save(track), saved => {
      this.update({
        ...this.state,
        ...(saved ? { ...this.librarySnapshot(), overlay: { type: 'none' } as const } : {}),
        notice: saved ? 'Track saved.' : this.dependencies.trackStore.failureReason?.() === 'track_conflict'
          ? 'This track changed in another window. Your draft is still open; choose Save As to keep it.'
          : 'Save unavailable.',
      })
    })
  }

  private completePersistence<T>(result: Persistence<T>, complete: (value: T) => void): void {
    if (!(result instanceof Promise)) {
      complete(result)
      return
    }
    const finishPersistence = this.beginPersistence()
    this.update({ ...this.state, notice: 'Saving track library…' })
    void result.then(value => {
      finishPersistence()
      if (!this.destroyed) complete(value)
    }, (error: unknown) => {
      finishPersistence()
      console.error('Track library transaction failed unexpectedly.', error)
      if (!this.destroyed) this.update({ ...this.state, notice: 'Track library operation failed. Try again.' })
    })
  }

  private scoresForTracks(
    tracks: readonly Track[],
  ): Readonly<Record<string, readonly ScoreEntry[]>> {
    return collectTrackScores(
      tracks,
      OFFICIAL_COURSES.map(({ track }) => track),
      this.dependencies.scoreStore,
    )
  }

  private librarySnapshot(): Pick<
    AppSnapshot,
    'tracks' | 'scoresByTrack'
  > {
    const tracks = this.library.list()
    return {
      tracks,
      scoresByTrack: this.scoresForTracks(tracks),
    }
  }

  private edit(command: EditorCommand): void {
    const currentTrack = this.state.currentTrack
    if (!currentTrack) return
    const result = this.editorSession.apply(this.state.editor, currentTrack, command)
    if ('rejection' in result) {
      this.update({ ...this.state, notice: result.rejection })
      return
    }
    const { editor, track } = result
    if (editor === this.state.editor) return
    const selection = this.state.editorUi.selectedScenery
    const preservesScenerySelection = command.type === 'set-tree-season' || command.type === 'transform-scenery' || command.type === 'move-tree' || command.type === 'move-scenery-prop'
    const editorUi = selection && !preservesScenerySelection && (editor.trees !== this.state.editor.trees || editor.scenery !== this.state.editor.scenery)
      ? { ...this.state.editorUi, selectedScenery: null } : this.state.editorUi
    if (!track) {
      this.update({ ...this.state, editor, editorUi })
      return
    }
    this.update({
      ...this.state,
      editorUi,
      mode: 'editor',
      currentTrack: track,
      tracks: this.state.tracks.map((entry) => entry.id === track.id ? track : entry),
      editor,
      notice: null,
    })
  }

  private update(state: AppSnapshot): void {
    const normalizedEditor = this.normalizeEditorState(state)
    const enteringHome = this.state.mode !== 'home' && normalizedEditor.mode === 'home'
    const leavingRace = this.state.mode === 'race' && normalizedEditor.mode !== 'race'
    const leavingLobby = this.state.overlay.type === 'nearby' && normalizedEditor.overlay.type !== 'nearby' && normalizedEditor.mode !== 'race'
    const restoredTrack = this.restoreNearbyTrack(normalizedEditor, leavingRace)
    const normalized = this.rankedPresentation(this.attachQuestPresentation(restoredTrack))
    this.state = normalized
    this.finishStateTransition(normalized, enteringHome, leavingRace, leavingLobby)
  }

  private normalizeEditorState(state: AppSnapshot): AppSnapshot {
    if (state.sceneryRotationPreview) state = { ...state, sceneryRotationPreview: null }
    let editorUi = state.editorUi
    const readOnly = state.mode === 'editor' && isSharedTrack(state.currentTrack)
    const leavingPreview = this.state.mode === 'editor' && isSharedTrack(this.state.currentTrack) && !readOnly
    if (readOnly && editorUi.tool !== 'pan') {
      editorUi = { ...editorUi, tool: 'pan' }
    } else if ((leavingPreview && editorUi.tool === 'pan') ||
      (editorUi.tool === 'start' && state.editor.routeKind === 'point-to-point')) {
      editorUi = { ...editorUi, tool: 'draw' }
    }
    if (editorUi.selectedScenery && (state.mode !== 'editor' || editorUi.tool !== 'tree' || readOnly ||
      state.currentTrack?.id !== this.state.currentTrack?.id || state.editor.environmentId !== this.state.editor.environmentId)) {
      editorUi = { ...editorUi, selectedScenery: null }
    }
    if (editorUi.sceneryChoice !== undefined) {
      editorUi = { ...editorUi, sceneryChoice: normalizeEditorSceneryChoice(editorUi.sceneryChoice, state.editor.environmentId) }
    }
    return editorUi === state.editorUi ? state : { ...state, editorUi }
  }

  private restoreNearbyTrack(state: AppSnapshot, leavingRace: boolean): AppSnapshot {
    if (!leavingRace || this.beforeNearbyTrack === undefined) return state
    const restored = { ...state, currentTrack: this.beforeNearbyTrack }
    this.beforeNearbyTrack = undefined
    return restored
  }

  private attachQuestPresentation(state: AppSnapshot): AppSnapshot {
    const quests = this.gameplayQuests()
    const previousPending = this.state.quests ? pendingQuestRewards(this.state.quests.ledger) : 0
    const newlyReady = quests ? pendingQuestRewards(quests.ledger) - previousPending : 0
    const completed = Boolean(this.state.quests && quests && !quests.error && newlyReady > 0)
    let normalized: AppSnapshot = {
      ...state,
      quests,
      featureLab: this.hasFeatureLab(),
      ...(!quests && state.overlay.type === 'quests' ? { overlay: { type: 'none' as const } } : {}),
      ...(completed ? { questCompletion: { count: newlyReady } } : {}),
    }
    const owner = this.dependencies.cloudProgress?.snapshot()?.userId
    normalized = this.reconcileRacerRewardOverlay(normalized, owner)
    return this.presentPendingRacerReward(normalized, owner, quests)
  }

  private reconcileRacerRewardOverlay(state: AppSnapshot, owner: string | undefined): AppSnapshot {
    if (state.overlay.type !== 'racer-reward' || owner === state.overlay.owner) return state
    return { ...state, overlay: { type: 'none' } }
  }

  private presentPendingRacerReward(state: AppSnapshot, owner: string | undefined, quests: QuestSnapshot | undefined): AppSnapshot {
    if (state.mode !== 'home' || state.overlay.type !== 'none' || !this.cloudForeground || !owner ||
      !quests || quests.readOnly || quests.error) return state
    const pending = quests.racerCards?.filter(card => !card.revealed &&
      !this.presentedRacerCards.has(JSON.stringify([owner, card.week]))).sort((a, b) => a.week - b.week)[0]
    if (!pending) return state
    this.presentedRacerCards.add(JSON.stringify([owner, pending.week]))
    return { ...state, overlay: { type: 'racer-reward', owner, week: pending.week } }
  }

  private finishStateTransition(state: AppSnapshot, enteringHome: boolean, leavingRace: boolean, leavingLobby: boolean): void {
    if (!this.canRunAutomaticSync()) this.pauseAutomaticSync()
    if (leavingRace) this.dependencies.raceSession.stop()
    if (leavingLobby || leavingRace) this.dependencies.nearby?.close()
    this.events.publish({ type: 'state-changed', snapshot: state })
    if (state.mode === 'home' && state.overlay.type === 'none' && this.dependencies.cloudProgress?.ensurePlayerName) {
      queueMicrotask(() => this.registerLocalPlayerName())
    }
    if (this.startupFollowupPending && state.mode === 'home' && state.overlay.type === 'none') {
      queueMicrotask(() => this.drainStartupFollowup())
    } else if (enteringHome && this.shouldRequestStartupFollowup()) {
      queueMicrotask(() => { if (!this.destroyed) this.requestStartupFollowup() })
    }
  }

  private shouldRequestStartupFollowup(): boolean {
    return this.usesCloudProgress() && Boolean(
      this.dependencies.cloudActivityQueue || this.dependencies.cloudRewardQueue || this.dependencies.personalSync,
    )
  }
}

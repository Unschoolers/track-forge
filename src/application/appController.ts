import { MasteryRecommendations } from '@/application/progression/masteryRecommendations'
import { DriverRaceFlow } from '@/application/progression/driverRaceFlow'
import { RankedGameCoordinator } from '@/application/race/rankedGameCoordinator'
import { GarageFlow } from '@/application/race/garageFlow'
import { CloudGameCoordinator } from '@/application/progression/cloudGameCoordinator'
import type { PersonalSync } from '@/application/progression/personalSync'
import type { CloudRewardQueue } from '@/application/progression/cloudRewardQueue'
import type { CloudActivityQueue } from '@/application/progression/cloudActivityQueue'
import { PlayerIdentityCoordinator } from '@/application/progression/playerIdentityCoordinator'
import type { CloudProgressPort, CloudSyncInfo, CloudSyncProgress } from '@/application/progression/cloudProgress'
import { NearbyGameCoordinator } from '@/application/multiplayer/nearbyGameCoordinator'
import type { NearbyRace } from '@/application/multiplayer/nearbyRace'
import { CupPracticeFlow } from '@/application/race/cupPracticeFlow'
import { CupFlow } from '@/application/race/cupFlow'
import { RaceGameCoordinator } from '@/application/race/raceGameCoordinator'
import { AppNavigation } from '@/application/appNavigation'
import { OFFICIAL_COURSES } from '@/domain/track/officialCircuits'
import { DEFAULT_CUP_TRACK_IDS } from '@/application/race/circuitCup'
import type {
  CupStore,
  LastRaceStore,
  PreferencesStore,
  ScoreStore,
  TrackStore,
} from '@/application/ports/storage'
import { createEditorState } from '@/domain/editor/editorState'
import { DEFAULT_TERRAIN_BRUSH_RADIUS } from '@/domain/config'
import { TrackLibraryService } from '@/application/library/trackLibraryService'
import { TrackLibraryFlow } from '@/application/library/trackLibraryFlow'
import { TrackLibraryTransactions, type MarketplaceImportRequest } from '@/application/library/trackLibraryTransactions'
import type { ReceivedChallengeGhostStore } from '@/application/library/receivedChallengeGhosts'
import type { IncomingTrackImportError } from '@/application/library/incomingTrackImport'
import { asTrackId, type TrackId } from '@/domain/model'
import { EventBus, type Unsubscribe } from '@/application/eventBus'
import type {
  AppCommand,
  AppEvent,
  AppSnapshot,
} from '@/application/appState'
import type { RaceSessionPort } from '@/application/race/raceSession'
import type { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { EditorGameCoordinator } from '@/application/editor/editorGameCoordinator'
import { normalizeEditorPresentation } from '@/application/editor/editorCommandProjection'

export interface AppControllerDependencies {
  readonly nearby?: NearbyRace | undefined
  readonly lastRaceStore?: LastRaceStore
  readonly cupStore?: CupStore
  readonly cloudProgress?: CloudProgressPort
  readonly cloudActivityQueue?: CloudActivityQueue
  readonly cloudRewardQueue?: CloudRewardQueue
  readonly personalSync?: Pick<PersonalSync, 'enabled' | 'sync'> & Partial<Pick<PersonalSync, 'needsSync'>>
  readonly receivedGhosts?: ReceivedChallengeGhostStore
  readonly localSigner?: () => Promise<string>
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

export class AppController {
  private readonly events = new EventBus<AppEvent>()
  private readonly trackFlow: TrackLibraryFlow
  private state: AppSnapshot
  private readonly cloud: CloudGameCoordinator
  private readonly identity: PlayerIdentityCoordinator
  private readonly nearbyFlow: NearbyGameCoordinator
  private readonly mastery: MasteryRecommendations
  private readonly driver: DriverRaceFlow
  private readonly ranked: RankedGameCoordinator
  private readonly race: RaceGameCoordinator
  private readonly garage: GarageFlow
  private readonly navigation: AppNavigation
  private readonly editor: EditorGameCoordinator
  private readonly cupFlow: CupFlow
  private readonly cupPractice: CupPracticeFlow
  private readonly transactions: TrackLibraryTransactions
  private destroyed = false
  private unsubscribeRace: (() => void) | undefined

  constructor(private readonly dependencies: AppControllerDependencies) {
    const now = dependencies.now ?? (() => Date.now())
    const stateAccess = {
      snapshot: () => this.state,
      update: (state: AppSnapshot) => this.update(state),
    }
    this.driver = this.createDriverFlow()
    this.mastery = this.createMasteryRecommendations()
    this.ranked = new RankedGameCoordinator({
      cloudProgress: dependencies.cloudProgress,
      raceSession: dependencies.raceSession,
      ...stateAccess,
      isDestroyed: () => this.destroyed,
    })
    const library = new TrackLibraryService({
      trackStore: dependencies.trackStore,
      scoreStore: dependencies.scoreStore,
      createId:
        dependencies.createTrackId ??
        (() =>
          asTrackId(
            `track-${now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
          )),
      now,
    })
    this.transactions = new TrackLibraryTransactions({
      library,
      ...(dependencies.receivedGhosts ? { receivedGhosts: dependencies.receivedGhosts } : {}),
      ...(dependencies.localSigner ? { localSigner: dependencies.localSigner } : {}),
      trackStore: dependencies.trackStore,
      preferencesStore: dependencies.preferencesStore,
      geometry: dependencies.geometry,
      cloudProgress: dependencies.cloudProgress,
      ...stateAccess,
      subscribe: listener => this.subscribe(listener),
      isDestroyed: () => this.destroyed,
      librarySnapshot: () => this.trackFlow.librarySnapshot(),
      setRankedCandidate: candidate => this.ranked.setCandidate(candidate),
      selectTrackForRace: id => this.trackFlow.selectTrackForRace(id),
      selectSoloRaceTrack: (track, preferences) => this.trackFlow.selectSoloRaceTrack(track, preferences),
      applyTrackMutation: result => this.trackFlow.applyTrackMutation(result, true),
    })
    this.cloud = new CloudGameCoordinator({
      cloudProgress: dependencies.cloudProgress,
      cloudActivityQueue: dependencies.cloudActivityQueue,
      cloudRewardQueue: dependencies.cloudRewardQueue,
      personalSync: dependencies.personalSync,
      isOnline: dependencies.isOnline,
      now,
      ...stateAccess,
      isDestroyed: () => this.destroyed,
      librarySnapshot: () => this.trackFlow.librarySnapshot(),
    })
    this.editor = new EditorGameCoordinator({
      trackStore: dependencies.trackStore,
      geometry: dependencies.geometry,
      library,
      hasCloud: Boolean(dependencies.cloudProgress),
      now,
      ...stateAccess,
      publishPreview: state => {
        this.state = state
        this.events.publish({ type: 'state-changed', snapshot: state })
      },
      dispatch: command => this.dispatch(command),
      librarySnapshot: () => this.trackFlow.librarySnapshot(),
      creator: () => this.creator(),
      applyTrackMutation: result => this.trackFlow.applyTrackMutation(result, true),
      persist: (result, complete) => this.transactions.completePersistence(result, complete),
      recordQuestActivity: event => this.cloud.recordQuestActivity(event),
    })
    this.trackFlow = new TrackLibraryFlow({
      library,
      transactions: this.transactions,
      editor: this.editor,
      cupFlow: () => this.cupFlow,
      nearbyFlow: () => this.nearbyFlow,
      nearby: dependencies.nearby,
      preferencesStore: dependencies.preferencesStore,
      trackStore: dependencies.trackStore,
      scoreStore: dependencies.scoreStore,
      geometry: dependencies.geometry,
      ...stateAccess,
      now,
      creator: () => this.creator(),
    })
    this.identity = new PlayerIdentityCoordinator({
      cloudProgress: dependencies.cloudProgress,
      preferencesStore: dependencies.preferencesStore,
      nearby: dependencies.nearby,
      library,
      createCreatorId: dependencies.createCreatorId,
      isOnline: dependencies.isOnline,
      ...stateAccess,
      isDestroyed: () => this.destroyed,
      cloudBusy: () => this.cloud.busy,
      persistencePending: () => this.transactions.pending,
      canRegister: () => this.cloud.canRunAutomaticSync(),
      cloudOwner: () => this.cloud.cloudOwner(),
      isEditorDirty: () => this.editor.isDirty(),
      persist: (result, complete) => this.transactions.completePersistence(result, complete),
    })
    this.race = new RaceGameCoordinator({
      raceSession: dependencies.raceSession,
      challengeOwner: () => dependencies.cloudProgress?.snapshot()?.userId,
      challengeEpoch: () => dependencies.cloudProgress?.accountEpoch?.(),
      ...(dependencies.receivedGhosts ? { receivedGhosts: dependencies.receivedGhosts } : {}),
      ...(dependencies.localSigner ? { localSigner: dependencies.localSigner } : {}),
      isDestroyed: () => this.destroyed,
      lastRaceStore: dependencies.lastRaceStore,
      trackStore: dependencies.trackStore,
      geometry: dependencies.geometry,
      ranked: this.ranked,
      cloud: this.cloud,
      cupFlow: () => this.cupFlow,
      nearbyActive: () => this.nearbyFlow.activeRace,
      recordNearbyQuestWin: () => this.nearbyFlow.recordNearbyQuestWin(),
      ...stateAccess,
      now,
      scoresForTracks: tracks => this.trackFlow.scoresForTracks(tracks),
      librarySnapshot: () => this.trackFlow.librarySnapshot(),
    })
    this.garage = new GarageFlow({
      raceSession: dependencies.raceSession,
      preferencesStore: dependencies.preferencesStore,
      cloud: this.cloud,
      nearbyActive: () => this.nearbyFlow.activeRace,
      rememberRace: () => this.race.rememberRace(),
      ...stateAccess,
    })
    const tracks = library.list()
    // New installations can race a built-in without persisting a legacy starter.
    const currentTrack = tracks[0] ?? OFFICIAL_COURSES[0]?.track ?? null
    this.state = {
      mode: 'home',
      quests: this.cloud.gameplayQuests(),
      featureLab: this.cloud.hasFeatureLab(),
      raceAgainTrackName: this.race.resolveLastRace()?.track.name,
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
      scoresByTrack: this.trackFlow.scoresForTracks(tracks),
      notice: null,
    }
    this.cupFlow = new CupFlow({
      ...stateAccess,
      tracks: () => library.list(),
      librarySnapshot: () => this.trackFlow.librarySnapshot(),
      goHome: () => this.dispatch({ type: 'go-home' }),
      rewardOwner: () => this.cloud.cloudOwner(),
      queueWeeklyReward: cup => this.cloud.queueWeeklyReward(cup),
      cupStore: dependencies.cupStore,
      cloud: dependencies.cloudProgress,
      isOnline: () => dependencies.isOnline?.() ?? true,
      nearby: dependencies.nearby,
      raceSession: dependencies.raceSession,
      geometry: dependencies.geometry,
    })
    this.cupPractice = new CupPracticeFlow({ ...stateAccess, cloud: dependencies.cloudProgress, race: dependencies.raceSession })
    this.nearbyFlow = new NearbyGameCoordinator({
      nearby: dependencies.nearby,
      raceSession: dependencies.raceSession,
      library,
      trackStore: dependencies.trackStore,
      hasCloud: Boolean(dependencies.cloudProgress),
      ...stateAccess,
      dispatch: command => this.dispatch(command),
      librarySnapshot: () => this.trackFlow.librarySnapshot(),
      persist: (result, complete) => this.transactions.completePersistence(result, complete),
      discardPendingEditorSave: () => this.editor.discardPendingSave(),
      economyAvailable: () => this.cloud.economyAvailable(),
      recordQuestActivity: event => this.cloud.recordQuestActivity(event),
    })
    this.navigation = new AppNavigation({
      preferencesStore: dependencies.preferencesStore,
      nearby: dependencies.nearby,
      library,
      trackFlow: this.trackFlow,
      editor: this.editor,
      nearbyFlow: this.nearbyFlow,
      race: this.race,
      cupFlow: this.cupFlow,
      identity: this.identity,
      cloud: this.cloud,
      hasPersonalSync: Boolean(dependencies.personalSync),
      ...stateAccess,
      dispatch: command => this.dispatch(command),
    })
    this.nearbyFlow.connect()
    this.unsubscribeRace = dependencies.raceSession.subscribe(snapshot => {
      this.driver.observe(snapshot)
      if (!this.cupPractice.observe(snapshot)) this.race.handleRaceSnapshot(snapshot)
    })
  }

  snapshot(): AppSnapshot {
    return this.state
  }

  subscribe(listener: (snapshot: AppSnapshot) => void): Unsubscribe {
    return this.events.subscribe((event) => listener(event.snapshot))
  }

  importIncomingTrack(content: string): Promise<void> {
    return this.transactions.importIncomingTrack(content)
  }

  importMarketplaceTrack(request: MarketplaceImportRequest): Promise<void> {
    return this.transactions.importMarketplaceTrack(request)
  }

  importInboxChallenge(content: string, owner: string, epoch: number | undefined, isCurrent: () => boolean, messageId: string): Promise<void> {
    return this.transactions.importInboxChallenge(content, owner, epoch, isCurrent, messageId)
  }

  persistPublishedShortCode(id: TrackId, shortCode: string): Promise<void> {
    return this.transactions.persistPublishedShortCode(id, shortCode)
  }

  reportIncomingTrackError(reason: IncomingTrackImportError): Promise<void> {
    return this.transactions.reportIncomingTrackError(reason)
  }

  // Earlier handlers take precedence; a handled command stops dispatch immediately.
  private readonly commandHandlers: readonly ((command: AppCommand) => boolean)[] = [
    command => this.editor.intercept(command),
    command => this.ranked.dispatch(command),
    command => this.garage.dispatch(command),
    command => this.cloud.dispatchQuests(command),
    command => this.cloud.dispatchCareer(command),
    command => this.dispatchMasteryRace(command),
    command => this.dispatchCup(command),
    command => this.nearbyFlow.dispatchLobby(command),
    command => this.trackFlow.dispatchTrackSharing(command),
    command => this.nearbyFlow.dispatchTrackTransfer(command),
    command => this.navigation.dispatchModeNavigation(command),
    command => this.race.dispatchRaceStart(command),
    command => this.race.dispatchRaceLifecycle(command),
    command => this.race.dispatchRaceRestart(command),
    command => this.editor.dispatchEditorUi(command),
    command => this.editor.dispatchEditorFlow(command),
    command => this.trackFlow.dispatchLibraryNavigation(command),
    command => this.trackFlow.dispatchLibraryMutation(command),
    command => this.navigation.dispatch(command),
  ]

  dispatch(command: AppCommand): void {
    if (this.destroyed || this.state.cupPublishing) return
    // Do not let a second edit or navigation race an active commit.
    const mayCloseMarket = command.type === 'close-overlay' && this.state.overlay.type === 'track-market'
    if (this.transactions.pending && !mayCloseMarket) return
    if (!this.cupPractice.dispatch(command)) this.commandHandlers.some(handle => handle(command))
  }

  private dispatchCup(command: AppCommand): boolean {
    switch (command.type) {
      case 'open-cup':
      case 'cup-navigate':
      case 'cup-refresh-weekly':
      case 'cup-add-track':
      case 'cup-load-curated':
      case 'cup-load-classic':
      case 'cup-remove-track':
      case 'cup-move-track':
      case 'start-cup':
      case 'prepare-weekly-cup':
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

  destroy(): void {
    this.destroyed = true
    this.ranked.cancel()
    this.driver.destroy()
    this.transactions.destroy()
    this.cupFlow.destroy()
    this.cupPractice.destroy()
    this.cloud.destroy()
    this.editor.discardPendingSave()
    this.events.clear()
    this.unsubscribeRace?.()
    this.unsubscribeRace = undefined
    this.nearbyFlow.destroy()
    this.dependencies.raceSession.destroy()
  }

  private creator(): { readonly id: string; readonly name: string } | undefined {
    const { creatorId, displayName } = this.state.preferences
    return creatorId && displayName ? { id: creatorId, name: displayName } : undefined
  }

  connectivityChanged(syncAllowed = true): void {
    if (this.destroyed) return
    if (syncAllowed && (this.dependencies.isOnline?.() ?? true)) this.identity.retryPlayerNameRegistration()
    this.update({ ...this.state,
      ...(!this.cloud.economyAvailable() && this.state.overlay.type === 'quests' ? { overlay: { type: 'none' as const } } : {}) })
    if (!(this.dependencies.isOnline?.() ?? true)) this.cloud.pauseAutomaticSync()
    else if (syncAllowed) this.cloud.queueAutomaticSync(false)
  }

  subscribeCloudSync(listener: () => void): Unsubscribe {
    return this.cloud.subscribeCloudSync(listener)
  }

  cloudSyncInfo(): CloudSyncInfo {
    return this.cloud.cloudSyncInfo()
  }

  syncStartupCloud(signal: AbortSignal, report: CloudSyncProgress): Promise<void> {
    return this.cloud.syncStartupCloud(signal, report)
  }

  setCloudForeground(active: boolean): void {
    this.cloud.setCloudForeground(active)
  }

  syncPersonalData(recoverMissing = false): Promise<string> {
    return this.cloud.syncPersonalData(recoverMissing)
  }

  requestStartupFollowup(reason: 'startup' | 'lifecycle' = 'startup'): void {
    this.identity.retryPlayerNameRegistration()
    if (reason === 'lifecycle') this.cloud.requestLifecycleFollowup()
    else this.cloud.queueAutomaticSync(true)
    this.identity.registerLocalPlayerName()
  }

  requestLifecycleFollowup(): void { this.requestStartupFollowup('lifecycle') }

  private createMasteryRecommendations(): MasteryRecommendations {
    return new MasteryRecommendations(this.dependencies.geometry, track => this.dependencies.raceSession.ghostSetups?.(track) ?? [])
  }

  private createDriverFlow(): DriverRaceFlow {
    const driver = new DriverRaceFlow(this.dependencies.cloudProgress, this.dependencies.geometry,
      this.dependencies.isOnline ?? (() => true), () => { if (!this.destroyed) this.update(this.state) })
    this.dependencies.raceSession.setStartGate?.(runId => driver.isStartPending(runId))
    return driver
  }

  private dispatchMasteryRace(command: AppCommand): boolean {
    if (command.type !== 'race-mastery-challenge') return false
    const { overlay, career, preferences, careerMastery } = this.state
    if (overlay.type !== 'career' || overlay.tab !== 'mastery' || career?.owner !== overlay.owner || career.readOnly) return true
    const challenge = careerMastery?.recommendations.find(entry => entry.track.id === command.trackId)
    if (challenge) this.trackFlow.selectSoloRaceTrack(challenge.track, { ...preferences, ...challenge.setup })
    return true
  }

  private attachMastery(state: AppSnapshot): AppSnapshot {
    const { overlay, career } = state
    const careerMastery = overlay.type === 'career' && overlay.tab === 'mastery' && career
      ? this.mastery.project(career.progress, state.tracks, state.preferences) : undefined
    return { ...state, careerMastery }
  }

  private update(state: AppSnapshot): void {
    const track = state.currentTrack
    const canonical = track?.inboxChallengeOrigin && (state.mode === 'editor' || (state.mode === 'home' && state.overlay.type === 'none'))
      ? this.dependencies.trackStore.find(track.id) : undefined
    const normalizedEditor = normalizeEditorPresentation(this.state, canonical ? { ...state, currentTrack: canonical } : state)
    const enteringHome = this.state.mode !== 'home' && normalizedEditor.mode === 'home'
    const leavingRace = this.state.mode === 'race' && normalizedEditor.mode !== 'race'
    const leavingLobby = this.state.overlay.type === 'nearby' && normalizedEditor.overlay.type !== 'nearby' && normalizedEditor.mode !== 'race'
    const restoredTrack = this.nearbyFlow.restoreNearbyTrack(normalizedEditor, leavingRace)
    const normalized = this.ranked.presentation(this.cloud.attachQuestPresentation({ ...restoredTrack,
      careerRun: this.driver.status() }))
    this.state = this.attachMastery(normalized)
    this.finishStateTransition(this.state, enteringHome, leavingRace, leavingLobby)
  }

  private finishStateTransition(state: AppSnapshot, enteringHome: boolean, leavingRace: boolean, leavingLobby: boolean): void {
    this.cloud.pauseIfIneligible()
    if (leavingRace) this.dependencies.raceSession.stop()
    if (leavingLobby || leavingRace) this.dependencies.nearby?.close()
    this.events.publish({ type: 'state-changed', snapshot: state })
    if (state.mode === 'home' && state.overlay.type === 'none' && this.dependencies.cloudProgress?.ensurePlayerName) {
      queueMicrotask(() => this.identity.registerLocalPlayerName())
    }
    this.cloud.scheduleFollowupAfterTransition(state, enteringHome, () => this.requestLifecycleFollowup())
  }
}

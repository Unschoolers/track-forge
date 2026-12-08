import type { RankedPublication } from '@/application/race/rankedRaceFlow'
import { RankedGameCoordinator } from '@/application/race/rankedGameCoordinator'
import { createPlayerBuilds } from '@/domain/race/playerStatAllocation'
import { CloudGameCoordinator } from '@/application/progression/cloudGameCoordinator'
import type { PersonalSync } from '@/application/progression/personalSync'
import type { CloudRewardQueue } from '@/application/progression/cloudRewardQueue'
import type { CloudActivityQueue } from '@/application/progression/cloudActivityQueue'
import { PlayerIdentityCoordinator } from '@/application/progression/playerIdentityCoordinator'
import type { CloudProgressPort, CloudSyncInfo, CloudSyncProgress } from '@/application/progression/cloudProgress'
import { NearbyGameCoordinator } from '@/application/multiplayer/nearbyGameCoordinator'
import type { NearbyRace } from '@/application/multiplayer/nearbyRace'
import { CupFlow } from '@/application/race/cupFlow'
import { RaceGameCoordinator } from '@/application/race/raceGameCoordinator'
import { retainRaceSetupReturn, restoreRaceSetup } from '@/application/race/trackSelectionPolicy'
import { OFFICIAL_COURSES } from '@/domain/track/officialCircuits'
import { DEFAULT_CUP_TRACK_IDS } from '@/application/race/circuitCup'
import type {
  CupStore,
  LastRaceStore,
  Preferences,
  PreferencesStore,
  ScoreStore,
  TrackStore,
} from '@/application/ports/storage'
import { createEditorState } from '@/domain/editor/editorState'
import { DEFAULT_TERRAIN_BRUSH_RADIUS } from '@/domain/config'
import { garageRematchAvailable, retuneRaceSetup } from '@/application/race/raceSetup'
import { TrackLibraryService } from '@/application/library/trackLibraryService'
import { TrackLibraryFlow } from '@/application/library/trackLibraryFlow'
import { TrackLibraryTransactions } from '@/application/library/trackLibraryTransactions'
import type { IncomingTrackImportError } from '@/application/library/incomingTrackImport'
import { asTrackId, type Track, type TrackId } from '@/domain/model'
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


export class AppController {
  private readonly events = new EventBus<AppEvent>()
  private readonly now: () => number
  private readonly library: TrackLibraryService
  private readonly trackFlow: TrackLibraryFlow
  private state: AppSnapshot
  private readonly cloud: CloudGameCoordinator
  private readonly identity: PlayerIdentityCoordinator
  private readonly nearbyFlow: NearbyGameCoordinator
  private readonly ranked: RankedGameCoordinator
  private readonly race: RaceGameCoordinator
  private readonly editor: EditorGameCoordinator
  private readonly cupFlow: CupFlow
  private readonly transactions: TrackLibraryTransactions
  private destroyed = false
  private unsubscribeRace: (() => void) | undefined

  constructor(private readonly dependencies: AppControllerDependencies) {
    this.now = dependencies.now ?? (() => Date.now())
    this.ranked = new RankedGameCoordinator({
      cloudProgress: dependencies.cloudProgress,
      raceSession: dependencies.raceSession,
      snapshot: () => this.state,
      update: state => this.update(state),
      isDestroyed: () => this.destroyed,
    })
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
    this.transactions = new TrackLibraryTransactions({
      library: this.library,
      trackStore: dependencies.trackStore,
      preferencesStore: dependencies.preferencesStore,
      geometry: dependencies.geometry,
      cloudProgress: dependencies.cloudProgress,
      snapshot: () => this.state,
      update: state => this.update(state),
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
      now: this.now,
      snapshot: () => this.state,
      update: state => this.update(state),
      isDestroyed: () => this.destroyed,
      librarySnapshot: () => this.trackFlow.librarySnapshot(),
    })
    this.editor = new EditorGameCoordinator({
      trackStore: dependencies.trackStore,
      geometry: dependencies.geometry,
      library: this.library,
      hasCloud: Boolean(dependencies.cloudProgress),
      now: this.now,
      snapshot: () => this.state,
      update: state => this.update(state),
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
      library: this.library,
      transactions: this.transactions,
      editor: this.editor,
      cupFlow: () => this.cupFlow,
      nearbyFlow: () => this.nearbyFlow,
      nearby: dependencies.nearby,
      preferencesStore: dependencies.preferencesStore,
      trackStore: dependencies.trackStore,
      scoreStore: dependencies.scoreStore,
      geometry: dependencies.geometry,
      snapshot: () => this.state,
      update: state => this.update(state),
      now: this.now,
      creator: () => this.creator(),
    })
    this.identity = new PlayerIdentityCoordinator({
      cloudProgress: dependencies.cloudProgress,
      preferencesStore: dependencies.preferencesStore,
      nearby: dependencies.nearby,
      library: this.library,
      createCreatorId: dependencies.createCreatorId,
      isOnline: dependencies.isOnline,
      snapshot: () => this.state,
      update: state => this.update(state),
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
      lastRaceStore: dependencies.lastRaceStore,
      trackStore: dependencies.trackStore,
      geometry: dependencies.geometry,
      ranked: this.ranked,
      cloud: this.cloud,
      cupFlow: () => this.cupFlow,
      nearbyActive: () => this.nearbyFlow.activeRace,
      recordNearbyQuestWin: () => this.nearbyFlow.recordNearbyQuestWin(),
      snapshot: () => this.state,
      update: state => this.update(state),
      now: this.now,
      scoresForTracks: tracks => this.trackFlow.scoresForTracks(tracks),
      librarySnapshot: () => this.trackFlow.librarySnapshot(),
    })
    const tracks = this.library.list()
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
      snapshot: () => this.state,
      update: (state) => this.update(state),
      tracks: () => this.library.list(),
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
    this.nearbyFlow = new NearbyGameCoordinator({
      nearby: dependencies.nearby,
      raceSession: dependencies.raceSession,
      library: this.library,
      trackStore: dependencies.trackStore,
      hasCloud: Boolean(dependencies.cloudProgress),
      snapshot: () => this.state,
      update: state => this.update(state),
      dispatch: command => this.dispatch(command),
      librarySnapshot: () => this.trackFlow.librarySnapshot(),
      persist: (result, complete) => this.transactions.completePersistence(result, complete),
      discardPendingEditorSave: () => this.editor.discardPendingSave(),
      economyAvailable: () => this.cloud.economyAvailable(),
      recordQuestActivity: event => this.cloud.recordQuestActivity(event),
    })
    this.nearbyFlow.connect()
    this.unsubscribeRace = dependencies.raceSession.subscribe(snapshot => this.race.handleRaceSnapshot(snapshot))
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

  importMarketplaceTrack(content: string, owner: string, epoch: number | undefined, isCurrent: () => boolean, shortCode?: string, intent?: 'race', publication?: RankedPublication): Promise<void> {
    return this.transactions.importMarketplaceTrack(content, owner, epoch, isCurrent, shortCode, intent, publication)
  }

  importInboxChallenge(content: string, owner: string, epoch: number | undefined, isCurrent: () => boolean): Promise<void> {
    return this.transactions.importInboxChallenge(content, owner, epoch, isCurrent)
  }

  persistPublishedShortCode(id: TrackId, shortCode: string): Promise<void> {
    return this.transactions.persistPublishedShortCode(id, shortCode)
  }

  reportIncomingTrackError(reason: IncomingTrackImportError): Promise<void> {
    return this.transactions.reportIncomingTrackError(reason)
  }

    dispatch(command: AppCommand): void {
    // Do not allow another edit, navigation or share response to race a commit.
    const closeMarketDuringCommit = this.transactions.pending && command.type === 'close-overlay' && this.state.overlay.type === 'track-market'
    if ((this.transactions.pending && !closeMarketDuringCommit) || this.destroyed || this.state.cupPublishing) return
    if (this.editor.intercept(command)) return
    if (this.ranked.dispatch(command)) return
    if (this.dispatchGarage(command) || this.cloud.dispatchQuests(command) || this.dispatchCup(command) ||
        this.nearbyFlow.dispatchLobby(command) || this.trackFlow.dispatchTrackSharing(command) || this.nearbyFlow.dispatchTrackTransfer(command) ||
        this.dispatchModeNavigation(command) || this.race.dispatchRaceStart(command) || this.race.dispatchRaceLifecycle(command) || this.race.dispatchRaceRestart(command) ||
        this.editor.dispatchEditorUi(command) || this.editor.dispatchEditorFlow(command) ||
        this.trackFlow.dispatchLibraryNavigation(command) || this.trackFlow.dispatchLibraryMutation(command) || this.dispatchNavigation(command)) return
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
          this.cloud.refreshCloudGameplay()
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
        if (this.state.overlay.type === 'garage' && this.cloud.economyAvailable()) {
          this.cloud.runCloudMutation(async cloud => { await cloud.paint(command.car, command.paint) })
        }
        break
case 'open-racer-cards':
        if (this.state.mode === 'home' && this.state.overlay.type === 'cup') {
          this.update({ ...this.state, overlay: { type: 'garage', returnTo: 'cup', showCards: true }, notice: null })
          this.cloud.runCloudMutation(async cloud => {
            if (!cloud.snapshot()?.progress) return
            await cloud.reconcileRewards?.()
            await cloud.refresh(undefined, false)
          }, true)
        }
        break
case 'racer-card-revealed':
        this.cloud.runCloudMutation(async cloud => { await cloud.acknowledgeRacerCard?.(command.week) })
        return true
case 'select-cloud-outfit':
        if (this.state.overlay.type === 'garage' && this.cloud.economyAvailable()) {
          this.cloud.runCloudMutation(async cloud => { await cloud.equipOutfit(command.car, command.outfitId, command.revealWeek) })
        }
        break
      default:
        return false
    }
    return true
  }

  private openResultsGarage(): void {
    if (this.state.mode !== 'race' || this.state.overlay.type !== 'results' || this.state.cup || this.nearbyFlow.activeRace) return
    const race = this.dependencies.raceSession.snapshot()
    if (!garageRematchAvailable(race) || !race.setup) return
    this.update({ ...this.state, overlay: { type: 'garage', returnTo: 'results', car: race.setup.car }, notice: null })
    this.cloud.refreshCloudGameplay()
  }

  private startGarageRematch(preferences: Preferences): void {
    const race = this.dependencies.raceSession.snapshot()
    if (!race.track || !race.setup) {
      this.update({ ...this.state, preferences, notice: 'The previous race is no longer available.' })
      return
    }
    this.dependencies.raceSession.start(race.track, retuneRaceSetup(race.setup, preferences))
    this.race.rememberRace()
    this.update({ ...this.state, preferences, paused: false, newTimeMedal: null, overlay: { type: 'none' }, notice: null })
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

    private dispatchModeNavigation(command: AppCommand): boolean {
    switch (command.type) {
      case 'go-home':
        this.update({
          ...this.state,
          mode: 'home',
          raceAgainTrackName: this.race.resolveLastRace()?.track.name,
          currentTrack: this.state.cup ? this.cupFlow.previousTrack : this.state.currentTrack,
          cup: null,
          paused: false,
          overlay: { type: 'none' },
          notice: null,
        })
        break
case 'open-editor':
        this.trackFlow.openEditor()
        break
case 'race-current-track':
        if (this.state.mode === 'editor' && this.state.currentTrack) {
          // Resolve the ID now, after any Save As, not before the save dialog.
          this.trackFlow.selectTrackForRace(this.state.currentTrack.id)
        }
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
          this.cloud.refreshCloudGameplay()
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
              this.identity.setPlayerName(command.name)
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
    this.ranked.cancel()
    this.transactions.destroy()
    this.cupFlow.destroy()
    this.cloud.destroy()
    this.editor.discardPendingSave()
    this.events.clear()
    this.unsubscribeRace?.()
    this.unsubscribeRace = undefined
    this.nearbyFlow.destroy()
    this.dependencies.raceSession.destroy()
  }

  private closeOverlay(): void {
    const overlay = this.state.overlay
    if (this.closePrimaryOverlay(overlay) || this.nearbyFlow.closeNearbyOverlay(overlay) ||
      this.closeCupOverlay(overlay) || this.closeNameAndPauseOverlay(overlay) ||
      this.closeTrackLibraryOverlay(overlay) || this.closeRaceSetupAndOptions(overlay)) return
    this.update({ ...this.state, overlay: { type: 'none' }, notice: null })
  }

  private closePrimaryOverlay(overlay: AppSnapshot['overlay']): boolean {
    if (overlay.type === 'garage') {
      const next = overlay.returnTo === 'results' ? { type: 'results' as const } : overlay.returnTo === 'race-setup' ? restoreRaceSetup(overlay) : overlay.returnTo === 'cup' ? { type: 'cup' as const, view: 'weekly' as const } : { type: 'none' as const }
      this.update({ ...this.state, overlay: next, notice: null })
      return true
    }
    if (overlay.type === 'editor-exit') {
      this.editor.cancelExit()
      return true
    }
    if (overlay.type === 'track-market') {
      const next: AppSnapshot['overlay'] = overlay.returnTo === 'race-library' ? { type: 'track-library', purpose: 'race' }
        : overlay.returnTo === 'home' ? { type: 'none' } : { type: 'nearby' }
      this.update({ ...this.state, ...this.trackFlow.librarySnapshot(), overlay: next, notice: null })
      return true
    }
    if (overlay.type === 'track-publication') {
      const track = this.library.select(overlay.track.id)
      this.update({ ...this.state, ...this.trackFlow.librarySnapshot(),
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
    if (overlay.type === 'pause' && this.nearbyFlow.activeRace) {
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
    this.cloud.clearError()
    const next = overlay.returnTo === 'race-setup' ? restoreRaceSetup(overlay) : overlay.returnTo === 'race' ? { type: 'pause' as const } : overlay.returnTo === 'editor' ? { type: 'editor-menu' as const } : { type: 'none' as const }
    this.update({ ...this.state, ...(this.state.mode === 'home' && this.dependencies.personalSync ? this.trackFlow.librarySnapshot() : {}), overlay: next, notice: null })
    return true
  }

  private creator(): { readonly id: string; readonly name: string } | undefined {
    const { creatorId, displayName } = this.state.preferences
    return creatorId && displayName ? { id: creatorId, name: displayName } : undefined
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

  requestStartupFollowup(): void {
    this.identity.retryPlayerNameRegistration()
    this.cloud.queueAutomaticSync(true)
    this.identity.registerLocalPlayerName()
  }

  private update(state: AppSnapshot): void {
    const normalizedEditor = normalizeEditorPresentation(this.state, state)
    const enteringHome = this.state.mode !== 'home' && normalizedEditor.mode === 'home'
    const leavingRace = this.state.mode === 'race' && normalizedEditor.mode !== 'race'
    const leavingLobby = this.state.overlay.type === 'nearby' && normalizedEditor.overlay.type !== 'nearby' && normalizedEditor.mode !== 'race'
    const restoredTrack = this.nearbyFlow.restoreNearbyTrack(normalizedEditor, leavingRace)
    const normalized = this.ranked.presentation(this.cloud.attachQuestPresentation(restoredTrack))
    this.state = normalized
    this.finishStateTransition(normalized, enteringHome, leavingRace, leavingLobby)
  }

  private finishStateTransition(state: AppSnapshot, enteringHome: boolean, leavingRace: boolean, leavingLobby: boolean): void {
    this.cloud.pauseIfIneligible()
    if (leavingRace) this.dependencies.raceSession.stop()
    if (leavingLobby || leavingRace) this.dependencies.nearby?.close()
    this.events.publish({ type: 'state-changed', snapshot: state })
    if (state.mode === 'home' && state.overlay.type === 'none' && this.dependencies.cloudProgress?.ensurePlayerName) {
      queueMicrotask(() => this.identity.registerLocalPlayerName())
    }
    this.cloud.scheduleFollowupAfterTransition(state, enteringHome, () => this.requestStartupFollowup())
  }

}

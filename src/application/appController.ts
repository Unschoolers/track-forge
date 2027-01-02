import { isNearbyRoomOverlay } from './multiplayer/nearbyGaragePolicy'
import { arcadeVerificationPending } from '@/application/playground/arcadeVerification'
import { MasteryRecommendations } from '@/application/progression/masteryRecommendations'
import { DriverRaceFlow } from '@/application/progression/driverRaceFlow'
import { RankedGameCoordinator } from '@/application/race/rankedGameCoordinator'
import type { GarageFlow } from '@/application/race/garageFlow'
import type { CloudGameCoordinator } from '@/application/progression/cloudGameCoordinator'
import type { PlayerIdentityCoordinator } from '@/application/progression/playerIdentityCoordinator'
import type { CloudSyncInfo, CloudSyncProgress } from '@/application/progression/cloudProgress'
import type { NearbyGameCoordinator } from '@/application/multiplayer/nearbyGameCoordinator'
import type { OfficialCupFlow } from '@/application/race/officialCupFlow'
import type { CupPracticeFlow } from '@/application/race/cupPracticeFlow'
import type { CupTrainingFlow } from '@/application/race/cupTrainingFlow'
import type { CupFlow } from '@/application/race/cupFlow'
import type { RaceGameCoordinator } from '@/application/race/raceGameCoordinator'
import type { AppNavigation } from '@/application/appNavigation'
import type { TrackLibraryFlow } from '@/application/library/trackLibraryFlow'
import type { TrackLibraryTransactions, MarketplaceImportRequest } from '@/application/library/trackLibraryTransactions'
import type { IncomingTrackImportError } from '@/application/library/incomingTrackImport'
import type { TrackId } from '@/domain/model'
import { EventBus, type Unsubscribe } from '@/application/eventBus'
import type {
  AppCommand,
  AppEvent,
  AppSnapshot,
} from '@/application/appState'
import type { EditorGameCoordinator } from '@/application/editor/editorGameCoordinator'
import { normalizeEditorPresentation } from '@/application/editor/editorCommandProjection'

import type { AppControllerDependencies } from './appControllerDependencies'
import { createLibraryCoordinators, createPlayerCoordinators, createInitialAppState, createSessionCoordinators, type ControllerWiring } from './appControllerComposition'
export type { AppControllerDependencies } from './appControllerDependencies'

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
  private readonly cupTraining: CupTrainingFlow
  private readonly officialCup: OfficialCupFlow
  private readonly transactions: TrackLibraryTransactions
  private destroyed = false
  private careerOwner: string | undefined
  private careerEpoch: number | undefined
  private unsubscribeRace: (() => void) | undefined
  private unsubscribeRehearsal: (() => void) | undefined
  private rehearsalScope: string | undefined

  constructor(private readonly dependencies: AppControllerDependencies) {
    const now = dependencies.now ?? (() => Date.now())
    const stateAccess = {
      snapshot: () => this.state,
      update: (state: AppSnapshot) => this.update(state),
    }
    this.driver = this.createDriverFlow()
    this.mastery = this.createMasteryRecommendations()
    this.ranked = new RankedGameCoordinator({
      ...(dependencies.rankedProofStore ? { recovery: {
        store: dependencies.rankedProofStore, online: dependencies.isOnline ?? (() => true),
      } } : {}),
      cloudProgress: dependencies.cloudProgress,
      raceSession: dependencies.raceSession,
      ...stateAccess,
      isDestroyed: () => this.destroyed,
    })
    const wiring: ControllerWiring = {
      now, stateAccess,
      isDestroyed: () => this.destroyed,
      subscribe: listener => this.subscribe(listener),
      dispatch: command => this.dispatch(command),
      creator: () => this.creator(),
      publishPreview: state => {
        this.state = state
        this.events.publish({ type: 'state-changed', snapshot: state })
      },
      cupFlow: () => this.cupFlow,
      nearbyFlow: () => this.nearbyFlow,
      selectDrift: track => this.race.selectDrift(track),
    }
    const library = createLibraryCoordinators(dependencies, wiring, this.ranked)
    this.transactions = library.transactions
    this.cloud = library.cloud
    this.editor = library.editor
    this.trackFlow = library.trackFlow
    const player = createPlayerCoordinators(dependencies, wiring, library, this.ranked)
    this.identity = player.identity
    this.race = player.race
    this.garage = player.garage
    this.state = createInitialAppState(dependencies, library, player)
    const session = createSessionCoordinators(dependencies, wiring, library, player)
    this.cupFlow = session.cupFlow
    this.cupPractice = session.cupPractice
    this.cupTraining = session.cupTraining
    this.officialCup = session.officialCup
    this.nearbyFlow = session.nearbyFlow
    this.navigation = session.navigation
    this.nearbyFlow.connect()
    this.rehearsalScope = dependencies.cloudProgress?.rehearsalKey?.()
    this.unsubscribeRehearsal = dependencies.cloudProgress?.subscribeRehearsal?.(() => {
      queueMicrotask(() => this.refreshRehearsalPresentation())
    })
    this.unsubscribeRace = dependencies.raceSession.subscribe(snapshot => {
      if (this.race.observeEditorTestDrive(snapshot) || this.cupTraining.observe(snapshot) || this.race.observeShopTrial(snapshot)) return
      this.driver.observe(snapshot)
      if (!this.officialCup.observe(snapshot) && !this.cupPractice.observe(snapshot)) this.race.handleRaceSnapshot(snapshot)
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

  driftProof(track: import('@/domain/model').Track) {
    const owner = this.dependencies.cloudProgress?.snapshot()?.userId
    if (!track.drift || !owner || this.dependencies.trackStore.isLegacyDrift?.(track.id)) return
    try {
      return this.dependencies.driftProofs?.load(owner, track)
    } catch {
      // Unreadable evidence never authorizes publication. The owner can record another run.
      return undefined
    }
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
    command => this.cupTraining.dispatchEntry(command),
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

  canNavigateNotification(): boolean {
    return !this.destroyed && !this.state.cupPublishing && !this.transactions.pending && !arcadeVerificationPending(this.state.overlay)
  }

  private blocksSplitDraft(command: AppCommand): boolean {
    if (this.state.mode !== 'editor' || !this.state.editorUi.splitStatus?.draft) return false
    if (command.type === 'editor') return command.command.type !== 'add-split'
    return ['set-editor-tool', 'go-home', 'open-editor-menu', 'open-track-library', 'open-track-share',
      'race-current-track', 'test-drive-editor', 'start-race', 'save-current-track', 'save-as-track', 'save-new-track'].includes(command.type)
  }

  private blockedBySession(command: AppCommand): boolean {
    if (arcadeVerificationPending(this.state.overlay)) return true
    const mayCloseMarket = command.type === 'close-overlay' && this.state.overlay.type === 'track-market'
    if (this.transactions.pending && !mayCloseMarket) return true
    // Stale test drive controls must not start a regular race or share a challenge.
    return this.state.mode === 'race' && ['open-track-share', 'start-race', 'race-again'].includes(command.type) &&
      Boolean(this.dependencies.raceSession.snapshot()?.setup?.skinTrial)
  }

  dispatch(command: AppCommand): void {
    if (this.destroyed || this.state.cupPublishing) return
    if (this.blocksSplitDraft(command)) {
      this.update({ ...this.state, notice: 'Snap the second road back onto the track or tap Cancel first.' })
      return
    }
    if (this.blockedBySession(command)) return
    if (this.cupTraining.intercept(command) || this.race.dispatchArcade(command) || this.race.dispatchEditorTestDrive(command) || this.race.dispatchShopTrial(command)) return
    if (!this.officialCup.dispatch(command) && !this.cupPractice.dispatch(command)) this.commandHandlers.some(handle => handle(command))
  }

  selectSeasonBackground(backgroundId: string | null): Promise<void> {
    if (this.destroyed || this.state.cupPublishing || this.transactions.pending) return Promise.reject(new Error('Background selection is unavailable.'))
    return this.cloud.selectSeasonBackground(backgroundId)
  }

  async testDriveShop(command: Extract<AppCommand, { type: 'test-drive-shop' }>, signal: AbortSignal): Promise<void> {
    if (this.destroyed || this.state.cupPublishing || this.transactions.pending) return
    await this.race.requestShopTrial(command, signal)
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
    this.unsubscribeRehearsal?.()
    this.ranked.destroy()
    this.driver.destroy()
    this.race.soloDrift.destroy()
    this.transactions.destroy()
    this.cupFlow.destroy()
    this.cupPractice.destroy()
    this.cupTraining.destroy()
    this.officialCup.destroy()
    this.cloud.destroy()
    this.editor.discardPendingSave()
    this.events.clear()
    this.unsubscribeRace?.()
    this.unsubscribeRace = undefined
    this.nearbyFlow.destroy()
    if (this.state.shopTrial) this.dependencies.raceSession.stop()
    this.dependencies.raceSession.destroy()
  }

  private creator(): { readonly id: string; readonly name: string } | undefined {
    const { creatorId, displayName } = this.state.preferences
    return creatorId && displayName ? { id: creatorId, name: displayName } : undefined
  }

  connectivityChanged(syncAllowed = true): void {
    if (this.destroyed) return
    if (syncAllowed && (this.dependencies.isOnline?.() ?? true)) {
      this.identity.retryPlayerNameRegistration()
      this.retryCareerFinish()
    }
    this.update({ ...this.state,
      ...(!this.cloud.economyAvailable() && this.state.overlay.type === 'quests' ? { overlay: { type: 'none' as const } } : {}) })
    if (!(this.dependencies.isOnline?.() ?? true)) this.cloud.pauseAutomaticSync()
    else if (syncAllowed) this.cloud.queueAutomaticSync(false)
  }

  subscribeCloudSync(listener: () => void): Unsubscribe {
    return this.cloud.subscribeCloudSync(listener)
  }

  cloudSyncInfo(): CloudSyncInfo {
    return { ...this.cloud.cloudSyncInfo(), careerRaceDiagnostics: this.driver.diagnostics() }
  }

  preloadWeeklyCup(): void { if (!this.destroyed) this.cupFlow.preloadWeeklyMenu() }

  syncStartupCloud(signal: AbortSignal, report: CloudSyncProgress): Promise<void> {
    return this.cloud.syncStartupCloud(signal, report).finally(() => this.retryCareerFinish())
  }

  setCloudForeground(active: boolean): void {
    this.cloud.setCloudForeground(active)
    if (active) this.retryCareerFinish()
  }

  syncPersonalData(recoverMissing = false): Promise<string> {
    return this.cloud.syncPersonalData(recoverMissing).finally(() => this.retryCareerFinish())
  }

  requestStartupFollowup(reason: 'startup' | 'lifecycle' = 'startup'): void {
    this.identity.retryPlayerNameRegistration()
    this.retryCareerFinish()
    if (reason === 'lifecycle') this.cloud.requestLifecycleFollowup()
    else this.cloud.queueAutomaticSync(true)
    this.identity.registerLocalPlayerName()
  }

  requestLifecycleFollowup(): void { this.requestStartupFollowup('lifecycle') }

  retryCareerFinish(): void {
    this.driver.retryPending()
    this.race.soloDrift.retryPending()
    this.ranked.retryPending()
  }

  private createMasteryRecommendations(): MasteryRecommendations {
    return new MasteryRecommendations(this.dependencies.geometry, track => this.dependencies.raceSession.ghostSetups?.(track) ?? [])
  }

  private createDriverFlow(): DriverRaceFlow {
    const driver = new DriverRaceFlow(this.dependencies.cloudProgress, this.dependencies.geometry,
      this.dependencies.isOnline ?? (() => true), () => { if (!this.destroyed) this.update(this.state) }, this.dependencies.careerDiagnosticStorage)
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

  private refreshRehearsalPresentation(): void {
    if (this.destroyed) return
    const scope = this.dependencies.cloudProgress?.rehearsalKey?.()
    const ended = this.rehearsalScope !== undefined && this.rehearsalScope !== scope
    this.rehearsalScope = scope
    if (ended && this.state.mode === 'race') {
      this.officialCup.destroy()
      this.update({ ...this.state, mode: 'home', paused: false, overlay: { type: 'none' },
        cupPractice: undefined, notice: 'Rehearsal ended.' })
      return
    }
    this.update(this.state)
  }

  private update(next: AppSnapshot): void {
    const training = this.dependencies.raceSession.snapshot()?.setup?.cupTraining === true
    const state = this.cupTraining.interrupt(this.race.interruptShopTrial(this.race.interruptArcade(this.race.interruptEditorTestDrive(next))))
    const normalizedEditor = this.editorPresentation(state)
    const practice = this.isTransientPractice(training)
    const enteringHome = this.state.mode !== 'home' && normalizedEditor.mode === 'home' && !practice
    const leavingRace = this.state.mode === 'race' && normalizedEditor.mode !== 'race'
    const leavingLobby = isNearbyRoomOverlay(this.state.overlay) && !isNearbyRoomOverlay(normalizedEditor.overlay) && normalizedEditor.mode !== 'race'
    const closingNearby = leavingLobby || (leavingRace && !practice)
    const restoredTrack = this.nearbyFlow.restoreNearbyTrack(normalizedEditor, leavingRace)
    const normalized = this.ranked.presentation(this.cloud.attachQuestPresentation({ ...restoredTrack,
      careerRun: this.driver.status() }))
    this.state = this.attachMastery(this.cupFlow.projectMenu(normalized))
    this.retryCareerOnTransition(enteringHome)
    this.finishStateTransition(this.state, enteringHome, leavingRace, closingNearby)
  }

  private isTransientPractice(training: boolean): boolean {
    return Boolean(this.state.shopTrial || this.state.previewOrigin || this.state.arcade || training)
  }

  private editorPresentation(state: AppSnapshot): AppSnapshot {
    if (state.previewOrigin || this.state.previewOrigin) return state
    const track = state.currentTrack
    const canonical = track?.inboxChallengeOrigin && (state.mode === 'editor' || (state.mode === 'home' && state.overlay.type === 'none'))
      ? this.dependencies.trackStore.find(track.id) : undefined
    return normalizeEditorPresentation(this.state, canonical ? { ...state, currentTrack: canonical } : state)
  }

  private retryCareerOnTransition(enteringHome: boolean): void {
    const owner = this.dependencies.cloudProgress?.snapshot()?.userId
    const epoch = this.dependencies.cloudProgress?.accountEpoch?.()
    if (owner === this.careerOwner && epoch === this.careerEpoch && !enteringHome) return
    this.careerOwner = owner
    this.careerEpoch = epoch
    queueMicrotask(() => { if (!this.destroyed) this.retryCareerFinish() })
  }

  private finishStateTransition(state: AppSnapshot, enteringHome: boolean, leavingRace: boolean, closingNearby: boolean): void {
    this.cloud.pauseIfIneligible()
    if (leavingRace) this.dependencies.raceSession.stop()
    if (closingNearby) this.dependencies.nearby?.close()
    this.events.publish({ type: 'state-changed', snapshot: state })
    if (state.mode === 'home' && state.overlay.type === 'none' && this.dependencies.cloudProgress?.ensurePlayerName) {
      queueMicrotask(() => this.identity.registerLocalPlayerName())
    }
    this.cloud.scheduleFollowupAfterTransition(state, enteringHome, () => this.requestLifecycleFollowup())
  }
}

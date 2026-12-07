import { normalizeAvatarPlacements } from '@/application/avatarPlacement'
import type { RankedPublication } from '@/application/race/rankedRaceFlow'
import { COMMUNITY_POLICY } from '@/domain/community/publicContentPolicy'
import type { CloudProgressPort, CloudSyncInfo } from '@/application/progression/cloudProgress'
import { createGarageModal, refreshGarageModal } from '@/ui/modals/garageModal'
import { createPaintRewardReveal } from '@/ui/components/paintRewardReveal'
import { createRacerReveal } from '@/ui/components/racerReveal'
import type { PaintReward } from '@/domain/progression/carPaint'
import type { QuestClaim } from '@/domain/progression/quests'
import type { NearbyRace } from '@/application/multiplayer/nearbyRace'
import type { NearbyConnectionModes } from '@/infrastructure/multiplayer/selectNearbyConnection'
import { captureNearbyLobbyViewState, createNearbyLeaveConfirmation, createNearbyRaceMenu, createNearbyRaceModal, createNearbyRaceResults, restoreNearbyLobbyDiagnostics, restoreNearbyLobbyScroll, type NearbyLobbyViewState } from '@/ui/modals/nearbyRaceModal'
import { exportTrack, saveJsonFile, shareTrack } from '@/infrastructure/export/trackExport'
import { raceDiagnosticsFilename } from '@/infrastructure/export/raceExportName'
import { formatRaceTime } from '@/ui/format'
import type { CarId, CreatorGhostChallenge, DifficultyId, LightingMode, Track, TrackId } from '@/domain/model'
import { CAR_SPECS } from '@/domain/config'
import type { TrackGeometry } from '@/domain/track/trackGeometry'
import type {
  AppCommand,
  AppSnapshot,
} from '@/application/appState'
import type { Unsubscribe } from '@/application/eventBus'
import type { AudioVolumeSetting } from '@/application/audioVolume'
import type { UpdateInfo, UpdateProvider } from '@/application/updates/updateProvider'
import type { UiHost } from '@/app/createApplication'
import { createEditorChrome } from '@/ui/screens/editorChrome'
import { createEditorDiagnosticsMemo } from '@/ui/editor/editorFrameControls'
import { isSceneryRotationPreviewOnly } from '@/application/editor/sceneryRotationPreview'
import { deferEditorDragChrome } from '@/ui/editor/editorDragRendering'
import { createAccountWelcomeModal } from '@/ui/modals/accountWelcomeModal'
import { createQuestsModal } from '@/ui/modals/questsModal'
import { createHomeScreen, updateInboxShortcut } from '@/ui/screens/homeScreen'
import { createInboxModal } from '@/ui/modals/inboxModal'
import { createTrackChallengeSender } from '@/ui/components/trackChallengeSender'
import { createFriendsModal } from '@/ui/modals/friendsModal'
import { InboxIndicator } from '@/ui/components/inboxIndicator'
import type { InboxAction } from '@/domain/progression/inbox'
import { createRaceHud } from '@/ui/screens/raceHud'
import { RaceFlyoverLifecycle } from '@/ui/components/raceFlyover'
import { DialogController } from '@/ui/dialogController'
import { attachMenuGlass } from '@/ui/menu/menuGlass'
import { attachGlassTouch } from '@/ui/menu/glassTouch'
import { attachEditorGlass } from '@/ui/menu/editorGlass'
import { createCupModal, nextCupPresentationBoundary } from '@/ui/modals/cupModal'
import { attachWeeklyCupHeroRank, createCupLeaderboardPanel } from '@/ui/components/cupLeaderboardPanel'
import { completedCupSubmission, cupRoundCount, cupPublicationKey, cupPublicationOwner, cupPublicationOpen, pendingCupPublications } from '@/application/race/circuitCup'
import { createEditorMenuModal } from '@/ui/modals/editorMenuModal'
import { createModalFrame } from '@/ui/modals/modalFrame'
import { createTrackMarketModal, createTrackPublicationModal } from '@/ui/modals/trackMarketModal'
import { validateTrack } from '@/domain/track/trackValidation'
import { button, createUiSurface, element } from '@/ui/dom'
import { createEditorExitModal } from '@/ui/modals/editorExitModal'
import { createAppExitModal } from '@/ui/modals/appExitModal'
import { createNameModal } from '@/ui/modals/nameModal'
import { createPlayerNameModal } from '@/ui/modals/playerNameModal'
import { createOptionsModal } from '@/ui/modals/optionsModal'
import { createPauseModal } from '@/ui/modals/pauseModal'
import { createRaceSetupModal } from '@/ui/modals/raceSetupModal'
import { captureTrackLibraryViewState, createTrackLibraryModal, restoreTrackLibraryViewState, type TrackLibraryViewState } from '@/ui/modals/trackLibraryModal'
import { isSeededTrack } from '@/domain/track/trackCreator'
import { isSharedTrack } from '@/domain/track/trackAccess'
import { createQuestToast, createToast } from '@/ui/toast'
import type { RaceSessionPort } from '@/application/race/raceSession'
import { garageRematchAvailable } from '@/application/race/raceSetup'
import type { RaceControlsPort } from '@/application/ports/input'
import { createResultsModal, createCupFinalModal } from '@/ui/modals/resultsModal'
import { updateStandings } from '@/ui/components/scoreboard'
import { VictoryCelebration, type PlayVictoryFireworks } from '@/ui/components/victoryCelebration'
import type { FeedbackPort } from '@/application/ports/feedback'
import type { TrackGeometryService } from '@/domain/track/trackGeometryService'

export interface UiControllerPort {
  snapshot(): AppSnapshot
  dispatch(command: AppCommand): void
  importMarketplaceTrack?(content: string, owner: string, epoch: number | undefined, isCurrent: () => boolean, shortCode?: string, intent?: 'race', publication?: RankedPublication): Promise<void>
  importInboxChallenge?(content: string, owner: string, epoch: number | undefined, isCurrent: () => boolean): Promise<void>
  persistPublishedShortCode?(id: TrackId, shortCode: string): Promise<void>
  subscribe(listener: (snapshot: AppSnapshot) => void): Unsubscribe
}

export interface UiRuntime {
  readonly cloudProgress?: CloudProgressPort
  readonly syncDevice?: (recoverMissing?: boolean) => Promise<string>
  readonly cloudSyncInfo?: () => CloudSyncInfo
  readonly subscribeCloudSync?: (listener: () => void) => () => void
  readonly disableDeviceSync?: () => void
  readonly enableDeviceSync?: (owner: string) => void
  readonly exitApp?: () => Promise<void>
  readonly nearby?: NearbyRace | undefined
  readonly nearbyConnections?: NearbyConnectionModes
  readonly playVictoryFireworks?: PlayVictoryFireworks
  readonly raceSession: RaceSessionPort
  readonly frameDiagnostics?: () => unknown
  readonly raceControls: RaceControlsPort
  readonly feedback: FeedbackPort
  readonly geometry: TrackGeometryService
  readonly prepareRace?: (track: Track, geometry: TrackGeometry, lighting: LightingMode, snow?: boolean) => () => void
  readonly previewAudioVolume?: (setting: AudioVolumeSetting, volume: number) => void
  readonly updateProvider?: UpdateProvider
}

export class DomUiHost implements UiHost {
  private readonly inboxIndicator: InboxIndicator
  private unsubscribe: Unsubscribe | undefined
  private screenCleanup: (() => void) | undefined
  private overlayCleanup: (() => void) | undefined
  private readonly victoryCelebration = new VictoryCelebration()
  private victoryCleanup: (() => void) | undefined
  private materialCleanup: (() => void) | undefined
  private touchCleanup: (() => void) | undefined
  private paintReceipt: readonly PaintReward[] | undefined
  private racePreparation: { track: Track; lighting: LightingMode; snow: boolean; cancel: () => void } | undefined
  private readonly flyover = new RaceFlyoverLifecycle()
  private mounted = false
  private previousSnapshot: AppSnapshot | undefined
  private readonly dialogs = new DialogController()
  private readonly editorDiagnosticsMemo = createEditorDiagnosticsMemo()
  private availableUpdate: UpdateInfo | null = null
  private updateCheckPending = false
  private lastUpdateCheckAt = Number.NEGATIVE_INFINITY
  private updateCheckGeneration = 0
  private previousOverlayType: AppSnapshot['overlay']['type'] = 'none'
  private marketAccount: string | undefined
  private marketEpoch: number | undefined
  private marketBackupsAllowed: boolean | undefined
  private marketMode: AppSnapshot['mode'] | undefined
  private trackLibraryViewState: TrackLibraryViewState | undefined
  private nearbyLobbyViewState: NearbyLobbyViewState | undefined
  private readonly noticeTimers = new Set<ReturnType<typeof setTimeout>>()
  private noticeGeneration = 0
  private readonly toastStack = element('div', 'toast-stack')
  private stateToast: HTMLElement | undefined
  private questToast: HTMLElement | undefined
  private questToastTimer: ReturnType<typeof setTimeout> | undefined

  constructor(
    private readonly root: HTMLElement,
    private readonly controller: UiControllerPort,
    private readonly runtime: UiRuntime,
  ) {
    this.inboxIndicator = new InboxIndicator(runtime.cloudProgress, count => {
      const shortcut = this.root.querySelector<HTMLElement>('[data-inbox-shortcut]')
      if (shortcut) updateInboxShortcut(shortcut, count)
    })
  }

  mount(): void {
    if (this.unsubscribe) return
    this.touchCleanup = attachGlassTouch(this.root)
    this.root.addEventListener('pointerdown', this.onIntent)
    this.root.addEventListener('click', this.onClickFeedback)
    this.mounted = true
    this.inboxIndicator.mount()
    this.render(this.controller.snapshot())
    this.unsubscribe = this.controller.subscribe((snapshot) =>
      this.render(snapshot),
    )
  }

  destroy(): void {
    this.inboxIndicator.destroy()
    this.unsubscribe?.()
    this.unsubscribe = undefined
    this.screenCleanup?.()
    this.screenCleanup = undefined
    this.overlayCleanup?.()
    this.overlayCleanup = undefined
    this.victoryCleanup?.()
    this.victoryCleanup = undefined
    this.materialCleanup?.()
    this.materialCleanup = undefined
    this.touchCleanup?.()
    this.touchCleanup = undefined
    this.paintReceipt = undefined
    this.cancelRacePreparation()
    this.flyover.destroy()
    this.dialogs.destroy()
    this.updateCheckGeneration++
    this.updateCheckPending = false
    this.availableUpdate = null
    this.lastUpdateCheckAt = Number.NEGATIVE_INFINITY
    this.previousOverlayType = 'none'
    this.previousSnapshot = undefined
    this.trackLibraryViewState = undefined
    this.nearbyLobbyViewState = undefined
    this.editorDiagnosticsMemo.clear()
    this.noticeGeneration++
    for (const timer of this.noticeTimers) clearTimeout(timer)
    this.noticeTimers.clear()
    if (this.questToastTimer !== undefined) clearTimeout(this.questToastTimer)
    this.questToastTimer = undefined
    this.questToast = undefined
    this.stateToast = undefined
    this.toastStack.replaceChildren()
    this.root.replaceChildren()
    if (this.mounted) {
      this.root.removeEventListener('pointerdown', this.onIntent)
      this.root.removeEventListener('click', this.onClickFeedback)
      this.mounted = false
    }
  }

  private checkForUpdates(): void {
    if (!this.runtime.updateProvider || this.updateCheckPending) return
    const now = Date.now()
    // Visiting Home repeatedly must not issue an update request each render.
    if (now - this.lastUpdateCheckAt < 30 * 60 * 1000) return
    this.lastUpdateCheckAt = now
    this.updateCheckPending = true
    const generation = this.updateCheckGeneration
    void this.runtime.updateProvider.check().then((update) => {
      if (!this.mounted || generation !== this.updateCheckGeneration) return
      const wasAvailable = this.availableUpdate?.version
      this.availableUpdate = update
      if (wasAvailable !== update?.version) {
        const state = this.controller.snapshot()
        if (state.mode === 'home' && state.overlay.type === 'none') this.render(state)
      }
    }).catch((error: unknown) => {
      // Never report "up to date" when GitHub cannot be reached.
      console.error('Track Forge automatic update check failed:', error)
    }).finally(() => {
      if (generation === this.updateCheckGeneration) this.updateCheckPending = false
    })
  }

  private async exportTrackFile(track: Track, creatorChallenge?: CreatorGhostChallenge): Promise<void> {
    const generation = this.noticeGeneration
    try {
      if (await exportTrack(track, creatorChallenge)) this.showRaceExportNotice('Track file saved.', generation)
    } catch (error) {
      console.error('Track Forge track export failed:', error)
      this.showRaceExportNotice('Export failed. Please try another save location.', generation)
    }
  }

  private async exportRaceDiagnostics(): Promise<void> {
    const generation = this.noticeGeneration
    const report = this.runtime.raceSession.diagnosticsReport?.()
    if (!report) {
      this.showRaceExportNotice('Race replay is no longer available.')
      return
    }
    const filename = raceDiagnosticsFilename(report.track.name, new Date().toISOString())
    try {
      const saved = await saveJsonFile({
        filename,
        content: JSON.stringify({ ...report, performance: this.runtime.frameDiagnostics?.() ?? null }),
      })
      this.showRaceExportNotice(saved ? 'Race replay file saved.' : 'Race replay was not saved.', generation)
    } catch (error) {
      console.error('Track Forge race replay export failed:', error)
      this.showRaceExportNotice('Race export failed. Please try another save location.', generation)
    }
  }

  private showRaceExportNotice(message: string, generation = this.noticeGeneration): void {
    // A previous mount's pending export must not post into a new session.
    if (!this.mounted || generation !== this.noticeGeneration) return
    const toast = createToast(message)
    this.toastStack.append(toast)
    const timer = setTimeout(() => {
      this.noticeTimers.delete(timer)
      toast.remove()
    }, 5000)
    this.noticeTimers.add(timer)
  }

  private async downloadNearbyDiagnostics(nearby: NearbyRace, includeRacePerformance = false): Promise<boolean> {
    const capturedAt = new Date().toISOString()
    // Capture the local frame report and JS network counters before any async work.
    // The results overlay can remain visible while the next round is being prepared.
    const performance = includeRacePerformance && nearby.snapshot().phase === 'racing' &&
      this.runtime.raceSession.snapshot().setup?.mode === 'nearby'
      ? this.runtime.frameDiagnostics?.() ?? null : null
    const network = await nearby.diagnostics()
    let storage: Record<string, unknown>
    try {
      const estimate = await navigator.storage?.estimate?.()
      storage = estimate ? { status: 'available', usageBytes: estimate.usage ?? null, quotaBytes: estimate.quota ?? null }
        : { status: 'unavailable' }
    } catch (error) {
      console.error('Could not estimate browser storage.', error)
      storage = { status: 'failed' }
    }
    const report = { capturedAt, ...network, performance: network.performance ?? performance, storage }
    const timestamp = capturedAt.replace(/[:.]/g, '-')
    return saveJsonFile({ filename: `trackforge-nearby-${timestamp}.json`, content: JSON.stringify(report, null, 2) })
  }

  private openTrackShare(track: Track, challengeOverride?: CreatorGhostChallenge, friendId?: string): void {
    if (isSeededTrack(track)) {
      this.showRaceExportNotice('Built-in tracks are already available to every player.')
      return
    }
    const current = this.controller.snapshot()
    const setup = {
      car: current.preferences.car,
      difficulty: current.preferences.difficulty,
      laps: track.routeKind === 'point-to-point' ? 1 : current.preferences.raceLaps ?? 2,
    }
    const challenge = challengeOverride ?? this.creatorGhostForTrack(track, setup)
    this.controller.dispatch({ type: 'open-track-share', track, challenge, friendId })
  }

  private creatorGhostForTrack(track: Track, preferred?: { car: CarId; difficulty: DifficultyId; laps: number }): CreatorGhostChallenge | undefined {
    const preferences = this.controller.snapshot().preferences
    const first = preferred ?? { car: preferences.car, difficulty: preferences.difficulty,
      laps: track.routeKind === 'point-to-point' ? 1 : preferences.raceLaps ?? 2 }
    const setups = [first, ...(this.runtime.raceSession.ghostSetups?.(track) ?? []).map(setup => ({
      car: setup.car, laps: setup.laps, difficulty: preferences.difficulty,
    }))]
    for (const setup of setups) {
      const challenge = this.runtime.raceSession.creatorGhostChallenge?.(track, setup)
      if (challenge) return challenge
    }
    return undefined
  }

  private async shareTrackChallenge(track: Track, creatorChallenge?: CreatorGhostChallenge): Promise<void> {
    const generation = this.noticeGeneration
    const best = this.controller.snapshot().scoresByTrack[track.id]?.[0]
    const challenge = creatorChallenge
      ? `Race "${track.name}" in Track Forge: ${creatorChallenge.laps} ${creatorChallenge.laps === 1 ? 'lap' : 'laps'}, Ghost Race against my ${CAR_SPECS[creatorChallenge.car].name} ghost (${formatRaceTime(creatorChallenge.time)}). Import the attached track file to play.`
      : `Race "${track.name}" in Track Forge. ${best ? `Beat my ${formatRaceTime(best.time)}!` : 'Can you win?'} Import the attached track file to play.`
    try {
      if (await shareTrack(track, challenge, creatorChallenge)) return
    } catch (error) {
      // Native sharing can fail without canceling a fallback track export.
      console.error('Track Forge share failed:', error)
    }
    if (!this.mounted || generation !== this.noticeGeneration) return
    await this.exportTrackFile(track, creatorChallenge)
  }

  private readonly onIntent = (): void => {
    this.runtime.feedback.unlock()
  }

  private readonly onClickFeedback = (event: Event): void => {
    const button = (event.target as Element | null)?.closest('button')
    if (!button) return
    this.runtime.feedback.handle({
      type: 'ui',
      emphasis: button.dataset.menuActionIntent === 'danger' || button.classList.contains('button-danger')
        ? 'danger'
        : button.dataset.menuActionIntent === 'primary' || button.classList.contains('button-primary') || button.classList.contains('tf-menu-action--primary')
          ? 'confirm'
          : 'normal',
    })
  }

  private redeemQuests(claims: readonly QuestClaim[], restorePeriod?: QuestClaim['period']): void {
    if (this.previousSnapshot?.quests?.source === 'cloud') {
      this.controller.dispatch({ type: 'claim-cloud-quests', claims, period: restorePeriod })
    }
  }

  private cancelRacePreparation(): void {
    this.racePreparation?.cancel()
    this.racePreparation = undefined
  }

  private syncNotices(state: AppSnapshot, previous: AppSnapshot | undefined): void {
    const message = state.overlay.type === 'track-name' || state.overlay.type === 'editor-exit'
      ? null : state.notice
    if (message !== (this.stateToast?.textContent ?? null)) {
      this.stateToast?.remove()
      this.stateToast = message ? createToast(message) : undefined
      if (this.stateToast) this.toastStack.prepend(this.stateToast)
    }

    if (state.questCompletion && state.questCompletion !== previous?.questCompletion) {
      if (this.questToastTimer !== undefined) clearTimeout(this.questToastTimer)
      this.questToast?.remove()
      const toast = createQuestToast(state.questCompletion.count)
      this.questToast = toast
      this.toastStack.append(toast)
      this.questToastTimer = setTimeout(() => {
        toast.remove()
        this.questToast = undefined
        this.questToastTimer = undefined
      }, 5000)
    }
  }

  private render(state: AppSnapshot): void {
    this.root.dataset.graphicsQuality = state.preferences.graphicsQuality ?? 'medium'
    const previous = this.previousSnapshot
    this.previousSnapshot = state
    this.inboxIndicator.sync(state)
    this.updateQuestReceipt(state, previous)
    this.syncNotices(state, previous)
    if (isSceneryRotationPreviewOnly(previous, state) || deferEditorDragChrome(previous, state)) return
    if (this.reuseExistingUi(previous, state)) return

    this.cleanupRenderedUi(state)
    const lobbyTrack = this.beginRender(state)
    const screen = this.createScreen(state)
    this.captureBufferedViewState(state, lobbyTrack)
    const overlay = this.renderOverlay(state)
    this.restoreOverlayInteraction(state, previous, overlay)
    this.mountRenderedUi(state, screen, overlay)
  }

  private updateQuestReceipt(state: AppSnapshot, previous: AppSnapshot | undefined): void {
    if (state.overlay.type !== 'quests' || previous?.quests?.source !== state.quests?.source) this.paintReceipt = undefined
    if (state.overlay.type === 'quests' && state.questRedemption && state.questRedemption !== previous?.questRedemption) {
      this.paintReceipt = state.questRedemption
    }
  }

  private reuseExistingUi(previous: AppSnapshot | undefined, state: AppSnapshot): boolean {
    if (this.canReuseMarket(previous, state) || this.canReuseRacerReward(previous, state)) return true
    if (this.refreshExistingGarage(previous, state)) return true
    return this.refreshExistingRaceSetup(previous, state)
  }

  private canReuseMarket(previous: AppSnapshot | undefined, state: AppSnapshot): boolean {
    return Boolean(previous?.overlay.type === 'track-market' && state.overlay.type === 'track-market' &&
      this.marketAccount === this.runtime.cloudProgress?.snapshot()?.userId &&
      this.marketEpoch === this.runtime.cloudProgress?.accountEpoch?.() &&
      this.marketBackupsAllowed === this.runtime.cloudProgress?.snapshot()?.trackBackupsAllowed &&
      this.marketMode === state.mode && previous.mode === state.mode && this.root.querySelector('.track-market-modal'))
  }

  private canReuseRacerReward(previous: AppSnapshot | undefined, state: AppSnapshot): boolean {
    return Boolean(previous?.overlay.type === 'racer-reward' && state.overlay.type === 'racer-reward' &&
      previous.overlay.owner === state.overlay.owner && previous.overlay.week === state.overlay.week &&
      this.root.querySelector('.racer-reward-modal'))
  }

  private refreshExistingGarage(previous: AppSnapshot | undefined, state: AppSnapshot): boolean {
    if (previous?.overlay.type !== 'garage' || state.overlay.type !== 'garage' ||
      previous.overlay.returnTo !== state.overlay.returnTo || previous.mode !== state.mode ||
      previous.preferences !== state.preferences || previous.overlay.draft !== state.overlay.draft) return false
    const existing = this.root.querySelector<HTMLElement>('.garage-modal')
    return Boolean(existing && refreshGarageModal(existing, state.quests, state.notice))
  }

  private refreshExistingRaceSetup(previous: AppSnapshot | undefined, state: AppSnapshot): boolean {
    if (previous?.overlay.type !== 'race-setup' || state.overlay.type !== 'race-setup' ||
      previous.currentTrack !== state.currentTrack || previous.mode !== state.mode ||
      previous.notice !== state.notice || previous.preferences.graphicsQuality !== state.preferences.graphicsQuality) return false
    const existing = this.root.querySelector<HTMLElement>('.race-setup-modal')
    if (!existing) return false
    if ((this.racePreparation?.lighting !== (state.raceLighting ?? state.currentTrack?.lighting) || this.racePreparation?.snow !== (state.raceWeather === 'snowstorm'))) this.cancelRacePreparation()
    this.flyover.begin(state.currentTrack ? 'solo:' + state.currentTrack.id : undefined)
    this.renderOverlay(state, existing)
    this.flyover.end()
    return true
  }

  private cleanupRenderedUi(state: AppSnapshot): void {
    if (state.mode !== 'editor') this.editorDiagnosticsMemo.clear()
    this.screenCleanup?.()
    this.screenCleanup = undefined
    this.overlayCleanup?.()
    this.overlayCleanup = undefined
    this.victoryCleanup?.()
    this.victoryCleanup = undefined
    this.materialCleanup?.()
    this.materialCleanup = undefined
    if (state.overlay.type !== 'race-setup' || this.racePreparation?.track !== state.currentTrack ||
      (this.racePreparation?.lighting !== (state.raceLighting ?? state.currentTrack?.lighting) || this.racePreparation?.snow !== (state.raceWeather === 'snowstorm'))) this.cancelRacePreparation()
  }

  private beginRender(state: AppSnapshot): Track | undefined {
    const isRaceSetup = state.overlay.type === 'race-setup' ||
      (state.overlay.type === 'options' && state.overlay.returnTo === 'race-setup')
    const lobbyTrack = state.overlay.type === 'nearby' ? this.runtime.nearby?.snapshot().lobbyTrack : undefined
    const flyoverKey = isRaceSetup && state.currentTrack ? 'solo:' + state.currentTrack.id
      : lobbyTrack ? 'nearby:' + lobbyTrack.id : undefined
    this.flyover.begin(flyoverKey)
    this.dialogs.beforeRender(this.root, state.overlay)
    return lobbyTrack
  }

  private createScreen(state: AppSnapshot): HTMLElement {
    const home = () => this.controller.dispatch({ type: 'go-home' })
    const openLibrary = (purpose: 'edit' | 'race') => this.controller.dispatch({ type: 'open-track-library', purpose })
    if (state.mode === 'home') {
      return createHomeScreen(state, {
            edit: () => openLibrary('edit'),
            race: () => openLibrary('race'),
            discover: this.runtime.cloudProgress ? () => this.controller.dispatch({ type: 'open-track-market' }) : undefined,
            nearby: this.runtime.nearby || this.runtime.cloudProgress ? () => this.controller.dispatch({ type: 'open-nearby' }) : undefined,
            raceAgain: () => this.controller.dispatch({ type: 'race-again' }),
            cup: () => this.controller.dispatch({ type: 'open-cup' }),
            resumeCup: () => this.controller.dispatch({ type: 'resume-cup' }),
            quests: () => this.controller.dispatch({ type: 'open-quests' }),
            inbox: this.runtime.cloudProgress?.snapshot()?.inboxAllowed ? () => this.controller.dispatch({ type: 'open-inbox' }) : undefined,
            friends: this.runtime.cloudProgress?.snapshot()?.friendsAllowed ? () => this.controller.dispatch({ type: 'open-friends' }) : undefined,
            unreadInbox: this.inboxIndicator.unread,
            garage: () => this.controller.dispatch({ type: 'open-garage', returnTo: 'home' }),
            placeRacer: placement => {
              const preferences = this.controller.snapshot().preferences
              const avatarPlacements = { ...normalizeAvatarPlacements(preferences.avatarPlacements), home: placement }
              this.controller.dispatch({ type: 'set-preferences', preferences: { ...preferences, avatarPlacements } })
              return this.controller.snapshot().preferences.avatarPlacements === avatarPlacements
            },
            options: () =>
              this.controller.dispatch({
                type: 'open-options',
                returnTo: 'home',
              }),
            updates: this.availableUpdate ? () =>
              this.controller.dispatch({
                type: 'open-options',
                returnTo: 'home',
                tab: 'updates',
              }) : undefined,
          })
    } else if (state.mode === 'editor') {
      const geometry = this.runtime.geometry.get({
        routeKind: state.editor.routeKind,
        points: state.editor.points,
        terrain: state.editor.terrain,
        ...(state.editor.start ? { start: state.editor.start } : {}),
      })
      return createEditorChrome(state, {
              home,
              race: () => openLibrary('race'),
              menu: () =>
                this.controller.dispatch({ type: 'open-editor-menu' }),
              save: () =>
                this.controller.dispatch({
                  type: 'save-current-track',
                }),
              load: () => openLibrary('edit'),
              tool: (tool) =>
                this.controller.dispatch({
                  type: 'set-editor-tool',
                  tool,
                }),
              surface: (surface) =>
                this.controller.dispatch({
                  type: 'set-editor-surface',
                  surface,
                }),
              structure: (structure) =>
                this.controller.dispatch({
                  type: 'set-editor-structure',
                  structure,
                }),
              terrainMode: (mode) =>
                this.controller.dispatch({
                  type: 'set-editor-terrain-mode',
                  mode,
                }),
              terrainRadius: (radius) =>
                this.controller.dispatch({
                  type: 'set-editor-terrain-radius',
                  radius,
                }),
              scenery: (choice) =>
                this.controller.dispatch({ type: 'set-editor-scenery', choice }),
              camera: (action) =>
                this.controller.dispatch({
                  type: 'request-editor-camera',
                  action,
                }),
              toggleGrid: () =>
                this.controller.dispatch({
                  type: 'toggle-editor-grid',
                }),
              dismissScenery: () =>
                this.controller.dispatch({ type: 'select-editor-scenery', target: null }),
              previewSceneryRotation: (target, rotation) =>
                this.controller.dispatch({ type: 'preview-scenery-rotation', target, rotation }),
              edit: (command) =>
                this.controller.dispatch({ type: 'editor', command }),
            }, geometry, this.editorDiagnosticsMemo)
    } else {
      const raceHud = createRaceHud(
        state,
        this.runtime.raceSession,
        this.runtime.raceControls,
        {
          pause: () =>
            this.controller.dispatch({
              type: state.paused ? 'resume-race' : 'pause-race',
            }),
        },
      )
      this.screenCleanup = () => raceHud.destroy()
      return raceHud.element
    }
  }

  private captureBufferedViewState(state: AppSnapshot, lobbyTrack: Track | undefined): void {
    this.captureTrackLibraryView(state)
    this.captureNearbyLobbyView(state, lobbyTrack)
  }

  private returningThroughRaceSetup(state: AppSnapshot): boolean {
    return state.mode === 'home' && (
      state.overlay.type === 'race-setup' ||
      ((state.overlay.type === 'options' || state.overlay.type === 'garage') && state.overlay.returnTo === 'race-setup') ||
      (state.overlay.type === 'player-name' && state.overlay.returnTo?.returnTo === 'race-setup') ||
      (state.overlay.type === 'track-library' && this.previousOverlayType === 'race-setup')
    )
  }

  private captureTrackLibraryView(state: AppSnapshot): void {
    const returningThroughSetup = this.returningThroughRaceSetup(state)
    const returningThroughShare = ((state.overlay.type === 'track-share' || state.overlay.type === 'track-publication') && state.overlay.returnTo.type === 'track-library') ||
      (state.overlay.type === 'nearby' && state.overlay.shareReturnTo?.type === 'track-library') ||
      (state.overlay.type === 'track-library' && (this.previousOverlayType === 'track-share' || this.previousOverlayType === 'track-publication' || this.previousOverlayType === 'nearby'))
    const returningThroughDiscover = (state.overlay.type === 'track-market' && state.overlay.returnTo === 'race-library') ||
      (state.overlay.type === 'track-library' && this.previousOverlayType === 'track-market')
    const returningThroughDelete = state.overlay.type === 'track-delete' ||
      (state.overlay.type === 'track-library' && this.previousOverlayType === 'track-delete')
    const currentLibrary = this.previousOverlayType === 'track-library' &&
      (state.overlay.type === 'track-library' || returningThroughSetup || returningThroughShare || returningThroughDelete || returningThroughDiscover)
      ? this.root.querySelector<HTMLElement>('.track-library-modal')
      : null
    if (currentLibrary) {
      this.trackLibraryViewState = captureTrackLibraryViewState(currentLibrary)
    } else if (!returningThroughSetup && !returningThroughShare && !returningThroughDelete && !returningThroughDiscover) this.trackLibraryViewState = undefined
  }

  private captureNearbyLobbyView(state: AppSnapshot, lobbyTrack: Track | undefined): void {
    // Keep lobby scroll and diagnostics disclosure/export control across roster updates.
    const previousLobby = lobbyTrack && this.previousOverlayType === 'nearby'
      ? this.root.querySelector<HTMLElement>('.nearby-lobby-modal') : null
    if (previousLobby) this.nearbyLobbyViewState = captureNearbyLobbyViewState(previousLobby)
    else if (state.overlay.type !== 'nearby' ||
      (state.overlay.type === 'nearby' && !lobbyTrack && !state.overlay.confirmLeave)) {
      this.nearbyLobbyViewState = undefined
    }
  }

  private restoreOverlayInteraction(state: AppSnapshot, previous: AppSnapshot | undefined, overlay: HTMLElement | undefined): void {
    if (previous?.overlay.type === 'race-setup' && state.overlay.type === 'race-setup' &&
      previous.currentTrack?.id === state.currentTrack?.id &&
      (previous.raceLighting ?? previous.currentTrack?.lighting ?? 'day') !==
        (state.raceLighting ?? state.currentTrack?.lighting ?? 'day')) {
      const lightingToggle = overlay?.querySelector<HTMLButtonElement>('.lighting-toggle')
      if (lightingToggle) lightingToggle.dataset.lightingTransition = 'true'
    }
    if (overlay?.classList.contains('nearby-lobby-modal') && this.nearbyLobbyViewState) {
      restoreNearbyLobbyDiagnostics(overlay, this.nearbyLobbyViewState)
    }
  }

  private mountRenderedUi(state: AppSnapshot, screen: HTMLElement, overlay: HTMLElement | undefined): void {
    this.flyover.end()
    const nodes: Node[] = [screen]
    if (overlay) nodes.push(overlay)
    nodes.push(this.toastStack)
    this.root.replaceChildren(...nodes)
    if (overlay && state.overlay.type === 'results' && this.runtime.playVictoryFireworks) {
      this.victoryCleanup = this.victoryCelebration.attach(
        overlay, this.runtime.raceSession.snapshot().runId,
        state.preferences.graphicsQuality ?? 'medium', this.runtime.playVictoryFireworks,
      )
    }
    this.materialCleanup = !overlay && state.mode === 'editor'
      ? attachEditorGlass(this.root, screen)
      : attachMenuGlass(this.root, overlay ?? (state.mode === 'home' ? screen : undefined))
    this.dialogs.afterRender(this.root, state.overlay, () =>
      this.controller.dispatch({ type: 'close-overlay' }),
    )
    // Apply modal-owned scroll after attachment and dialog focus management.
    if (state.overlay.type === 'track-library' && this.trackLibraryViewState) {
      const library = this.root.querySelector<HTMLElement>('.track-library-modal')
      if (library) restoreTrackLibraryViewState(library, this.trackLibraryViewState)
    }
    if (overlay?.classList.contains('nearby-lobby-modal') && this.nearbyLobbyViewState) {
      restoreNearbyLobbyScroll(overlay, this.nearbyLobbyViewState)
    }
    this.previousOverlayType = state.overlay.type
    if (state.mode === 'home' && state.overlay.type === 'none') this.checkForUpdates()
  }

  private attachCupLeaderboard(modal: HTMLElement, state: AppSnapshot): HTMLElement {
    const panel = createCupLeaderboardPanel(this.runtime.cloudProgress, state.preferences.difficulty, 'weekly-v2')
    modal.querySelector('.modal-body')?.append(panel.element)
    const previous = this.overlayCleanup
    this.overlayCleanup = () => { panel.cleanup(); previous?.() }
    return modal
  }

  private publishCompletedCup(index?: number): void {
    if (window.confirm('Publish this Cup result and accept the community rules?\n\n' + COMMUNITY_POLICY))
      this.controller.dispatch({ type: 'cup-publish-completed', ...(index === undefined ? {} : { index }) })
  }

  private finishCup(state: AppSnapshot): void {
    const cloud = this.runtime.cloudProgress
    const cup = state.cup
    const owner = cloud?.snapshot()?.userId
    const canPublish = cup && completedCupSubmission(cup) && cupPublicationOpen(cup) &&
      cup.index === cupRoundCount(cup) - 1 && owner && cloud?.publishCupResult && !cloud.requiresReconnect?.() &&
      (!cupPublicationOwner(cup) || cupPublicationOwner(cup) === owner)
    const localOnly = canPublish && !window.confirm('Publish this Cup result and accept the community rules? Cancel to finish without posting.\n\n' + COMMUNITY_POLICY)
    this.controller.dispatch({ type: 'next-cup-race', ...(localOnly ? { localOnly: true } : {}) })
  }

  private decorateCupFinish(modal: HTMLElement, state: AppSnapshot, archived = false): HTMLElement {
    const cup = archived ? state.cupProgress?.lastCompleted : state.cup
    const run = cup ? completedCupSubmission(cup) : undefined
    const owner = cup && cupPublicationOwner(cup)
    const wrongAccount = Boolean(owner && this.runtime.cloudProgress?.snapshot()?.userId !== owner)
    const expired = Boolean(cup && run && !cupPublicationOpen(cup))
    const finish = modal.querySelector<HTMLButtonElement>('[data-action="next-cup-race"]')
    if (finish) {
      finish.disabled = Boolean(state.cupPublishing || (archived && (wrongAccount || expired)))
      if (state.cupPublishing) finish.textContent = 'Publishing…'
    }
    if (run) {
      const status = element('p', 'cup-final-note')
      status.setAttribute('role', 'status')
      status.textContent = state.cupPublishing ? 'Saving your result online…' :
        archived && state.cupProgress?.lastCompletedPublished ? 'Published · Your best was saved online.' :
        expired ? 'Weekly Cup closed · Result remains saved locally.' :
        wrongAccount ? 'Connect the original account to publish your result.' :
        archived ? state.notice ?? (finish ? 'Saved locally · Retry to enter the online leaderboard.' : 'Saved locally.') :
        'Finish Cup saves your result. Choose whether to publish your name, score, time and any race replay.'
      if (archived && !finish) modal.querySelector('.modal-body')?.append(status)
      else modal.querySelector('.modal-footer')?.prepend(status)
    }
    return modal
  }

  private appendPendingCupResults(modal: HTMLElement, state: AppSnapshot): void {
    const pending = pendingCupPublications(state.cupProgress)
    if (!pending.length) return
    const body = modal.querySelector('.modal-body')
    const list = element('section', 'cup-pending-results')
    list.append(element('h3', 'cup-lineup-heading', 'Saved results · ' + pending.length))
    const cloud = this.runtime.cloudProgress
    const owner = cloud?.snapshot()?.userId
    const rememberedOwner = owner ?? cloud?.rememberedUserId?.()
    for (const [index, cup] of pending.entries()) {
      const run = completedCupSubmission(cup)
      if (!run) continue
      const row = element('div', 'cup-track-row')
      const name = run.board === 'weekly-v2' ? 'Weekly World Cup' : run.board === 'weekly-v1' ? 'Legacy AI Weekly Cup' : run.board === 'classic-v1' ? 'Classic Cup' : 'Curated Cup'
      const time = run.rounds.reduce((sum, round) => sum + round.timeMs, 0)
      const expired = !cupPublicationOpen(cup)
      const bound = cupPublicationOwner(cup)
      const label = element('span', 'cup-track-name', name + (run.board === 'weekly-v2' ? '' : ' · ' + run.difficulty) + ' · ' + formatRaceTime(time / 1000) + (expired ? ' · Closed' : bound && bound !== owner ? ' · Original account required' : ''))
      const retry = button('Retry', 'cup-pending-retry-' + index, () => this.publishCompletedCup(index), 'button')
      retry.disabled = Boolean(state.cupPublishing || expired || !owner || cloud?.requiresReconnect?.() || (bound && bound !== owner))
      const discard = button('Discard', 'cup-pending-discard-' + index, () => {
        if (window.confirm('Remove this pending online result? Your local championship and earned rewards are unaffected.')) this.controller.dispatch({ type: 'cup-discard-publication', index })
      }, 'button')
      discard.disabled = Boolean(state.cupPublishing || (!expired && bound && bound !== rememberedOwner))
      const actions = element('div', 'cup-track-actions')
      // The latest result already has its own primary retry in the footer.
      if (!state.cupProgress?.lastCompleted || cupPublicationKey(cup) !== cupPublicationKey(state.cupProgress.lastCompleted)) actions.append(retry)
      actions.append(discard)
      row.append(label, actions)
      list.append(row)
    }
    body?.append(list)
  }

  private renderOverlay(state: AppSnapshot, existingRaceSetup?: HTMLElement): HTMLElement | undefined {
    const close = () => this.controller.dispatch({ type: 'close-overlay' })
    switch (state.overlay.type) {
      case 'none': return undefined
      case 'garage': return this.renderGarageOverlay(state, state.overlay, close)
      case 'racer-reward': return this.renderRacerRewardOverlay(state, state.overlay, close)
      case 'inbox': return this.renderInboxOverlay(close)
      case 'friends': return this.renderFriendsOverlay(close)
      case 'quests': return this.renderQuestsOverlay(state, state.overlay, close)
      case 'account-welcome': return this.renderAccountWelcomeOverlay(close)
      case 'app-exit': return this.renderAppExitOverlay(close)
      case 'track-delete': return this.renderTrackDeleteOverlay(state.overlay, close)
      case 'track-share': return this.renderTrackShareOverlay(state.overlay, close)
      case 'track-market': return this.renderTrackMarketOverlay(state, close)
      case 'track-publication': return this.renderTrackPublicationOverlay(state.overlay, close)
      case 'nearby': return this.renderNearbyOverlay(state, state.overlay, close)
      case 'cup': return this.renderCupOverlay(state, state.overlay, close)
      case 'cup-final': return this.renderCupFinalOverlay(state)
      case 'results': return this.renderResultsOverlay(state)
      case 'track-library': return this.renderTrackLibraryOverlay(state, close)
      case 'player-name': return this.renderPlayerNameOverlay(state, close)
      case 'track-name': return this.renderTrackNameOverlay(state, state.overlay, close)
      case 'race-setup': return this.renderRaceSetupOverlay(state, close, existingRaceSetup)
      case 'options': return this.renderOptionsOverlay(state, state.overlay, close)
      case 'pause': return this.renderPauseOverlay()
      case 'editor-exit': return this.renderEditorExitOverlay(state)
      case 'editor-menu': return this.renderEditorMenuOverlay(state, close)
    }
  }

  private renderInboxOverlay(close: () => void): HTMLElement {
    const cloud = this.runtime.cloudProgress
    const owner = cloud?.snapshot()?.userId
    const epoch = cloud?.accountEpoch?.()
    if (!cloud?.inbox || !cloud.markInboxRead || !owner) {
      const frame = createModalFrame('Inbox', 'Connect your account to see messages.', close)
      return frame.overlay
    }
    const list = cloud.inbox.bind(cloud)
    const read = cloud.markInboxRead.bind(cloud)
    const current = () => this.mounted && this.controller.snapshot().mode === 'home' &&
      this.controller.snapshot().overlay.type === 'inbox' &&
      cloud.snapshot()?.userId === owner && cloud.accountEpoch?.() === epoch
    const modal = createInboxModal({
      list, read, current,
      ...(cloud.claimInboxGift ? { claim: cloud.claimInboxGift.bind(cloud) } : {}),
      ...(cloud.downloadTrackChallenge && this.controller.importInboxChallenge ? { openChallenge: async (id, revision, signal) => {
        const content = await cloud.downloadTrackChallenge!(id, revision, signal)
        if (current() && !signal.aborted) await this.controller.importInboxChallenge!(content, owner, epoch, () => current() && !signal.aborted)
      } } : {}),
      ...(cloud.blockChallengeSender ? { blockChallenge: cloud.blockChallengeSender.bind(cloud) } : {}),
      ...(cloud.reportChallengeSender ? { reportChallenge: cloud.reportChallengeSender.bind(cloud) } : {}),
      ...(cloud.actOnFriend ? { resolveFriend: cloud.actOnFriend.bind(cloud) } : {}),
      changed: count => this.inboxIndicator.setUnread(count),
      navigate: action => this.navigateInbox(action),
    }, close)
    this.overlayCleanup = modal.dispose
    return modal.element
  }

  private renderFriendsOverlay(close: () => void): HTMLElement {
    const cloud = this.runtime.cloudProgress
    const account = cloud?.snapshot()
    if (!cloud?.friends || !cloud.findFriend || !cloud.requestFriend || !cloud.actOnFriend || !account?.friendsAllowed)
      return createModalFrame('Friends', 'Connect your account to see friends.', close).overlay
    const epoch = cloud.accountEpoch?.()
    const track = this.controller.snapshot().currentTrack
    const ghost = account.trackChallengesAllowed && track && !isSeededTrack(track) ? this.creatorGhostForTrack(track) : undefined
    const modal = createFriendsModal({
      list: cloud.friends.bind(cloud), find: cloud.findFriend.bind(cloud), request: cloud.requestFriend.bind(cloud),
      act: cloud.actOnFriend.bind(cloud),
      current: () => this.mounted && this.controller.snapshot().overlay.type === 'friends' &&
        cloud.snapshot()?.userId === account.userId && cloud.accountEpoch?.() === epoch,
      ...(track && ghost ? { challenge: (friend) => this.openTrackShare(track, ghost, friend.id) } : {}),
    }, close)
    this.overlayCleanup = modal.dispose
    return modal.element
  }

  private navigateInbox(action: InboxAction): void {
    if (this.controller.snapshot().overlay.type !== 'inbox') return
    this.controller.dispatch({ type: 'open-inbox-action', action })
  }

  private renderGarageOverlay(state: AppSnapshot, overlay: Extract<AppSnapshot['overlay'], { type: 'garage' }>, close: () => void): HTMLElement | undefined {
    return createGarageModal(overlay.draft ?? state.preferences.playerBuilds, overlay.car ?? state.preferences.car, {
      close, save: (builds, car) => this.controller.dispatch({ type: 'save-player-builds', builds, car }),
      paint: (car, paint) => this.controller.dispatch({ type: 'select-car-paint', car, paint }),
      neon: color => {
        const preferences = { ...this.controller.snapshot().preferences }
        if (color) preferences.neonColor = color
        else delete preferences.neonColor
        this.controller.dispatch({ type: 'set-preferences', preferences })
        return this.controller.snapshot().preferences.neonColor === color
      },
      outfit: (car, outfitId, revealWeek) => this.controller.dispatch({ type: 'select-cloud-outfit', car, outfitId, ...(revealWeek === undefined ? {} : { revealWeek }) }),
      revealCard: week => this.controller.dispatch({ type: 'racer-card-revealed', week }),
      ...(this.runtime.cloudProgress?.paintHistory ? { history: (before?: number, signal?: AbortSignal) => this.runtime.cloudProgress!.paintHistory!(before, signal) } : {}),
      registerCleanup: cleanup => { this.overlayCleanup = cleanup },
    }, state.notice, state.quests, overlay.showCards, state.preferences.neonColor, overlay.returnTo === 'results')
  }
  private renderRacerRewardOverlay(state: AppSnapshot, overlay: Extract<AppSnapshot['overlay'], { type: 'racer-reward' }>, close: () => void): HTMLElement | undefined {
    const { week } = overlay
    const award = state.quests?.racerCards?.find(card => card.week === week)
    if (!award) return undefined
    const frame = createModalFrame('Racer card earned', 'Weekly World Cup results', close, 'racer-reward-modal')
    frame.body.append(createRacerReveal(award.car, () => {
      this.controller.dispatch({ type: 'racer-card-revealed', week })
      close()
    }, award, undefined, true))
    return frame.overlay
  }
  private renderQuestsOverlay(state: AppSnapshot, overlay: Extract<AppSnapshot['overlay'], { type: 'quests' }>, close: () => void): HTMLElement | undefined {
    if (this.paintReceipt?.length) {
      const frame = createModalFrame('Rewards received', '', close, 'quests-modal')
      frame.body.append(createPaintRewardReveal(this.paintReceipt, () => {
        this.paintReceipt = undefined
        if (this.previousSnapshot) this.render(this.previousSnapshot)
      }))
      return frame.overlay
    }
    return state.quests ? createQuestsModal(state.quests, close, claim => this.redeemQuests([claim]),
      overlay.period, period => this.controller.dispatch({ type: 'select-quest-period', period }),
      (claims, period) => this.redeemQuests(claims, period)) : undefined
  }
  private renderAccountWelcomeOverlay(close: () => void): HTMLElement | undefined {
    return this.runtime.cloudProgress ? createAccountWelcomeModal(this.runtime.cloudProgress, close, this.runtime.enableDeviceSync) : undefined
  }
  private renderAppExitOverlay(close: () => void): HTMLElement | undefined {
    return createAppExitModal(close, this.runtime.exitApp)
  }
  private renderTrackDeleteOverlay(overlay: Extract<AppSnapshot['overlay'], { type: 'track-delete' }>, close: () => void): HTMLElement | undefined {
    const { track } = overlay
    const frame = createModalFrame('Delete track?', track.name, undefined, 'track-delete-modal')
    frame.body.append(element('p', 'modal-subtitle',
      'This permanently removes the track and its saved race records from this device.'))
    frame.footer.append(
      button('Cancel', 'cancel-track-delete', close, 'button'),
      button('Delete track', 'confirm-track-delete', () =>
        this.controller.dispatch({ type: 'confirm-track-delete', id: track.id }), 'button button-danger'),
    )
    return frame.overlay
  }
  private renderTrackShareOverlay(overlay: Extract<AppSnapshot['overlay'], { type: 'track-share' }>, close: () => void): HTMLElement | undefined {
    const { track, challenge } = overlay
    const nearby = this.runtime.nearby
    const frame = createModalFrame('Share track', track.name, close, 'track-share-modal')
    const ghost = challenge ?? track.creatorChallenge
    frame.body.classList.add('menu-buttons')
    frame.body.append(element('p', 'modal-subtitle', ghost
      ? `Ghost included · ${CAR_SPECS[ghost.car].name} · ${formatRaceTime(ghost.time)} · ${ghost.laps} ${ghost.laps === 1 ? 'lap' : 'laps'}`
      : 'No saved ghost for this track and race setup.'))
    frame.body.append(element('p', 'modal-subtitle', 'Sharing includes a signed, read-only track file.'))
    const send = button('NEARBY', 'share-nearby', () =>
      this.controller.dispatch({ type: 'send-nearby-track', track, challenge }), 'button button-primary')
    send.disabled = !nearby || nearby.snapshot().phase !== 'idle'
    frame.body.append(send)
    if (send.disabled) frame.body.append(element('p', 'modal-subtitle', 'Nearby is unavailable right now.'))
    frame.body.append(button('EXPORT', 'share-export', () => {
      close()
      void this.shareTrackChallenge(track, challenge)
    }, 'button'))
    this.appendFriendChallenge(frame.body, overlay)
    frame.footer.append(button('CANCEL', 'share-cancel', close, 'button'))
    return frame.overlay
  }
  private appendFriendChallenge(body: HTMLElement, overlay: Extract<AppSnapshot['overlay'], { type: 'track-share' }>): void {
    const cloud = this.runtime.cloudProgress
    const account = cloud?.snapshot()
    if (!cloud?.sendTrackChallenge || !cloud.friends || !account?.trackChallengesAllowed || !account.friendsAllowed) return
    if (!overlay.challenge) {
      body.append(element('p', 'modal-subtitle', 'Finish a race to save your own ghost before sending a friend challenge.'))
      return
    }
    const epoch = cloud.accountEpoch?.()
    const sender = createTrackChallengeSender(overlay.track, overlay.challenge, {
      send: cloud.sendTrackChallenge.bind(cloud),
      list: cloud.friends.bind(cloud),
      selectedId: overlay.friendId,
      current: () => this.mounted && this.controller.snapshot().overlay === overlay &&
        cloud.snapshot()?.userId === account.userId && cloud.accountEpoch?.() === epoch,
    })
    this.overlayCleanup = sender.dispose
    body.append(sender.element)
  }

  private renderTrackMarketOverlay(state: AppSnapshot, close: () => void): HTMLElement | undefined {
    this.marketAccount = this.runtime.cloudProgress?.snapshot()?.userId
    this.marketEpoch = this.runtime.cloudProgress?.accountEpoch?.()
    this.marketBackupsAllowed = this.runtime.cloudProgress?.snapshot()?.trackBackupsAllowed
    this.marketMode = state.mode
    const track = state.currentTrack
    const ghost = track && !isSeededTrack(track) ? this.creatorGhostForTrack(track) : undefined
    return createTrackMarketModal(this.runtime.cloudProgress, close,
      (content, owner, epoch, isCurrent, shortCode, intent, publication) => (publication
        ? this.controller.importMarketplaceTrack?.(content, owner, epoch, isCurrent, shortCode, intent, publication)
        : this.controller.importMarketplaceTrack?.(content, owner, epoch, isCurrent, shortCode, intent)) ??
        Promise.reject(new Error('Track import is unavailable.')),
      track && ghost ? friend => this.openTrackShare(track, ghost, friend.id) : undefined)
  }
  private renderTrackPublicationOverlay(overlay: Extract<AppSnapshot['overlay'], { type: 'track-publication' }>, close: () => void): HTMLElement | undefined {
    const track = overlay.track
    const path = this.runtime.geometry.get(track).path
    return createTrackPublicationModal(this.runtime.cloudProgress, track, close, this.creatorGhostForTrack(track), validateTrack(track, path.totalLength, path),
      shortCode => this.controller.persistPublishedShortCode?.(track.id, shortCode))
  }
  private renderNearbyOverlay(state: AppSnapshot, overlay: Extract<AppSnapshot['overlay'], { type: 'nearby' }>, close: () => void): HTMLElement | undefined {
    const nearby = this.runtime.nearby
    if (!nearby) {
      const frame = createModalFrame('Multiplayer', 'Discover community circuits.', close, 'nearby-race-modal nearby-static-modal')
      const tracks = createUiSurface('section', 'nearby-entry-section', 'dense')
      tracks.setAttribute('aria-label', 'Tracks')
      tracks.append(element('h3', 'setup-label', 'TRACKS'),
        button('MARKETPLACE', 'nearby-market', () => this.controller.dispatch({ type: 'open-track-market' })))
      frame.body.append(tracks, element('p', 'modal-subtitle', 'Nearby racing and track transfers are unavailable on this device.'))
      frame.footer.append(button('Back', 'nearby-back', close))
      return frame.overlay
    }
    if (overlay.confirmLeave) return createNearbyLeaveConfirmation(nearby.snapshot().role, {
      stay: close,
      leave: () => this.controller.dispatch({ type: 'leave-nearby' }),
    })
    const lobby = nearby.snapshot()
    const track = lobby.lobbyTrack
    const geometry = track && this.runtime.geometry.get(track)
    const flyover = track && geometry && geometry.path.points.length > 1
      ? this.flyover.get(track, geometry, lobby.localCar, lobby.lighting ?? track.lighting, false, true, state.quests?.vintageSkin === 'equipped')
      : undefined
    return createNearbyRaceModal(nearby, {
      close,
      downloadDiagnostics: () => this.downloadNearbyDiagnostics(nearby),
      openMarket: () => this.controller.dispatch({ type: 'open-track-market' }),
      chooseTrack: () => this.controller.dispatch({ type: 'open-track-library', purpose: 'nearby-host' }),
      configureCup: () => this.controller.dispatch({ type: 'open-cup' }),
      scan: () => this.controller.dispatch({ type: 'scan-nearby' }),
      connectByIp: (ip) => nearby.connectByIp(ip),
      scanTracks: () => this.controller.dispatch({ type: 'scan-nearby-track' }),
      saveTrack: () => this.controller.dispatch({ type: 'save-nearby-track' }),
      declineTrack: () => this.controller.dispatch({ type: 'decline-nearby-track' }),
    }, this.runtime.nearbyConnections, flyover)
  }
  private renderCupOverlay(state: AppSnapshot, overlay: Extract<AppSnapshot['overlay'], { type: 'cup' }>, close: () => void): HTMLElement | undefined {
    if (overlay.view === 'completed' && state.cupProgress?.lastCompleted) {
      const latest = state.cupProgress.lastCompleted
      const pending = pendingCupPublications(state.cupProgress)
      const latestKey = cupPublicationKey(latest)
      const modal = createCupFinalModal(latest,
        () => this.publishCompletedCup(), state.preferences.displayName,
        { close, retryable: pending.some(cup => cupPublicationKey(cup) === latestKey) })
      this.appendPendingCupResults(modal, state)
      return this.decorateCupFinish(modal, state, true)
    }
    const modal = createCupModal(state, {
      close,
      navigate: view => this.controller.dispatch({ type: 'cup-navigate', view }),
      difficulty: difficulty => this.controller.dispatch({ type: 'set-preferences', preferences: { ...this.controller.snapshot().preferences, difficulty } }),
      addTrack: () => this.controller.dispatch({ type: 'cup-add-track' }),
      loadCurated: () => this.controller.dispatch({ type: 'cup-load-curated' }),
      loadClassic: () => this.controller.dispatch({ type: 'cup-load-classic' }),
      removeTrack: (index) => this.controller.dispatch({ type: 'cup-remove-track', index }),
      moveTrack: (index, direction) => this.controller.dispatch({ type: 'cup-move-track', index, direction }),
      start: () => this.controller.dispatch({ type: 'start-cup' }),
      racerCards: () => this.controller.dispatch({ type: 'open-racer-cards' }),
      startWeekly: week => this.controller.dispatch({ type: 'start-weekly-cup', week }),
      resume: () => this.controller.dispatch({ type: 'resume-cup' }),
      ...(this.runtime.nearby ? { hostNearby: () => this.controller.dispatch({ type: 'host-nearby-cup' }) } : {}),
    }, this.runtime.geometry, { account: this.runtime.cloudProgress?.snapshot() ?? null,
      rememberedOwner: this.runtime.cloudProgress?.rememberedUserId?.() ?? undefined,
      reconnectRequired: this.runtime.cloudProgress?.requiresReconnect?.(),
      integrity: this.runtime.cloudSyncInfo?.().rewardIntegrity })
    if (overlay.view === 'completed') this.appendPendingCupResults(modal, state)
    if (overlay.view === 'leaderboard') return this.attachCupLeaderboard(modal, state)
    if (modal.dataset.cupView === 'hub' || modal.dataset.cupView === 'weekly') {
      this.overlayCleanup = this.attachCupClock(modal)
    }
    return modal
  }
  private attachCupClock(modal: HTMLElement): () => void {
    const rankCleanup = modal.dataset.cupView === 'hub' ? attachWeeklyCupHeroRank(modal, this.runtime.cloudProgress) : undefined
    const now = Date.now()
    const boundary = nextCupPresentationBoundary(now)
    const timer = boundary === undefined ? undefined : setTimeout(() => {
      if (this.mounted && modal.isConnected) this.render(this.controller.snapshot())
    }, Math.max(0, boundary - now))
    return () => { clearTimeout(timer); rankCleanup?.() }
  }
  private renderCupFinalOverlay(state: AppSnapshot): HTMLElement | undefined {
    return state.cup ? this.decorateCupFinish(createCupFinalModal(state.cup, () => this.finishCup(state), state.preferences.displayName), state) : undefined
  }
  private completedFriendChallenge(state: AppSnapshot): (() => void) | undefined {
    const { track, setup, result } = this.runtime.raceSession.snapshot()
    if (state.cup || !track || !setup || !result || result.outcome !== 'finished' ||
        result.featureLab || setup.previewSkin || setup.mode === 'nearby' || setup.mode === 'boost-practice' ||
        isSeededTrack(track) || (track.origin === 'imported' && !track.signedSource)) return undefined
    // Existing creator-ghost replies retain their dedicated Send back my time action.
    if (track.origin === 'imported' && track.creatorChallenge && setup.mode === 'ghost') return undefined
    const challenge = this.runtime.raceSession.creatorGhostChallenge?.(track, setup, true)
    return challenge ? () => this.openTrackShare(track, challenge) : undefined
  }

  private renderResultsOverlay(state: AppSnapshot): HTMLElement | undefined {
    const result = this.runtime.raceSession.snapshot().result
    if (!result) return undefined
    const nearby = this.runtime.nearby
    if (result.mode === 'nearby' && nearby) {
      const results = createNearbyRaceResults(nearby, result, {
        leave: () => this.controller.dispatch({ type: 'leave-nearby' }),
        race: () => this.controller.dispatch({ type: 'nearby-race-again' }),
        selectTrack: () => this.controller.dispatch({ type: 'nearby-select-next-track' }),
        downloadDiagnostics: () => this.downloadNearbyDiagnostics(nearby, true),
      })
      this.overlayCleanup = results.cleanup
      return results.element
    }
    const modal = createResultsModal(result, {
      retry: () => this.controller.dispatch({ type: 'restart-race' }),
      exportRace: this.runtime.raceSession.diagnosticsReport ? () => { void this.exportRaceDiagnostics() } : undefined,
      diagnosticsOpened: () => this.runtime.feedback.handle({ type: 'ui', emphasis: 'confirm' }),
      raceBestGhost: (() => {
        const { track, setup } = this.runtime.raceSession.snapshot()
        return track && setup && this.runtime.raceSession.ghostTime?.(track, setup) != null
          ? () => this.controller.dispatch({ type: 'race-best-ghost' }) : undefined
      })(),
      shareChallengeResult: (() => {
        const { track, setup } = this.runtime.raceSession.snapshot()
        if (track?.origin !== 'imported' || !track.creatorChallenge ||
            isSeededTrack(track) || setup?.mode !== 'ghost') return undefined
        const challenge = this.runtime.raceSession.creatorGhostChallenge?.(track, setup, true)
        return challenge ? () => this.openTrackShare(track, challenge) : undefined
      })(),
      ranked: state.rankedRun,
      submitRanked: () => this.controller.dispatch({ type: 'submit-ranked-race' }),
      challengeFriend: this.completedFriendChallenge(state),
      changeTrack: () => this.controller.dispatch({ type: 'open-track-library', purpose: 'race' }),
      edit: () => this.controller.dispatch({ type: 'open-editor' }),
      home: () => this.controller.dispatch({ type: 'go-home' }),
      garage: !state.rankedRun && !state.cup && garageRematchAvailable(this.runtime.raceSession.snapshot())
        ? () => this.controller.dispatch({ type: 'open-garage', returnTo: 'results' }) : undefined,
    }, state.cup ? { cup: state.cup, next: () => this.finishCup(state) } : undefined, state.newTimeMedal, state.preferences.displayName)
    const standings = modal.querySelector<HTMLElement>('[data-results-standings]')
    if (standings && result.rivalsFinishing) {
      let previous = result
      this.overlayCleanup = this.runtime.raceSession.subscribe(({ result: next }) => {
        if (!next || next === previous) return
        previous = next
        updateStandings(standings, next.standings, next.rivalsFinishing, state.preferences.displayName)
      })
    }
    return state.cup && state.cup.index === cupRoundCount(state.cup) - 1 ? this.decorateCupFinish(modal, state) : modal
  }
  private renderTrackLibraryOverlay(state: AppSnapshot, close: () => void): HTMLElement | undefined {
    return createTrackLibraryModal(state, {
      close,
      create: () => this.controller.dispatch({ type: 'start-track-draft' }),
      discover: this.runtime.cloudProgress ? () => this.controller.dispatch({ type: 'open-track-market' }) : undefined,
      toggleFavorite: (id) => this.controller.dispatch({ type: 'toggle-track-favorite', id }),
      setTags: (id, tags) => this.controller.dispatch({ type: 'set-track-tags', id, tags }),
      ghostTime: track => {
        const preferred = { car: state.preferences.car, laps: track.routeKind === 'point-to-point' ? 1 : state.preferences.raceLaps ?? 2 }
        const setups = [preferred, ...(this.runtime.raceSession.ghostSetups?.(track) ?? [])]
        for (const setup of setups) {
          const time = this.runtime.raceSession.ghostTime?.(track, { ...setup, difficulty: state.preferences.difficulty, mode: 'ghost' })
          if (time !== null && time !== undefined) return time
        }
        return undefined
      },
      selectForEdit: (id) =>
        this.controller.dispatch({
          type: 'select-track-for-edit',
          id,
        }),
      selectForRace: (id) =>
        this.controller.dispatch({
          type: 'select-track-for-race',
          id,
        }),
      share: (track) => this.openTrackShare(track),
      publish: track => this.controller.dispatch({ type: 'open-track-publication', track }),
      importFile: (content) => this.controller.dispatch({ type: 'import-track', content }),
      delete: (track) => this.controller.dispatch({ type: 'delete-track', id: track.id }),
    }, this.runtime.geometry, this.trackLibraryViewState)
  }
  private renderPlayerNameOverlay(state: AppSnapshot, close: () => void): HTMLElement | undefined {
    return createPlayerNameModal(state, (name) =>
      this.controller.dispatch({ type: 'set-player-name', name }), close, this.runtime.cloudProgress?.snapshot()?.userId)
  }
  private renderTrackNameOverlay(state: AppSnapshot, overlay: Extract<AppSnapshot['overlay'], { type: 'track-name' }>, close: () => void): HTMLElement | undefined {
    return createNameModal(state, {
      close,
      submit: (name, tags) => {
        if (overlay.purpose === 'first-save') {
          this.controller.dispatch({ type: 'save-new-track', name, tags })
          return
        }
        this.controller.dispatch({
          type: overlay.purpose === 'rename' ? 'rename-track' : overlay.purpose === 'save-as' ? 'save-as-track' : 'create-track',
          name,
        })
      },
    })
  }
  private renderRaceSetupOverlay(state: AppSnapshot, close: () => void, existingRaceSetup?: HTMLElement): HTMLElement | undefined {
    const { currentTrack, preferences } = state
    const lighting = state.raceLighting ?? currentTrack?.lighting ?? 'day'
    const ghostSetup = {
      car: preferences.car,
      difficulty: preferences.difficulty,
      laps: currentTrack?.routeKind === 'point-to-point' ? 1 : preferences.raceLaps ?? 2,
    } as const
    const availability = currentTrack
      ? this.runtime.raceSession.ghostAvailability?.(currentTrack, ghostSetup) ??
        (() => { const time = this.runtime.raceSession.ghostTime?.(currentTrack, ghostSetup); return time == null ? { kind: 'none' as const } : { kind: 'exact' as const, time } })()
      : { kind: 'none' as const }
    const ghostTime = availability.kind === 'exact' ? availability.time : null
    const geometry = currentTrack && this.runtime.geometry.get(currentTrack)
    const flyover = currentTrack && geometry && geometry.path.points.length > 1
      ? this.flyover.get(
          currentTrack,
          geometry,
          preferences.car,
          lighting,
          preferences.raceMode === 'ghost' && ghostTime !== null && Number.isFinite(ghostTime) && ghostTime > 0,
          true,
          state.quests?.vintageSkin === 'equipped',
        )
      : undefined
    if (currentTrack && geometry && flyover && !this.racePreparation) {
      const snow = state.raceWeather === 'snowstorm'
      const cancel = snow ? this.runtime.prepareRace?.(currentTrack, geometry, lighting, true) : this.runtime.prepareRace?.(currentTrack, geometry, lighting)
      if (cancel) this.racePreparation = { track: currentTrack, lighting, snow, cancel }
    }
    return createRaceSetupModal(state, {
      close,
      lighting: (lighting) => this.controller.dispatch({ type: 'set-race-lighting', lighting }),
      weather: (weather) => this.controller.dispatch({ type: 'set-race-weather', weather }),
      options: () => this.controller.dispatch({ type: 'open-options', returnTo: 'race-setup' }),
      garage: () => this.controller.dispatch({ type: 'open-garage', returnTo: 'race-setup' }),
      preferences: (preferences) =>
        this.controller.dispatch({
          type: 'set-preferences',
          preferences,
        }),
      start: () =>
        this.controller.dispatch({ type: 'start-race' }),
      startRanked: () => this.controller.dispatch({ type: 'start-ranked-race' }),
      previewSkin: skinId => this.controller.dispatch({ type: 'start-feature-lab-race', skinId }),
    }, availability, flyover, currentTrack ? this.runtime.raceSession.ghostSetups?.(currentTrack) : undefined, existingRaceSetup)
  }
  private renderOptionsOverlay(state: AppSnapshot, overlay: Extract<AppSnapshot['overlay'], { type: 'options' }>, close: () => void): HTMLElement | undefined {
    return createOptionsModal(state, {
      close,
      previewVolume: (setting, volume) => this.runtime.previewAudioVolume?.(setting, volume),
      editPlayerName: () => this.controller.dispatch({ type: 'open-player-name' }),
      setVolume: (setting, volume) => this.controller.dispatch({
        type: 'set-preferences',
        preferences: {
          ...this.controller.snapshot().preferences,
          ...(setting === 'soundEffectsVolume' ? { audioEnabled: volume > 0 } : {}),
          [setting]: volume,
        },
      }),
      preferences: (preferences) =>
        this.controller.dispatch({
          type: 'set-preferences',
          preferences,
        }),
    }, {
      initialTab: this.previousOverlayType !== 'options' ? overlay.tab : undefined,
      availableUpdate: this.availableUpdate,
      cloudProgress: this.runtime.cloudProgress,
      syncDevice: this.runtime.syncDevice,
      cloudSyncInfo: this.runtime.cloudSyncInfo,
      subscribeCloudSync: this.runtime.subscribeCloudSync,
      registerCloudPanelCleanup: cleanup => { this.overlayCleanup = cleanup },
      disableDeviceSync: this.runtime.disableDeviceSync,
      enableDeviceSync: this.runtime.enableDeviceSync,
    })
  }
  private renderPauseOverlay(): HTMLElement | undefined {
    const nearby = this.runtime.nearby
    if (this.runtime.raceSession.snapshot().setup?.mode === 'nearby') {
      return createNearbyRaceMenu(
        () => this.controller.dispatch({ type: 'resume-race' }),
        () => this.controller.dispatch({ type: 'leave-nearby' }),
        nearby ? () => this.downloadNearbyDiagnostics(nearby, true) : undefined,
      )
    }
    return createPauseModal({
      resume: () =>
        this.controller.dispatch({ type: 'resume-race' }),
      restart: () =>
        this.controller.dispatch({ type: 'restart-race' }),
      options: () =>
        this.controller.dispatch({
          type: 'open-options',
          returnTo: 'race',
        }),
      home: () => this.controller.dispatch({ type: 'go-home' }),
      exportRace: this.runtime.raceSession.diagnosticsReport ? () => { void this.exportRaceDiagnostics() } : undefined,
    })
  }
  private renderEditorExitOverlay(state: AppSnapshot): HTMLElement | undefined {
    return createEditorExitModal({
      save: () => this.controller.dispatch({ type: 'resolve-editor-exit', choice: 'save' }),
      saveAs: () => this.controller.dispatch({ type: 'resolve-editor-exit', choice: 'save-as' }),
      discard: () => this.controller.dispatch({ type: 'resolve-editor-exit', choice: 'discard' }),
      cancel: () => this.controller.dispatch({ type: 'resolve-editor-exit', choice: 'cancel' }),
    }, state.notice)
  }
  private renderEditorMenuOverlay(state: AppSnapshot, close: () => void): HTMLElement | undefined {
    return createEditorMenuModal(state.currentTrack?.name ?? 'NO TRACK', state.editor.environmentId, state.editor.routeKind, {
      close,
      setRouteKind: (routeKind) =>
        this.controller.dispatch({ type: 'editor', command: { type: 'set-route-kind', routeKind } }),
      setEnvironment: (environmentId) =>
        this.controller.dispatch({
          type: 'editor',
          command: { type: 'set-environment', environmentId },
        }),
      share: () => {
        const track = this.controller.snapshot().currentTrack
        if (track) this.openTrackShare(track)
      },
      publish: state.currentTrack && !isSeededTrack(state.currentTrack) ? () => {
        const track = this.controller.snapshot().currentTrack
        if (track) this.controller.dispatch({ type: 'open-track-publication', track })
      } : undefined,
      save: () =>
        this.controller.dispatch({ type: 'save-current-track' }),
      race: () =>
        this.controller.dispatch({ type: 'race-current-track' }),
      saveAs: () =>
        this.controller.dispatch({ type: 'open-track-name', purpose: 'save-as' }),
      rename: () =>
        this.controller.dispatch({
          type: 'open-track-name',
          purpose: 'rename',
        }),
      home: () => this.controller.dispatch({ type: 'go-home' }),
    }, isSharedTrack(state.currentTrack))
  }

}

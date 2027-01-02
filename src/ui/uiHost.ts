import { editorLibrary } from './editor/arcadeLibrary'
import { ArcadeLauncher } from './screens/arcadeLauncher'
import { weatherDefinition, type SurfaceWeathering } from '@/domain/race/weather'
import { garageDriftOptions, garageLaunchActions, garageRematchMode } from './garageLaunchActions'
import { refreshCupGhost, showPreviewGhost } from './modals/racePreparation'
import { accountWelcomeOptions } from './guestAccountActions'
import { downloadNearbyDiagnostics } from './nearbyDiagnosticsExport'
import { guestNavigationController } from './guestNavigation'
import { GuestAccountPrompt, guestAccountActions } from './guestAccountPrompt'
import { raceShopAppearance, raceShopAppearances } from '@/application/race/raceShopAppearance'
import { reactionGarageActions } from '@/ui/components/reactionGarageActions'
import type { PlayerBuilds } from '@/domain/race/playerStatAllocation'
import { garageEquipmentActions } from './garageEquipmentActions'
import { ShopPresenter } from './shopPresenter'
import { isDriverXpCourseLengthEligible } from '@/domain/progression/driverXp'
import { CareerPresenter } from './careerPresenter'
import { createGarageModal, refreshGarageModal } from '@/ui/modals/garageModal'
import { MenuParticles } from './components/menuParticles'
import { renderCardAward } from './cardAwardPresenter'
import { QuestRewardPresenter } from './questRewardPresenter'
import type { QuestClaim } from '@/domain/progression/quests'
import type { NearbyRace } from '@/application/multiplayer/nearbyRace'
import { captureNearbyLobbyViewState, createNearbyLeaveConfirmation, createNearbyRaceMenu, createNearbyRaceModal, restoreNearbyLobbyDiagnostics, restoreNearbyLobbyScroll, type NearbyLobbyViewState } from '@/ui/modals/nearbyRaceModal'
import { exportTrack, saveJsonFile, shareTrack } from '@/infrastructure/export/trackExport'
import { raceDiagnosticsFilename } from '@/infrastructure/export/raceExportName'
import type { CarId, CreatorGhostChallenge, DifficultyId, LightingMode, Track } from '@/domain/model'
import type { AppSnapshot, GarageDriftDraft } from '@/application/appState'
import type { Unsubscribe } from '@/application/eventBus'
import { UpdateGate } from './updateGate'
import type { UiHost } from '@/app/createApplication'
import { createEditorDiagnosticsMemo } from '@/ui/editor/editorFrameControls'
import { isSceneryRotationPreviewOnly } from '@/application/editor/sceneryRotationPreview'
import { deferEditorDragChrome } from '@/ui/editor/editorDragRendering'
import { captureEditorDockFocus, restoreEditorDockFocus } from '@/ui/editor/editorDockFocus'
import { createAccountWelcomeModal } from '@/ui/modals/accountWelcomeModal'
import { createQuestsModal } from '@/ui/modals/questsModal'
import type { HomeMode } from './screens/homeActions'
import { HomeRacerMotion } from './screens/homeRacerMotion'
import { updateHomeBadges } from '@/ui/screens/homeScreen'
import { createHostInboxOverlay } from './uiHostInbox'
import { createTrackShareModal, trackShareMessage } from '@/ui/modals/trackShareModal'
import { selectProfileAvatar } from '@/domain/progression/profileAvatars'
import { profileAvatarContext } from '@/application/progression/profileAvatarContext'
import { isProfileCollectionOverlay, ProfileCollectionPresenter } from './profileCollectionPresenter'
import { createFriendsModal } from '@/ui/modals/friendsModal'
import { InboxIndicator } from '@/ui/components/inboxIndicator'
import type { InboxAction } from '@/domain/progression/inbox'
import { flyoverAppearance, RaceFlyoverLifecycle } from '@/ui/components/raceFlyover'
import { activeSeasonRehearsal, offerHomePromotion, renderCampaign, reuseCampaign } from './forgePassPresenter'
import { DialogController } from '@/ui/dialogController'
import { attachMenuGlass } from '@/ui/menu/menuGlass'
import { attachGlassTouch } from '@/ui/menu/glassTouch'
import { attachEditorGlass } from '@/ui/menu/editorGlass'
import { showEditorMenu } from './editor/showEditorMenu'
import { showEditorReview } from './editor/showEditorReview'
import { createModalFrame } from '@/ui/modals/modalFrame'
import { attachMenuSounds } from '@/ui/menuSound'
import { createTrackMarketModal, createTrackPublicationModal } from '@/ui/modals/trackMarketModal'
import { validateTrack } from '@/domain/track/trackValidation'
import { button } from '@/ui/dom'
import { createEditorExitModal } from '@/ui/modals/editorExitModal'
import { createAppExitModal } from '@/ui/modals/appExitModal'
import { createNameModal, createTrackDeleteModal } from '@/ui/modals/nameModal'
import { createPlayerNameModal } from '@/ui/modals/playerNameModal'
import { createOptionsModal } from '@/ui/modals/optionsModal'
import { garagePauseAvailable, raceAgainPreferences } from '@/application/race/raceSetup'
import { MasteryResultPresenter } from './components/masteryStars'
import { refreshExistingDriftSetup, renderDriftOverlay } from './modals/driftModal'
import { createPauseModal } from '@/ui/modals/pauseModal'
import { createRaceSetupActions, createRaceSetupModal } from '@/ui/modals/raceSetupModal'
import { captureTrackLibraryViewState, createTrackLibraryModal, restoreTrackLibraryViewState, type TrackLibraryViewState } from '@/ui/modals/trackLibraryModal'
import { isSeededTrack } from '@/domain/track/trackCreator'
import { ToastNotifications } from '@/ui/toast'
import { VictoryCelebration } from '@/ui/components/victoryCelebration'
import type { UiControllerPort, UiRuntime } from './uiHostPorts'
import { createHostScreen, mountHostScreen, reuseHostHome } from './uiHostScreen'
import { CupResultsPresenter } from './cupResultsPresenter'
import { isProgressOverlay, isTrackOverlay, returningThroughRaceSetup, returnsToTrackLibrary, resolveSetupGhost, withLockedFriendChallenge } from './uiHostNavigation'
export type { UiControllerPort, UiRuntime } from './uiHostPorts'
export class DomUiHost implements UiHost {
  private readonly controller: UiControllerPort
  private readonly guestPrompt = new GuestAccountPrompt()
  private readonly inboxIndicator: InboxIndicator
  private readonly cupResults: CupResultsPresenter
  private unsubscribe: Unsubscribe | undefined
  readonly homeRacer = new HomeRacerMotion()
  private homeLobby: { mode?: HomeMode } = {}
  private screenCleanup: (() => void) | undefined
  private overlayCleanup: (() => void) | undefined
  private readonly victoryCelebration = new VictoryCelebration()
  private victoryCleanup: (() => void) | undefined
  private materialCleanup: (() => void) | undefined
  private touchCleanup: (() => void) | undefined
  private soundCleanup: (() => void) | undefined
  private readonly driftMastery = new MasteryResultPresenter(() => this.runtime.feedback.handle({ type: 'ui', emphasis: 'confirm' }))
  private readonly careerPresenter = new CareerPresenter()
  private readonly questRewards = new QuestRewardPresenter()
  private particles: MenuParticles | undefined
  private racePreparation: { track: Track; lighting: LightingMode; surface: SurfaceWeathering; cancel: () => void } | undefined
  private readonly flyover = new RaceFlyoverLifecycle()
  private mounted = false
  private previousSnapshot: AppSnapshot | undefined
  private readonly dialogs = new DialogController()
  private readonly arcade = new ArcadeLauncher()
  private readonly editorDiagnosticsMemo = createEditorDiagnosticsMemo()
  private readonly updates: UpdateGate
  private previousOverlayType: AppSnapshot['overlay']['type'] = 'none'
  private inboxAccount: string | undefined
  private inboxEpoch: number | undefined
  private inboxAllowed: boolean | undefined
  private shopPresenter: ShopPresenter | undefined
  private garageAccount: string | undefined
  private garageEpoch: number | undefined
  private readonly profileCollection = new ProfileCollectionPresenter()
  private marketAccount: string | undefined
  private marketEpoch: number | undefined
  private marketBackupsAllowed: boolean | undefined
  private marketMode: AppSnapshot['mode'] | undefined
  private trackLibraryViewState: TrackLibraryViewState | undefined
  private nearbyLobbyViewState: NearbyLobbyViewState | undefined
  private readonly notifications = new ToastNotifications()
  private noticeGeneration = 0
  private stateNotice: string | null = null
  private stateToast: HTMLElement | undefined
  private questToast: HTMLElement | undefined
  constructor(
    private readonly root: HTMLElement,
    controller: UiControllerPort,
    private readonly runtime: UiRuntime,
  ) {
    this.controller = guestNavigationController(controller, () =>
      runtime.cloudProgress?.snapshot()?.accountKind === 'guest',
    () => this.secureGuestAccount())
    this.cupResults = new CupResultsPresenter(this.controller, runtime, {
      getCleanup: () => this.overlayCleanup,
      setCleanup: cleanup => { this.overlayCleanup = cleanup },
      isMounted: () => this.mounted,
      rerender: state => this.render(state),
      openTrackShare: (track, challenge) => this.openTrackShare(track, challenge),
      downloadNearbyDiagnostics: (nearby, includeRacePerformance) => this.downloadNearbyDiagnostics(nearby, includeRacePerformance),
      exportRaceDiagnostics: () => this.exportRaceDiagnostics(),
      showNotice: message => this.showTransientNotice(message),
    })
    this.updates = new UpdateGate(runtime.updateProvider, () => this.controller.snapshot().mode === 'home', () => {
      if (this.mounted && this.controller.snapshot().mode === 'home') this.render(this.controller.snapshot())
    })
    this.inboxIndicator = new InboxIndicator(runtime.cloudProgress, (count, pendingFriends) => updateHomeBadges(this.root, count, pendingFriends))
  }
  mount(): void {
    if (this.unsubscribe) return
    this.touchCleanup = attachGlassTouch(this.root)
    this.particles = new MenuParticles(this.root)
    this.soundCleanup = attachMenuSounds(this.root, this.runtime.feedback)
    this.mounted = true
    this.updates.mount()
    this.inboxIndicator.mount()
    this.render(this.controller.snapshot())
    this.unsubscribe = this.controller.subscribe(snapshot => this.render(snapshot))
  }
  destroy(): void {
    this.runtime.homeDialogue?.leave()
    this.homeRacer.clear()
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
    this.particles?.destroy()
    this.particles = undefined
    this.questRewards.reset()
    this.cancelRacePreparation()
    this.flyover.destroy()
    this.guestPrompt.close(false)
    this.dialogs.destroy()
    this.updates.destroy()
    this.previousOverlayType = 'none'
    this.previousSnapshot = undefined
    this.trackLibraryViewState = undefined
    this.nearbyLobbyViewState = undefined
    this.editorDiagnosticsMemo.clear()
    this.noticeGeneration++
    this.notifications.clear()
    this.questToast = undefined
    this.stateToast = undefined
    this.stateNotice = null
    this.root.replaceChildren()
    if (this.mounted) {
      this.soundCleanup?.()
      this.soundCleanup = undefined
      this.mounted = false
    }
  }

  private async exportTrackFile(track: Track, creatorChallenge?: CreatorGhostChallenge): Promise<void> {
    const generation = this.noticeGeneration
    try {
      if (await exportTrack(track, creatorChallenge)) this.showTransientNotice('Track file saved.', generation)
    } catch (error) {
      console.error('Track Forge track export failed:', error)
      this.showTransientNotice('Export failed. Please try another save location.', generation)
    }
  }

  private async exportRaceDiagnostics(): Promise<void> {
    const generation = this.noticeGeneration
    const report = this.runtime.raceSession.diagnosticsReport?.()
    if (!report) {
      this.showTransientNotice('Race replay is no longer available.')
      return
    }
    const filename = raceDiagnosticsFilename(report.track.name, new Date().toISOString())
    try {
      const saved = await saveJsonFile({
        filename,
        content: JSON.stringify({ ...report, performance: this.runtime.frameDiagnostics?.() ?? null }),
      })
      this.showTransientNotice(saved ? 'Race replay file saved.' : 'Race replay was not saved.', generation)
    } catch (error) {
      console.error('Track Forge race replay export failed:', error)
      this.showTransientNotice('Race export failed. Please try another save location.', generation)
    }
  }

  private showTransientNotice(message: string, generation = this.noticeGeneration): void {
    // A previous mount's pending action must not post into a new session.
    if (!this.mounted || generation !== this.noticeGeneration) return
    this.notifications.show(message)
  }

  private downloadNearbyDiagnostics(nearby: NearbyRace, includeRacePerformance = false): Promise<boolean> {
    return downloadNearbyDiagnostics(this.runtime, nearby, includeRacePerformance)
  }

  private openTrackShare(track: Track, challengeOverride?: CreatorGhostChallenge, friendId?: string): void {
    if (isSeededTrack(track)) {
      this.showTransientNotice('Built-in tracks are already available to every player.')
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
    if (track.drift) return undefined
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
    const challenge = trackShareMessage(track, creatorChallenge, best?.time)
    try {
      if (await shareTrack(track, challenge, creatorChallenge)) return
    } catch (error) {
      // Native sharing can fail without canceling a fallback track export.
      console.error('Track Forge share failed:', error)
    }
    if (!this.mounted || generation !== this.noticeGeneration) return
    await this.exportTrackFile(track, creatorChallenge)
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
    if (message !== this.stateNotice) {
      this.notifications.remove(this.stateToast)
      this.stateNotice = message
      this.stateToast = message ? this.notifications.show(message, true) : undefined
    }

    if (state.questCompletion && state.questCompletion !== previous?.questCompletion) {
      this.notifications.remove(this.questToast)
      this.questToast = this.notifications.showQuest(state.questCompletion.count)
    }
  }

  private keepGuestPrompt(state: AppSnapshot): boolean {
    return this.guestPrompt.isOpen() && this.previousSnapshot?.mode === state.mode &&
      this.previousSnapshot.overlay.type === state.overlay.type && this.runtime.cloudProgress?.snapshot()?.accountKind === 'guest'
  }

  private render(state: AppSnapshot): void {
    if (this.keepGuestPrompt(state)) return
    this.guestPrompt.close(false)
    this.root.dataset.graphicsQuality = state.preferences.graphicsQuality ?? 'medium'
    const previous = this.previousSnapshot
    this.previousSnapshot = state
    this.inboxIndicator.sync(state)
    this.questRewards.update(previous, state)
    this.syncNotices(state, previous)
    const required = state.mode === 'home' ? this.updates.required : null
    const shown = this.root.querySelector<HTMLElement>('[data-required-update]')
    if (required && shown?.dataset.requiredUpdate === required.version) return
    if (!required && !shown && (reuseHostHome(this.root, state, this.controller, this.runtime, this.updates) || this.reuseExistingUi(previous, state))) return

    this.cleanupRenderedUi(state)
    const lobbyTrack = this.beginRender(state)
    const screen = createHostScreen(state, {
      lobby: this.homeLobby,
      controller: this.controller,
      runtime: this.runtime,
      unreadInbox: this.inboxIndicator.unread,
      pendingFriends: this.inboxIndicator.pendingFriends,
      availableUpdate: Boolean(this.updates.available),
      editorDiagnosticsMemo: this.editorDiagnosticsMemo,
      arcade: this.arcade,
      setCleanup: cleanup => { this.screenCleanup = cleanup },
    })
    this.captureBufferedViewState(state, lobbyTrack, previous)
    const overlay = required ? this.renderOptionsOverlay(state, { type: 'options', returnTo: 'home', tab: 'updates' }, () => undefined, true) : this.renderOverlay(state)
    this.restoreOverlayInteraction(state, previous, overlay)
    this.mountRenderedUi(state, screen, overlay)
    if (!overlay) offerHomePromotion(state, this.controller, this.runtime.cloudProgress, () => this.mounted && !this.updates.required)
  }

  private reuseExistingUi(previous: AppSnapshot | undefined, state: AppSnapshot): boolean {
    if (isSceneryRotationPreviewOnly(previous, state) || deferEditorDragChrome(previous, state)) return true
    if (refreshCupGhost(this.root, previous, state)) return true
    if (this.questRewards.showing(previous, state, this.root) || reuseCampaign(previous, state, this.root)) return true
    if (this.careerPresenter.canReuse(previous, state, this.root)) return true
    if (this.canReuseInbox(previous, state) || this.canReuseMarket(previous, state) || this.canReuseRacerReward(previous, state)) return true
    if (this.profileCollection.refresh(previous, state, this.runtime.cloudProgress, this.root) || this.refreshExistingGarage(previous, state)) return true
    return this.refreshExistingPreparation(previous, state)
  }

  private canReuseInbox(previous: AppSnapshot | undefined, state: AppSnapshot): boolean {
    const cloud = this.runtime.cloudProgress
    const account = cloud?.snapshot()
    return Boolean(previous?.mode === 'home' && state.mode === 'home' &&
      previous.overlay.type === 'inbox' && state.overlay.type === 'inbox' &&
      previous.overlay.notification === state.overlay.notification &&
      previous.preferences.graphicsQuality === state.preferences.graphicsQuality &&
      this.inboxAccount === account?.userId && this.inboxEpoch === cloud?.accountEpoch?.() &&
      this.inboxAllowed === account?.inboxAllowed && this.root.querySelector('.inbox-modal'))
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

  private secureGuestAccount(): void {
    const runtime = this.runtime
    const link = runtime.secureAccount ?? (runtime.cloudProgress?.linkGuest ? async () => { await runtime.cloudProgress?.linkGuest?.() } : undefined)
    if (link) this.guestPrompt.show(this.root, link, () => {
      if (this.mounted) this.render(this.controller.snapshot())
    }, guestAccountActions(runtime.cloudProgress))
    else this.showTransientNotice('Securing accounts is not available yet.')
  }

  private sameGarageSession(previous: AppSnapshot, state: AppSnapshot): boolean {
    const cloud = this.runtime.cloudProgress
    return previous.cupPracticeAllowed === state.cupPracticeAllowed && previous.driftAvailable === state.driftAvailable &&
      previous.preferences.graphicsQuality === state.preferences.graphicsQuality &&
      this.garageAccount === cloud?.snapshot()?.userId && this.garageEpoch === cloud?.accountEpoch?.()
  }

  private refreshExistingGarage(previous: AppSnapshot | undefined, state: AppSnapshot): boolean {
    if (previous?.overlay.type !== 'garage' || state.overlay.type !== 'garage' ||
      previous.overlay.shop !== state.overlay.shop || previous.overlay.returnTo !== state.overlay.returnTo || previous.mode !== state.mode ||
      !this.sameGarageSession(previous, state)) return false
    if (state.overlay.shop) return this.shopPresenter?.refresh() ?? false
    const existing = this.root.querySelector<HTMLElement>('.garage-modal')
    return Boolean(existing && refreshGarageModal(existing, state.quests, state.notice))
  }

  private refreshExistingPreparation(previous: AppSnapshot | undefined, state: AppSnapshot): boolean {
    if (state.overlay.type === 'drift') return refreshExistingDriftSetup(this.root, previous, state, this.controller, this.driftMastery)
    if (previous?.overlay.type !== 'race-setup' || state.overlay.type !== 'race-setup' ||
      previous.currentTrack !== state.currentTrack || previous.mode !== state.mode ||
      previous.preferences.graphicsQuality !== state.preferences.graphicsQuality) return false
    const existing = this.root.querySelector<HTMLElement>('.race-setup-modal')
    if (!existing) return false
    this.cancelStalePreparation(state)
    this.flyover.begin(state.currentTrack ? `solo:${state.currentTrack.id}` : undefined)
    this.renderOverlay(state, existing)
    this.flyover.end()
    return true
  }

  private cleanupRenderedUi(state: AppSnapshot): void {
    if (state.mode !== 'home') this.homeLobby = {}
    if (state.mode !== 'editor') this.editorDiagnosticsMemo.clear()
    this.screenCleanup?.()
    this.screenCleanup = undefined
    this.overlayCleanup?.()
    this.overlayCleanup = undefined
    this.victoryCleanup?.()
    this.victoryCleanup = undefined
    this.materialCleanup?.()
    this.materialCleanup = undefined
    this.cancelStalePreparation(state)
  }

  private cancelStalePreparation(state: AppSnapshot): void {
    const pending = this.racePreparation
    if (!pending) return
    if (state.overlay.type !== 'race-setup' || pending.track !== state.currentTrack ||
      pending.lighting !== (state.raceLighting ?? state.currentTrack.lighting) ||
      pending.surface !== weatherDefinition(state.raceWeather).surfaceWeathering) this.cancelRacePreparation()
  }

  private beginRender(state: AppSnapshot): Track | undefined {
    const isRaceSetup = state.overlay.type === 'race-setup' ||
      (state.overlay.type === 'options' && state.overlay.returnTo === 'race-setup')
    const lobbyTrack = state.overlay.type === 'nearby' ? this.runtime.nearby?.snapshot().lobbyTrack : undefined
    const flyoverKey = isRaceSetup && state.currentTrack ? `solo:${state.currentTrack.id}`
      : lobbyTrack ? `nearby:${lobbyTrack.id}` : undefined
    this.flyover.begin(flyoverKey)
    this.dialogs.beforeRender(this.root, state.overlay)
    return lobbyTrack
  }

  private captureBufferedViewState(state: AppSnapshot, lobbyTrack: Track | undefined, previous: AppSnapshot | undefined): void {
    this.captureTrackLibraryView(state, previous)
    this.captureNearbyLobbyView(state, lobbyTrack)
  }

  private returningThroughDrift(state: AppSnapshot, previous: AppSnapshot | undefined): boolean {
    return !!state.driftEditor || (state.overlay.type === 'track-library' && !!previous?.driftEditor) ||
      (!!state.previewOrigin && !!this.runtime.raceSession.snapshot().setup?.driftTrial)
  }

  private captureTrackLibraryView(state: AppSnapshot, previous: AppSnapshot | undefined): void {
    const returningToLibrary = returningThroughRaceSetup(state, this.previousOverlayType) || this.returningThroughDrift(state, previous) ||
      returnsToTrackLibrary(state.overlay, this.previousOverlayType)
    const currentLibrary = this.previousOverlayType === 'track-library' &&
      (state.overlay.type === 'track-library' || returningToLibrary)
      ? this.root.querySelector<HTMLElement>('.track-library-modal')
      : null
    if (currentLibrary) {
      this.trackLibraryViewState = captureTrackLibraryViewState(currentLibrary)
    } else if (!returningToLibrary) this.trackLibraryViewState = undefined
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
    const editorOnly = !overlay && state.mode === 'editor'
    const editorDockFocus = editorOnly ? captureEditorDockFocus(this.root) : undefined
    mountHostScreen(this.root, state, screen, overlay, {
      notices: this.notifications.stack, homeRacer: this.homeRacer, runtime: this.runtime,
    })
    this.victoryCleanup = this.victoryCelebration.attachForResults(overlay, state, this.runtime.raceSession.snapshot().runId, this.runtime.playVictoryFireworks)
    this.materialCleanup = editorOnly
      ? attachEditorGlass(this.root, screen)
      : attachMenuGlass(this.root, overlay ?? (state.mode === 'home' ? screen : undefined))
    this.dialogs.afterRender(this.root, state.overlay, () =>
      overlay?.dataset.requiredUpdate ? undefined : this.controller.dispatch({ type: 'close-overlay' }),
    )
    restoreEditorDockFocus(screen, editorDockFocus)
    this.victoryCleanup ??= this.careerPresenter.attach(overlay, state, this.previousOverlayType, this.runtime.playVictoryFireworks)
    this.restoreBufferedScroll(state, overlay)
    this.previousOverlayType = state.overlay.type
    if (state.mode === 'home') this.updates.check()
  }

  private restoreBufferedScroll(state: AppSnapshot, overlay: HTMLElement | undefined): void {
    if (state.overlay.type === 'track-library' && this.trackLibraryViewState) {
      const library = this.root.querySelector<HTMLElement>('.track-library-modal')
      if (library) restoreTrackLibraryViewState(library, this.trackLibraryViewState)
    }
    if (overlay?.classList.contains('nearby-lobby-modal') && this.nearbyLobbyViewState) {
      restoreNearbyLobbyScroll(overlay, this.nearbyLobbyViewState)
    }
  }

  private renderProgressOverlay(state: AppSnapshot, close: () => void): HTMLElement | undefined {
    switch (state.overlay.type) {
      case 'promotion':
      case 'forge-pass': return renderCampaign(state.overlay, this.controller, this.runtime, close)
      case 'career': return this.careerPresenter.render(state, this.controller, close)
      case 'quests': return this.renderQuestsOverlay(state, state.overlay, close)
      case 'cup-final': return this.cupResults.renderCupFinalOverlay(state)
      case 'results': return this.cupResults.renderResultsOverlay(state)
      default: throw new Error('Unexpected progression overlay.')
    }
  }

  private renderOverlay(state: AppSnapshot, existingRaceSetup?: HTMLElement): HTMLElement | undefined {
    const close = () => this.controller.dispatch({ type: 'close-overlay' })
    if (isTrackOverlay(state.overlay)) return this.renderTrackOverlay(state, close)
    if (isProgressOverlay(state.overlay)) return this.renderProgressOverlay(state, close)
    if (isProfileCollectionOverlay(state.overlay)) return this.profileCollection.render(state, this.controller, this.runtime.cloudProgress, close, this.runtime.readCardFraming)
    switch (state.overlay.type) {
      case 'none': return undefined
      case 'garage': return this.renderGarageOverlay(state, state.overlay, close)
      case 'racer-reward': return renderCardAward(state, state.overlay, this.controller)
      case 'inbox': return this.renderInboxOverlay(state.overlay, close)
      case 'friends': return this.renderFriendsOverlay(state.overlay, close)
      case 'account-welcome': return this.renderAccountWelcomeOverlay(close)
      case 'app-exit': return this.renderAppExitOverlay(close)
      default: return this.renderPlayOverlay(state, close, existingRaceSetup)
    }
  }

  private renderPlayOverlay(state: AppSnapshot, close: () => void, existingRaceSetup?: HTMLElement): HTMLElement | undefined {
    switch (state.overlay.type) {
      case 'arcade': return this.renderArcadeOverlay(state.overlay, close)
      case 'nearby': return this.renderNearbyOverlay(state, state.overlay, close)
      case 'cup': return this.cupResults.renderCupOverlay(state, state.overlay, close)
      case 'player-name': return this.renderPlayerNameOverlay(state, close)
      case 'race-setup': return this.renderRaceSetupOverlay(state, close, existingRaceSetup)
      case 'options': return this.renderOptionsOverlay(state, state.overlay, close)
      case 'pause': return this.renderPauseOverlay(state)
      case 'editor-exit': return this.renderEditorExitOverlay(state)
      case 'editor-menu': return this.renderEditorMenuOverlay(state, close)
      default: return renderDriftOverlay(state, this.controller, close, undefined, this.driftMastery)
    }
  }

  private renderArcadeOverlay(overlay: Extract<AppSnapshot['overlay'], { type: 'arcade' }>, close: () => void) {
    const view = this.arcade.panel?.show(overlay, this.controller, this.runtime.geometry, () => { this.arcade.invalidate(); close() })
    this.overlayCleanup = view?.dispose
    return view?.element
  }

  private renderTrackOverlay(state: AppSnapshot, close: () => void): HTMLElement | undefined {
    switch (state.overlay.type) {
      case 'track-delete': return this.renderTrackDeleteOverlay(state.overlay, close)
      case 'track-share': return this.renderTrackShareOverlay(state.overlay, close)
      case 'track-market': return this.renderTrackMarketOverlay(state, close)
      case 'track-publication': return this.renderTrackPublicationOverlay(state.overlay, close)
      case 'track-library': return this.renderTrackLibraryOverlay(state, close)
      case 'track-name': return this.renderTrackNameOverlay(state, state.overlay, close)
      default: throw new Error(`Unexpected track overlay: ${state.overlay.type}`)
    }
  }

  private renderInboxOverlay(overlay: Extract<AppSnapshot['overlay'], { type: 'inbox' }>, close: () => void): HTMLElement {
    const cloud = this.runtime.cloudProgress
    const account = cloud?.snapshot()
    this.inboxAccount = account?.userId
    this.inboxEpoch = cloud?.accountEpoch?.()
    this.inboxAllowed = account?.inboxAllowed
    const modal = createHostInboxOverlay({
      cloud, controller: this.controller, close, isMounted: () => this.mounted,
      ...(overlay.notification ? { notification: overlay.notification } : {}),
      invalidateGifts: () => this.inboxIndicator.invalidateGifts(),
      setUnread: count => this.inboxIndicator.setUnread(count),
      navigate: action => this.navigateInbox(action),
    })
    this.overlayCleanup = modal.dispose
    return modal.element
  }

  private renderFriendsOverlay(overlay: Extract<AppSnapshot['overlay'], { type: 'friends' }>, close: () => void): HTMLElement {
    const cloud = this.runtime.cloudProgress
    const account = cloud?.snapshot()
    if (!cloud?.friends || !cloud.findFriend || !cloud.requestFriend || !cloud.actOnFriend || !account?.friendsAllowed)
      return createModalFrame('Friends', 'Connect your account to see friends.', close, 'friends-modal').overlay
    const epoch = cloud.accountEpoch?.()
    const track = this.controller.snapshot().currentTrack
    const challengeAllowed = Boolean(account.trackChallengesAllowed && cloud.sendTrackChallenge)
    const eligibleTrack = track && !isSeededTrack(track) ? track : undefined
    const ghost = challengeAllowed && eligibleTrack ? this.creatorGhostForTrack(eligibleTrack) : undefined
    const modal = createFriendsModal({
      ...(overlay.requests ? { requests: overlay.requests } : {}),
      list: cloud.friends.bind(cloud), find: cloud.findFriend.bind(cloud), request: cloud.requestFriend.bind(cloud),
      pendingChanged: count => this.inboxIndicator.setPendingFriends(count),
      act: cloud.actOnFriend.bind(cloud),
      current: () => this.mounted && this.controller.snapshot().overlay.type === 'friends' &&
        cloud.snapshot()?.userId === account.userId && cloud.accountEpoch?.() === epoch,
      ...(eligibleTrack && ghost ? { challenge: (friend) => this.openTrackShare(eligibleTrack, ghost, friend.id) }
        : { challengeUnavailableReason: !challengeAllowed ? 'account' : !eligibleTrack ? 'track' : 'ghost' }),
    }, close)
    this.overlayCleanup = modal.dispose
    return modal.element
  }

  private navigateInbox(action: InboxAction): void {
    if (this.controller.snapshot().overlay.type !== 'inbox') return
    this.controller.dispatch({ type: 'open-inbox-action', action })
  }

  private storefrontEntry(overlay: Extract<AppSnapshot['overlay'], { type: 'garage' }>) {
    const cloud = this.runtime.cloudProgress
    if (overlay.returnTo !== 'home' && overlay.returnTo !== 'race-setup') return {}
    if (!cloud?.shop || !cloud.snapshot()?.progress) return {}
    return { openStore: (car: CarId, draft: PlayerBuilds, exchange: boolean, driftDraft?: GarageDriftDraft) =>
      this.controller.dispatch({ type: 'open-shop', car, draft, exchange, ...(driftDraft ? { driftDraft } : {}) }) }
  }

  private garageHistoryActions() {
    const cloud = this.runtime.cloudProgress
    const history = cloud?.paintHistory?.bind(cloud)
    const progressionHistory = cloud?.progressionHistory?.bind(cloud)
    return { ...(history ? { history } : {}), ...(progressionHistory ? { progressionHistory } : {}),
      historyRevision: () => cloud?.snapshot()?.progress?.revision }
  }

  private renderGarageOverlay(state: AppSnapshot, overlay: Extract<AppSnapshot['overlay'], { type: 'garage' }>, close: () => void): HTMLElement | undefined {
    const cloud = this.runtime.cloudProgress
    this.garageAccount = cloud?.snapshot()?.userId
    this.garageEpoch = cloud?.accountEpoch?.()
    if (overlay.shop) {
      const shop = new ShopPresenter({
        controller: this.controller, runtime: this.runtime, overlay, close, secureAccount: () => this.secureGuestAccount(),
      })
      this.shopPresenter = shop
      this.overlayCleanup = () => { shop.dispose(); this.shopPresenter = undefined }
      return shop.root
    }
    const trialController = new AbortController()
    return createGarageModal(state.preferences.playerBuilds, overlay.car ?? state.preferences.car, {
      close, save: (builds, car, driftBuilds) => {
        if (trialController.signal.aborted || this.garageAccount !== cloud?.snapshot()?.userId ||
          this.garageEpoch !== cloud?.accountEpoch?.()) return false
        const before = this.controller.snapshot()
        this.controller.dispatch({ type: 'save-player-builds', builds, car, ...(driftBuilds ? { driftBuilds } : {}) })
        const after = this.controller.snapshot()
        return after.preferences !== before.preferences && after.notice === 'Garage builds saved.'
      },
      reactions: reactionGarageActions(this.controller, this.runtime.cloudProgress),
      ...garageLaunchActions(state, overlay, this.controller, cloud, trialController.signal),
      paint: (car, paint) => this.controller.dispatch({ type: 'select-car-paint', car, paint }),
      ...(overlay.returnTo !== 'cup' && cloud?.convertPaint ? { convert: (car, color, batches) => this.controller.dispatch({ type: 'convert-car-paint', car, color, batches }) } : {}),
      ...this.storefrontEntry(overlay),
      ...garageEquipmentActions(cloud, trialController.signal),
      outfit: (car, outfitId, revealWeek) => this.controller.dispatch({ type: 'select-cloud-outfit', car, outfitId, ...(revealWeek === undefined ? {} : { revealWeek }) }),
      revealCard: week => this.controller.dispatch({ type: 'racer-card-revealed', week }),
      ...this.garageHistoryActions(),
      registerCleanup: cleanup => { this.overlayCleanup = () => { trialController.abort(); cleanup() } },
    }, { drift: garageDriftOptions(state, overlay), initialDraft: overlay.draft, restoreShop: overlay.restoreShop, restoreTab: overlay.restoreTab,
      notice: state.notice, initialPaint: state.quests, showCards: overlay.showCards, rematch: garageRematchMode(overlay) })
  }
  private renderQuestsOverlay(state: AppSnapshot, overlay: Extract<AppSnapshot['overlay'], { type: 'quests' }>, close: () => void): HTMLElement | undefined {
    if (!state.quests) return
    const modal = createQuestsModal(state.quests, close, claim => this.redeemQuests([claim]),
      { selected: overlay.period, rehearsal: activeSeasonRehearsal(this.runtime.cloudProgress, Date.now()),
      select: period => this.controller.dispatch({ type: 'select-quest-period', period }),
      claimAll: (claims, period) => this.redeemQuests(claims, period),
      reconnect: () => this.controller.dispatch({ type: 'open-options', returnTo: 'home', tab: 'profile' }),
      onClaimEvent: eventId => this.controller.dispatch({ type: 'claim-live-event', eventId }) })
    return this.questRewards.attach(modal, state, () => { if (this.previousSnapshot) this.render(this.previousSnapshot) })
  }
  private renderAccountWelcomeOverlay(close: () => void): HTMLElement | undefined {
    const client = this.runtime.cloudProgress
    if (!client) return undefined
    return createAccountWelcomeModal(client, close, this.runtime.enableDeviceSync, accountWelcomeOptions(client, this.runtime.careerAccountReady))
  }
  private renderAppExitOverlay(close: () => void): HTMLElement | undefined {
    return createAppExitModal(close, this.runtime.exitApp)
  }
  private renderTrackDeleteOverlay(overlay: Extract<AppSnapshot['overlay'], { type: 'track-delete' }>, close: () => void): HTMLElement | undefined {
    const { track } = overlay
    return createTrackDeleteModal(track.name, close, () =>
      this.controller.dispatch({ type: 'confirm-track-delete', id: track.id }))
  }
  private renderTrackShareOverlay(overlay: Extract<AppSnapshot['overlay'], { type: 'track-share' }>, close: () => void): HTMLElement | undefined {
    const { track, challenge } = overlay
    const nearby = this.runtime.nearby
    const modal = createTrackShareModal({
      track, challenge, close,
      geometry: this.runtime.geometry.get(track),
      sender: this.friendChallengeAccess(overlay),
      nearby: nearby?.snapshot().phase === 'idle'
        ? () => this.controller.dispatch({ type: 'send-nearby-track', track, challenge }) : undefined,
      exportFile: () => { close(); void this.shareTrackChallenge(track, challenge) },
    })
    this.overlayCleanup = modal.dispose
    return modal.element
  }
  private friendChallengeAccess(overlay: Extract<AppSnapshot['overlay'], { type: 'track-share' }>) {
    const cloud = this.runtime.cloudProgress
    const account = cloud?.snapshot()
    if (!cloud?.sendTrackChallenge || !cloud.friends || !account?.trackChallengesAllowed || !account.friendsAllowed) return undefined
    const state = this.controller.snapshot()
    const epoch = cloud.accountEpoch?.()
    return {
      playerName: state.preferences.displayName || 'You',
      playerAvatar: selectProfileAvatar(profileAvatarContext(state)),
      cloud,
      send: cloud.sendTrackChallenge.bind(cloud),
      list: cloud.friends.bind(cloud),
      selectedId: overlay.friendId,
      current: () => this.mounted && this.controller.snapshot().overlay === overlay &&
        cloud.snapshot()?.userId === account.userId && cloud.accountEpoch?.() === epoch,
    }
  }

  private renderTrackMarketOverlay(state: AppSnapshot, close: () => void): HTMLElement | undefined {
    this.marketAccount = this.runtime.cloudProgress?.snapshot()?.userId
    this.marketEpoch = this.runtime.cloudProgress?.accountEpoch?.()
    this.marketBackupsAllowed = this.runtime.cloudProgress?.snapshot()?.trackBackupsAllowed
    this.marketMode = state.mode
    const track = state.currentTrack
    const ghost = track && !isSeededTrack(track) ? this.creatorGhostForTrack(track) : undefined
    return createTrackMarketModal(this.runtime.cloudProgress, close,
      request => this.controller.importMarketplaceTrack?.(request) ??
        Promise.reject(new Error('Track import is unavailable.')),
      track && ghost ? friend => this.openTrackShare(track, ghost, friend.id) : undefined)
  }
  private renderTrackPublicationOverlay(overlay: Extract<AppSnapshot['overlay'], { type: 'track-publication' }>, close: () => void): HTMLElement | undefined {
    const track = overlay.track
    const path = this.runtime.geometry.get(track).path
    return createTrackPublicationModal({
      client: this.runtime.cloudProgress, track, close, ghost: track.drift ? undefined : this.creatorGhostForTrack(track),
      driftProof: this.controller.driftProof?.(track),
      validation: validateTrack(track, path.totalLength, path),
      onPublishedCode: shortCode => this.controller.persistPublishedShortCode?.(track.id, shortCode),
    })
  }
  private renderNearbyOverlay(state: AppSnapshot, overlay: Extract<AppSnapshot['overlay'], { type: 'nearby' }>, close: () => void): HTMLElement | undefined {
    const nearby = this.runtime.nearby
    if (!nearby) {
      const frame = createModalFrame('Multiplayer', 'Nearby racing is unavailable on this device.', close, 'nearby-race-modal nearby-static-modal')
      frame.footer.append(button('Back', 'nearby-back', close))
      return frame.overlay
    }
    if (overlay.confirmLeave) return createNearbyLeaveConfirmation(nearby.snapshot().role, {
      stay: close,
      leave: () => this.controller.dispatch({ type: 'leave-nearby' }),
    })
    const lobby = nearby.snapshot()
    const track = lobby.lobbyTrack
    const appearances = raceShopAppearances(state)
    // A locked guest knows the host's car, but the host's paint is not sent until lineup.
    const lobbyAppearances = lobby.role === 'guest' && lobby.hostCar
      ? { ...appearances, [lobby.localCar]: { ...appearances[lobby.localCar], paint: 'factory' as const } }
      : appearances
    const geometry = track && this.runtime.geometry.get(track)
    const flyover = track && geometry && geometry.path.points.length > 1
      ? this.flyover.get(track, geometry, lobby.localCar, { lighting: lobby.lighting ?? track.lighting, ghost: false, retainCanvas: true, ...flyoverAppearance(lobbyAppearances[lobby.localCar]) })
      : undefined
    return createNearbyRaceModal(nearby, {
      hostParty: mode => nearby.hostParty(mode, state.preferences.car),
      close,
      ...(!overlay.shareReturnTo ? { garage: restoreTab => this.controller.dispatch({
        type: 'open-garage', returnTo: 'nearby', ...(restoreTab ? { restoreTab } : {}),
      }) } : {}),
      downloadDiagnostics: () => this.downloadNearbyDiagnostics(nearby),
      chooseTrack: () => this.controller.dispatch({ type: 'open-track-library', purpose: 'nearby-host' }),
      configureCup: () => this.controller.dispatch({ type: 'open-cup' }),
      scan: () => this.controller.dispatch({ type: 'scan-nearby' }),
      connectByIp: (ip) => nearby.connectByIp(ip),
      saveTrack: () => this.controller.dispatch({ type: 'save-nearby-track' }),
      declineTrack: () => this.controller.dispatch({ type: 'decline-nearby-track' }),
    }, this.runtime.nearbyConnections, flyover, { preferences: state.preferences, raceShopAppearances: lobbyAppearances })
  }
  private renderTrackLibraryOverlay(state: AppSnapshot, close: () => void): HTMLElement | undefined {
    return createTrackLibraryModal(state, {
      close,
      drift: command => this.controller.dispatch(command),
      canPublishDrift: track => Boolean(this.controller.driftProof?.(track)),
      create: () => this.controller.dispatch({ type: 'open-track-name', purpose: 'create' }),
      ...(state.playgroundAuthor ? { arcade: editorLibrary(this.controller, this.runtime.cloudProgress) } : {}),
      ...(this.runtime.nearby ? { receiveNearby: () => this.controller.dispatch({ type: 'scan-nearby-track' }) } : {}),
      discover: this.runtime.cloudProgress ? () => this.controller.dispatch({ type: 'open-track-market' }) : undefined,
      toggleFavorite: (id) => this.controller.dispatch({ type: 'toggle-track-favorite', id }),
      setTags: (id, tags) => this.controller.dispatch({ type: 'set-track-tags', id, tags }),
      ghostTime: track => {
        if (track.drift) return undefined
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
    const account = this.runtime.cloudProgress?.snapshot()
    return createPlayerNameModal(state, (name, avatarId) =>
      this.controller.dispatch({ type: 'set-player-name', name, ...(avatarId === undefined ? {} : { avatarId }) }), close,
      { accountId: account?.userId, guest: account?.accountKind === 'guest', playOnline: this.runtime.playOnline })
  }
  private renderTrackNameOverlay(state: AppSnapshot, overlay: Extract<AppSnapshot['overlay'], { type: 'track-name' }>, close: () => void): HTMLElement | undefined {
    return createNameModal(state, {
      close,
      drawDrift: route => this.controller.dispatch({ type: 'draw-drift-course', route }),
      choose: (routeKind, game) => this.controller.dispatch({ type: 'start-track-draft', routeKind, ...(game ? { game } : {}) }),
      submit: (name, tags, game, routeKind) => {
        if (overlay.purpose === 'first-save') {
          this.controller.dispatch({ type: 'save-new-track', name, tags })
          return
        }
        this.controller.dispatch({
          type: overlay.purpose === 'save-as' ? 'save-as-track' : 'rename-track',
          name, ...(game ? { game } : {}), ...(routeKind ? { routeKind } : {}),
        })
      },
    })
  }
  private renderRaceSetupOverlay(state: AppSnapshot, close: () => void, existingRaceSetup?: HTMLElement): HTMLElement | undefined {
    state = withLockedFriendChallenge({ ...state, preferences: raceAgainPreferences(state) })
    const { currentTrack, preferences } = state
    const lighting = state.raceLighting ?? currentTrack?.lighting ?? 'day'
    const availability = resolveSetupGhost(this.runtime.raceSession, state)
    const ghostTime = availability.kind === 'exact' ? availability.time : null
    const geometry = currentTrack && this.runtime.geometry.get(currentTrack)
    const flyover = currentTrack && geometry && geometry.path.points.length > 1
      ? this.flyover.get(
          currentTrack,
          geometry,
          preferences.car,
          { lighting,
          ghost: showPreviewGhost(preferences, ghostTime),
          retainCanvas: true,
          ...flyoverAppearance(raceShopAppearance(state, preferences.car)) },
        )
      : undefined
    const prepareFlyoverRace = () => {
      if (currentTrack && geometry && flyover && !this.racePreparation) {
        const surface = weatherDefinition(state.raceWeather).surfaceWeathering
        const cancel = this.runtime.prepareRace?.(currentTrack, geometry, lighting, surface)
        if (cancel) this.racePreparation = { track: currentTrack, lighting, surface, cancel }
      }
    }
    prepareFlyoverRace()
    const masteryEligible = Boolean(geometry && isDriverXpCourseLengthEligible(geometry.path.totalLength))
    const actions = createRaceSetupActions(command => this.controller.dispatch(command), close, masteryEligible)
    return createRaceSetupModal(state, actions, availability, {
      flyover, availableSetups: currentTrack ? this.runtime.raceSession.ghostSetups?.(currentTrack) : undefined, existing: existingRaceSetup,
    })
  }
  private renderOptionsOverlay(state: AppSnapshot, overlay: Extract<AppSnapshot['overlay'], { type: 'options' }>, close: () => void, requiredUpdate = false): HTMLElement | undefined {
    return createOptionsModal(state, {
      bindings: this.runtime.bindings,
      close,
      previewVolume: (setting, volume) => this.runtime.previewAudioVolume?.(setting, volume),
      editPlayerName: () => this.controller.dispatch({ type: 'open-player-name' }),
      editAvatar: () => this.controller.dispatch({ type: 'open-profile-avatar' }),
      editTopper: () => this.controller.dispatch({ type: 'open-profile-topper' }),
      setDifficulty: difficulty => this.controller.dispatch({
        type: 'set-preferences', preferences: { ...this.controller.snapshot().preferences, difficulty }, raceDifficulty: true,
      }),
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
      availableUpdate: this.updates.available,
      requiredUpdate,
      cloudProgress: this.runtime.cloudProgress,
      playOnline: this.runtime.playOnline,
      syncDevice: this.runtime.syncDevice,
      cloudSyncInfo: this.runtime.cloudSyncInfo,
      subscribeCloudSync: this.runtime.subscribeCloudSync,
      registerCloudPanelCleanup: cleanup => { this.overlayCleanup = cleanup },
      disableDeviceSync: this.runtime.disableDeviceSync,
      enableDeviceSync: this.runtime.enableDeviceSync,
      careerAccountReady: this.runtime.careerAccountReady,
    })
  }
  private renderPauseOverlay(state: AppSnapshot): HTMLElement | undefined {
    const nearby = this.runtime.nearby
    const race = this.runtime.raceSession.snapshot()
    if (race.setup?.mode === 'nearby') {
      return createNearbyRaceMenu(
        () => this.controller.dispatch({ type: 'resume-race' }),
        () => this.controller.dispatch({ type: 'leave-nearby' }),
        nearby ? () => this.downloadNearbyDiagnostics(nearby, true) : undefined,
      )
    }
    if (state.arcade) return createPauseModal({ ...this.pauseActions(), arcade: true, abandon: () => this.controller.dispatch({ type: 'abandon-race' }) })
    if (state.previewOrigin) {
      return createPauseModal({ ...this.pauseActions(), editorTestDrive: true, drift: !!race.setup?.driftTrial,
        abandon: () => this.controller.dispatch({ type: 'exit-editor-test-drive' }) })
    }
    if (race.setup?.sectorPractice) {
      return createPauseModal({ ...this.pauseActions(), sectorPractice: true, abandon: () => this.controller.dispatch({ type: 'go-home' }) })
    }
    if (race.setup?.cupTraining) {
      return createPauseModal({ ...this.pauseActions(), cupTraining: true, abandon: () => this.controller.dispatch({ type: 'go-home' }) })
    }
    return this.renderStandardPause(state, race)
  }
  private renderStandardPause(state: AppSnapshot, race: ReturnType<UiRuntime['raceSession']['snapshot']>): HTMLElement {
    return createPauseModal({
      ...this.pauseActions(),
      shopTrial: Boolean(race.setup?.shopTrial),
      cupRestart: state.cupPractice?.competitive ? { remaining: state.cupPractice.remainingRestarts ?? 0,
        busy: state.cupPractice.status === 'loading' } : undefined,
      garage: !state.cupPractice?.competitive && state.paused && !state.cup && !state.rankedRun && garagePauseAvailable(race)
        ? () => this.controller.dispatch({ type: 'open-garage', returnTo: 'pause' }) : undefined,
      abandon: () => this.controller.dispatch({ type: 'abandon-race' }),
      exportRace: this.runtime.raceSession.diagnosticsReport ? () => { void this.exportRaceDiagnostics() } : undefined,
    })
  }
  private pauseActions() {
    return {
      resume: () => this.controller.dispatch({ type: 'resume-race' }),
      restart: () => this.controller.dispatch({ type: 'restart-race' }),
      options: () => this.controller.dispatch({ type: 'open-options', returnTo: 'race' }),
    }
  }
  private renderEditorExitOverlay(state: AppSnapshot): HTMLElement | undefined {
    return createEditorExitModal({
      save: () => this.controller.dispatch({ type: 'resolve-editor-exit', choice: 'save' }),
      saveAs: () => this.controller.dispatch({ type: 'resolve-editor-exit', choice: 'save-as' }),
      discard: () => this.controller.dispatch({ type: 'resolve-editor-exit', choice: 'discard' }),
      cancel: () => this.controller.dispatch({ type: 'resolve-editor-exit', choice: 'cancel' }),
    }, state.notice)
  }
  private renderEditorMenuOverlay(state: AppSnapshot, close: () => void): HTMLElement {
    if (state.overlay.type === 'editor-menu' && state.overlay.section === 'review') {
      const review = showEditorReview(state, this.controller, this.runtime.geometry)
      this.overlayCleanup = review.dispose
      return review.element
    }
    return showEditorMenu(state, this.controller, {
      close, share: track => this.openTrackShare(track),
    })
  }
}

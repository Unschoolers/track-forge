import { guestNavigationController } from './guestNavigation'
import { GuestAccountPrompt } from './guestAccountPrompt'
import { equippedVehicleSkin } from '@/domain/progression/vehicleSkins'
import { reactionGarageActions } from '@/ui/components/reactionGarageActions'
import { garageSkinTrialActions } from './garageSkinTrialActions'
import { createSavedTagEditor } from '@/ui/components/trackTags'
import { isDriverXpCourseLengthEligible } from '@/domain/progression/driverXp'
import { CareerPresenter } from './careerPresenter'
import { createGarageModal, refreshGarageModal } from '@/ui/modals/garageModal'
import { createPaintRewardReveal } from '@/ui/components/paintRewardReveal'
import { createRacerReveal } from '@/ui/components/racerReveal'
import { getCarPaint, type PaintColor, type PaintReward } from '@/domain/progression/carPaint'
import type { QuestClaim } from '@/domain/progression/quests'
import type { NearbyRace } from '@/application/multiplayer/nearbyRace'
import { captureNearbyLobbyViewState, createNearbyLeaveConfirmation, createNearbyRaceMenu, createNearbyRaceModal, restoreNearbyLobbyDiagnostics, restoreNearbyLobbyScroll, type NearbyLobbyViewState } from '@/ui/modals/nearbyRaceModal'
import { exportTrack, saveJsonFile, shareTrack } from '@/infrastructure/export/trackExport'
import { raceDiagnosticsFilename } from '@/infrastructure/export/raceExportName'
import { formatRaceTime } from '@/ui/format'
import type { CarId, CreatorGhostChallenge, DifficultyId, LightingMode, Track } from '@/domain/model'
import { CAR_SPECS } from '@/domain/config'
import type { AppSnapshot } from '@/application/appState'
import type { Unsubscribe } from '@/application/eventBus'
import { UpdateGate } from './updateGate'
import type { UiHost } from '@/app/createApplication'
import { createEditorDiagnosticsMemo } from '@/ui/editor/editorFrameControls'
import { isSceneryRotationPreviewOnly } from '@/application/editor/sceneryRotationPreview'
import { deferEditorDragChrome } from '@/ui/editor/editorDragRendering'
import { createAccountWelcomeModal } from '@/ui/modals/accountWelcomeModal'
import { createQuestsModal } from '@/ui/modals/questsModal'
import { updateInboxShortcut } from '@/ui/screens/homeScreen'
import { createHostInboxOverlay } from './uiHostInbox'
import { createTrackShareModal } from '@/ui/modals/trackShareModal'
import { selectProfileAvatar } from '@/domain/progression/profileAvatars'
import { profileAvatarContext } from '@/application/progression/profileAvatarContext'
import { isProfileCollectionOverlay, ProfileCollectionPresenter } from './profileCollectionPresenter'
import { createFriendsModal } from '@/ui/modals/friendsModal'
import { InboxIndicator } from '@/ui/components/inboxIndicator'
import type { InboxAction } from '@/domain/progression/inbox'
import { RaceFlyoverLifecycle } from '@/ui/components/raceFlyover'
import { DialogController } from '@/ui/dialogController'
import { attachMenuGlass } from '@/ui/menu/menuGlass'
import { attachGlassTouch } from '@/ui/menu/glassTouch'
import { attachEditorGlass } from '@/ui/menu/editorGlass'
import { createEditorMenuModal } from '@/ui/modals/editorMenuModal'
import { createModalFrame } from '@/ui/modals/modalFrame'
import { createTrackMarketModal, createTrackPublicationModal } from '@/ui/modals/trackMarketModal'
import { validateTrack } from '@/domain/track/trackValidation'
import { button, element } from '@/ui/dom'
import { createEditorExitModal } from '@/ui/modals/editorExitModal'
import { createAppExitModal } from '@/ui/modals/appExitModal'
import { createNameModal } from '@/ui/modals/nameModal'
import { createPlayerNameModal } from '@/ui/modals/playerNameModal'
import { createOptionsModal } from '@/ui/modals/optionsModal'
import { garagePauseAvailable } from '@/application/race/raceSetup'
import { createPauseModal } from '@/ui/modals/pauseModal'
import { createRaceSetupModal } from '@/ui/modals/raceSetupModal'
import { captureTrackLibraryViewState, createTrackLibraryModal, restoreTrackLibraryViewState, type TrackLibraryViewState } from '@/ui/modals/trackLibraryModal'
import { isSeededTrack } from '@/domain/track/trackCreator'
import { isSharedTrack } from '@/domain/track/trackAccess'
import { createQuestToast, createToast } from '@/ui/toast'
import { VictoryCelebration } from '@/ui/components/victoryCelebration'
import type { UiControllerPort, UiRuntime } from './uiHostPorts'
import { createHostScreen } from './uiHostScreen'
import { CupResultsPresenter } from './cupResultsPresenter'
import { isTrackOverlay, returnsToTrackLibrary, resolveSetupGhost, withLockedFriendChallenge } from './uiHostNavigation'

export type { UiControllerPort, UiRuntime } from './uiHostPorts'

function flyoverAppearance(state: AppSnapshot, car: CarId) {
  return { skin: equippedVehicleSkin(state.quests, car), paint: getCarPaint(state.quests?.ledger.paintGarage, car).equipped,
    neonColor: state.preferences.neonColor }
}

export class DomUiHost implements UiHost {
  private readonly controller: UiControllerPort
  private readonly guestPrompt = new GuestAccountPrompt()
  private readonly inboxIndicator: InboxIndicator
  private readonly cupResults: CupResultsPresenter
  private unsubscribe: Unsubscribe | undefined
  private screenCleanup: (() => void) | undefined
  private overlayCleanup: (() => void) | undefined
  private readonly victoryCelebration = new VictoryCelebration()
  private victoryCleanup: (() => void) | undefined
  private materialCleanup: (() => void) | undefined
  private touchCleanup: (() => void) | undefined
  private readonly careerPresenter = new CareerPresenter()
  private paintReceipt: readonly PaintReward[] | undefined
  private racePreparation: { track: Track; lighting: LightingMode; snow: boolean; cancel: () => void } | undefined
  private readonly flyover = new RaceFlyoverLifecycle()
  private mounted = false
  private previousSnapshot: AppSnapshot | undefined
  private readonly dialogs = new DialogController()
  private readonly editorDiagnosticsMemo = createEditorDiagnosticsMemo()
  private readonly updates: UpdateGate
  private previousOverlayType: AppSnapshot['overlay']['type'] = 'none'
  private inboxAccount: string | undefined
  private inboxEpoch: number | undefined
  private inboxAllowed: boolean | undefined
  private garageAccount: string | undefined
  private garageEpoch: number | undefined
  private readonly profileCollection = new ProfileCollectionPresenter()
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
    controller: UiControllerPort,
    private readonly runtime: UiRuntime,
  ) {
    this.controller = guestNavigationController(controller, () =>
      (runtime.cloudProgress?.snapshot() as { accountKind?: 'guest' | 'registered' } | undefined)?.accountKind === 'guest',
    () => {
      if (runtime.secureAccount) this.guestPrompt.show(this.root, runtime.secureAccount)
      else this.showTransientNotice('Securing accounts is not available yet.')
    })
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
    this.updates.mount()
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
    this.guestPrompt.close()
    this.dialogs.destroy()
    this.updates.destroy()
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
    this.guestPrompt.close()
    this.root.dataset.graphicsQuality = state.preferences.graphicsQuality ?? 'medium'
    const previous = this.previousSnapshot
    this.previousSnapshot = state
    this.inboxIndicator.sync(state)
    this.updateQuestReceipt(state, previous)
    this.syncNotices(state, previous)
    const required = state.mode === 'home' ? this.updates.required : null
    const shown = this.root.querySelector<HTMLElement>('[data-required-update]')
    if (required && shown?.dataset.requiredUpdate === required.version) return
    if (!required && !shown && (isSceneryRotationPreviewOnly(previous, state) || deferEditorDragChrome(previous, state) || this.reuseExistingUi(previous, state))) return

    this.cleanupRenderedUi(state)
    const lobbyTrack = this.beginRender(state)
    const screen = createHostScreen(state, {
      controller: this.controller,
      runtime: this.runtime,
      unreadInbox: this.inboxIndicator.unread,
      availableUpdate: Boolean(this.updates.available),
      editorDiagnosticsMemo: this.editorDiagnosticsMemo,
      setCleanup: cleanup => { this.screenCleanup = cleanup },
    })
    this.captureBufferedViewState(state, lobbyTrack)
    const overlay = required ? this.renderOptionsOverlay(state, { type: 'options', returnTo: 'home', tab: 'updates' }, () => undefined, true) : this.renderOverlay(state)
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
    if (this.careerPresenter.canReuse(previous, state, this.root)) return true
    if (this.canReuseInbox(previous, state) || this.canReuseMarket(previous, state) || this.canReuseRacerReward(previous, state)) return true
    if (this.profileCollection.refresh(previous, state, this.runtime.cloudProgress, this.root) || this.refreshExistingGarage(previous, state)) return true
    return this.refreshExistingRaceSetup(previous, state)
  }

  private canReuseInbox(previous: AppSnapshot | undefined, state: AppSnapshot): boolean {
    const cloud = this.runtime.cloudProgress
    const account = cloud?.snapshot()
    return Boolean(previous?.mode === 'home' && state.mode === 'home' &&
      previous.overlay.type === 'inbox' && state.overlay.type === 'inbox' &&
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

  private refreshExistingGarage(previous: AppSnapshot | undefined, state: AppSnapshot): boolean {
    if (previous?.overlay.type !== 'garage' || state.overlay.type !== 'garage' ||
      previous.overlay.returnTo !== state.overlay.returnTo || previous.mode !== state.mode ||
      previous.cupPracticeAllowed !== state.cupPracticeAllowed ||
      previous.preferences.graphicsQuality !== state.preferences.graphicsQuality ||
      this.garageAccount !== this.runtime.cloudProgress?.snapshot()?.userId ||
      this.garageEpoch !== this.runtime.cloudProgress?.accountEpoch?.()) return false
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
    this.flyover.begin(state.currentTrack ? `solo:${state.currentTrack.id}` : undefined)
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
    const flyoverKey = isRaceSetup && state.currentTrack ? `solo:${state.currentTrack.id}`
      : lobbyTrack ? `nearby:${lobbyTrack.id}` : undefined
    this.flyover.begin(flyoverKey)
    this.dialogs.beforeRender(this.root, state.overlay)
    return lobbyTrack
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
    const returningToLibrary = returningThroughSetup || returnsToTrackLibrary(state.overlay, this.previousOverlayType)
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
    const nodes: Node[] = overlay?.dataset.requiredUpdate || overlay?.querySelector('[data-navigation-screen]') ? [] : [screen]
    if (overlay) nodes.push(overlay)
    nodes.push(this.toastStack)
    this.root.replaceChildren(...nodes)
    this.victoryCleanup = this.victoryCelebration.attachForResults(overlay, state, this.runtime.raceSession.snapshot().runId, this.runtime.playVictoryFireworks)
    this.materialCleanup = !overlay && state.mode === 'editor'
      ? attachEditorGlass(this.root, screen)
      : attachMenuGlass(this.root, overlay ?? (state.mode === 'home' ? screen : undefined))
    this.dialogs.afterRender(this.root, state.overlay, () =>
      overlay?.dataset.requiredUpdate ? undefined : this.controller.dispatch({ type: 'close-overlay' }),
    )
    this.victoryCleanup ??= this.careerPresenter.attach(overlay, state, this.previousOverlayType, this.runtime.playVictoryFireworks)
    // Apply modal-owned scroll after attachment and dialog focus management.
    if (state.overlay.type === 'track-library' && this.trackLibraryViewState) {
      const library = this.root.querySelector<HTMLElement>('.track-library-modal')
      if (library) restoreTrackLibraryViewState(library, this.trackLibraryViewState)
    }
    if (overlay?.classList.contains('nearby-lobby-modal') && this.nearbyLobbyViewState) {
      restoreNearbyLobbyScroll(overlay, this.nearbyLobbyViewState)
    }
    this.previousOverlayType = state.overlay.type
    if (state.mode === 'home') this.updates.check()
  }

  private isProgressOverlay(overlay: AppSnapshot['overlay']): overlay is Extract<AppSnapshot['overlay'], { type: 'career' | 'quests' | 'cup-final' | 'results' }> {
    return overlay.type === 'career' || overlay.type === 'quests' || overlay.type === 'cup-final' || overlay.type === 'results'
  }

  private renderProgressOverlay(state: AppSnapshot, close: () => void): HTMLElement | undefined {
    switch (state.overlay.type) {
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
    if (this.isProgressOverlay(state.overlay)) return this.renderProgressOverlay(state, close)
    if (isProfileCollectionOverlay(state.overlay)) return this.profileCollection.render(state, this.controller, this.runtime.cloudProgress, close)
    switch (state.overlay.type) {
      case 'none': return undefined
      case 'garage': return this.renderGarageOverlay(state, state.overlay, close)
      case 'racer-reward': return this.renderRacerRewardOverlay(state, state.overlay, close)
      case 'inbox': return this.renderInboxOverlay(close)
      case 'friends': return this.renderFriendsOverlay(close)
      case 'account-welcome': return this.renderAccountWelcomeOverlay(close)
      case 'app-exit': return this.renderAppExitOverlay(close)
      case 'nearby': return this.renderNearbyOverlay(state, state.overlay, close)
      case 'cup': return this.cupResults.renderCupOverlay(state, state.overlay, close)
      case 'player-name': return this.renderPlayerNameOverlay(state, close)
      case 'race-setup': return this.renderRaceSetupOverlay(state, close, existingRaceSetup)
      case 'options': return this.renderOptionsOverlay(state, state.overlay, close)
      case 'pause': return this.renderPauseOverlay(state)
      case 'editor-exit': return this.renderEditorExitOverlay(state)
      case 'editor-menu': return this.renderEditorMenuOverlay(state, close)
    }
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

  private renderInboxOverlay(close: () => void): HTMLElement {
    const cloud = this.runtime.cloudProgress
    const account = cloud?.snapshot()
    this.inboxAccount = account?.userId
    this.inboxEpoch = cloud?.accountEpoch?.()
    this.inboxAllowed = account?.inboxAllowed
    const modal = createHostInboxOverlay({
      cloud, controller: this.controller, close, isMounted: () => this.mounted,
      invalidateGifts: () => this.inboxIndicator.invalidateGifts(),
      setUnread: count => this.inboxIndicator.setUnread(count),
      navigate: action => this.navigateInbox(action),
    })
    this.overlayCleanup = modal.dispose
    return modal.element
  }

  private renderFriendsOverlay(close: () => void): HTMLElement {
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
      list: cloud.friends.bind(cloud), find: cloud.findFriend.bind(cloud), request: cloud.requestFriend.bind(cloud),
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

  private renderGarageOverlay(state: AppSnapshot, overlay: Extract<AppSnapshot['overlay'], { type: 'garage' }>, close: () => void): HTMLElement | undefined {
    const weeklyCup = overlay.weeklyCup
    const cloud = this.runtime.cloudProgress
    this.garageAccount = cloud?.snapshot()?.userId
    this.garageEpoch = cloud?.accountEpoch?.()
    const history = cloud?.paintHistory?.bind(cloud)
    const progressionHistory = cloud?.progressionHistory?.bind(cloud)
    const trialController = new AbortController()
    return createGarageModal(overlay.draft ?? state.preferences.playerBuilds, overlay.car ?? state.preferences.car, {
      close, save: (builds, car) => {
        const before = this.controller.snapshot()
        this.controller.dispatch({ type: 'save-player-builds', builds, car })
        const after = this.controller.snapshot()
        return after.preferences !== before.preferences && after.notice === 'Garage builds saved.'
      },
      reactions: reactionGarageActions(this.controller, this.runtime.cloudProgress),
      ...garageSkinTrialActions(state, this.controller, cloud, trialController.signal),
      raceAgain: () => this.controller.dispatch(weeklyCup ? { type: 'start-weekly-cup', week: weeklyCup.week } : { type: 'garage-race-again' }),
      paint: (car, paint) => this.controller.dispatch({ type: 'select-car-paint', car, paint }),
      ...(this.runtime.cloudProgress?.convertPaint ? { convert: (car: CarId, color: PaintColor) => this.controller.dispatch({ type: 'convert-car-paint', car, color }) } : {}),
      neon: color => {
        const preferences = { ...this.controller.snapshot().preferences }
        if (color) preferences.neonColor = color
        else delete preferences.neonColor
        this.controller.dispatch({ type: 'set-preferences', preferences })
        return this.controller.snapshot().preferences.neonColor === color
      },
      outfit: (car, outfitId, revealWeek) => this.controller.dispatch({ type: 'select-cloud-outfit', car, outfitId, ...(revealWeek === undefined ? {} : { revealWeek }) }),
      revealCard: week => this.controller.dispatch({ type: 'racer-card-revealed', week }),
      ...(history ? { history } : {}),
      ...(progressionHistory ? { progressionHistory } : {}),
      historyRevision: () => cloud?.snapshot()?.progress?.revision,
      registerCleanup: cleanup => { this.overlayCleanup = () => { trialController.abort(); cleanup() } },
    }, { notice: state.notice, initialPaint: state.quests, showCards: overlay.showCards, initialNeon: state.preferences.neonColor, rematch: weeklyCup ? 'weekly-cup' : overlay.returnTo === 'pause' ? 'pause' : overlay.returnTo === 'results' })
  }
  private renderRacerRewardOverlay(state: AppSnapshot, overlay: Extract<AppSnapshot['overlay'], { type: 'racer-reward' }>, close: () => void): HTMLElement | undefined {
    const { week } = overlay
    const award = state.quests?.racerCards?.find(card => card.week === week)
    if (!award) return undefined
    const frame = createModalFrame('Racer card earned', 'Weekly World Cup results', close, 'racer-reward-modal')
    frame.body.append(createRacerReveal(award.car, () => {
      this.controller.dispatch({ type: 'racer-card-revealed', week })
      close()
    }, award, { equip: undefined, autoReveal: true }))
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
      { selected: overlay.period, select: period => this.controller.dispatch({ type: 'select-quest-period', period }),
      claimAll: (claims, period) => this.redeemQuests(claims, period),
      reconnect: () => this.controller.dispatch({ type: 'open-options', returnTo: 'home', tab: 'profile' }),
      onClaimEvent: eventId => this.controller.dispatch({ type: 'claim-live-event', eventId }) }) : undefined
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
      client: this.runtime.cloudProgress, track, close, ghost: this.creatorGhostForTrack(track),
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
    const geometry = track && this.runtime.geometry.get(track)
    const flyover = track && geometry && geometry.path.points.length > 1
      ? this.flyover.get(track, geometry, lobby.localCar, { lighting: lobby.lighting ?? track.lighting, ghost: false, retainCanvas: true, ...flyoverAppearance(state, lobby.localCar) })
      : undefined
    return createNearbyRaceModal(nearby, {
      close,
      downloadDiagnostics: () => this.downloadNearbyDiagnostics(nearby),
      chooseTrack: () => this.controller.dispatch({ type: 'open-track-library', purpose: 'nearby-host' }),
      configureCup: () => this.controller.dispatch({ type: 'open-cup' }),
      scan: () => this.controller.dispatch({ type: 'scan-nearby' }),
      connectByIp: (ip) => nearby.connectByIp(ip),
      saveTrack: () => this.controller.dispatch({ type: 'save-nearby-track' }),
      declineTrack: () => this.controller.dispatch({ type: 'decline-nearby-track' }),
    }, this.runtime.nearbyConnections, flyover)
  }
  private renderTrackLibraryOverlay(state: AppSnapshot, close: () => void): HTMLElement | undefined {
    return createTrackLibraryModal(state, {
      close,
      create: () => this.controller.dispatch({ type: 'start-track-draft' }),
      ...(this.runtime.nearby ? { receiveNearby: () => this.controller.dispatch({ type: 'scan-nearby-track' }) } : {}),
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
    return createPlayerNameModal(state, (name, avatarId) =>
      this.controller.dispatch({ type: 'set-player-name', name, ...(avatarId === undefined ? {} : { avatarId }) }), close, this.runtime.cloudProgress?.snapshot()?.userId,
      (this.runtime.cloudProgress?.snapshot() as { accountKind?: string } | undefined)?.accountKind === 'guest')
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
    state = withLockedFriendChallenge(state)
    const { currentTrack, preferences } = state
    const lighting = state.raceLighting ?? currentTrack?.lighting ?? 'day'
    const ghostSetup = {
      car: preferences.car,
      difficulty: preferences.difficulty,
      laps: currentTrack?.routeKind === 'point-to-point' ? 1 : preferences.raceLaps ?? 2,
    } as const
    const availability = resolveSetupGhost(this.runtime.raceSession, currentTrack, ghostSetup)
    const ghostTime = availability.kind === 'exact' ? availability.time : null
    const geometry = currentTrack && this.runtime.geometry.get(currentTrack)
    const flyover = currentTrack && geometry && geometry.path.points.length > 1
      ? this.flyover.get(
          currentTrack,
          geometry,
          preferences.car,
          { lighting,
          ghost: preferences.raceMode === 'ghost' && ghostTime !== null && Number.isFinite(ghostTime) && ghostTime > 0,
          retainCanvas: true,
          ...flyoverAppearance(state, preferences.car) },
        )
      : undefined
    const prepareFlyoverRace = () => {
      if (currentTrack && geometry && flyover && !this.racePreparation) {
        const snow = state.raceWeather === 'snowstorm'
        const cancel = snow ? this.runtime.prepareRace?.(currentTrack, geometry, lighting, true) : this.runtime.prepareRace?.(currentTrack, geometry, lighting)
        if (cancel) this.racePreparation = { track: currentTrack, lighting, snow, cancel }
      }
    }
    prepareFlyoverRace()
    return createRaceSetupModal(state, {
      close,
      masteryEligible: Boolean(geometry && isDriverXpCourseLengthEligible(geometry.path.totalLength)),
      lighting: (lighting) => this.controller.dispatch({ type: 'set-race-lighting', lighting }),
      weather: (weather) => this.controller.dispatch({ type: 'set-race-weather', weather }),
      options: () => this.controller.dispatch({ type: 'open-options', returnTo: 'race-setup' }),
      garage: () => this.controller.dispatch({ type: 'open-garage', returnTo: 'race-setup' }),
      preferences: (preferences) =>
        this.controller.dispatch({
          type: 'set-preferences',
          preferences,
        }),
      start: ghostOpponent =>
        this.controller.dispatch({ type: 'start-race', ...(ghostOpponent ? { ghostOpponent } : {}) }),
      startRanked: () => this.controller.dispatch({ type: 'start-ranked-race' }),
    }, availability, { flyover, availableSetups: currentTrack ? this.runtime.raceSession.ghostSetups?.(currentTrack) : undefined, existing: existingRaceSetup })
  }
  private renderOptionsOverlay(state: AppSnapshot, overlay: Extract<AppSnapshot['overlay'], { type: 'options' }>, close: () => void, requiredUpdate = false): HTMLElement | undefined {
    return createOptionsModal(state, {
      close,
      previewVolume: (setting, volume) => this.runtime.previewAudioVolume?.(setting, volume),
      editPlayerName: () => this.controller.dispatch({ type: 'open-player-name' }),
      editAvatar: () => this.controller.dispatch({ type: 'open-profile-avatar' }),
      editTopper: () => this.controller.dispatch({ type: 'open-profile-topper' }),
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
      syncDevice: this.runtime.syncDevice,
      cloudSyncInfo: this.runtime.cloudSyncInfo,
      subscribeCloudSync: this.runtime.subscribeCloudSync,
      registerCloudPanelCleanup: cleanup => { this.overlayCleanup = cleanup },
      disableDeviceSync: this.runtime.disableDeviceSync,
      enableDeviceSync: this.runtime.enableDeviceSync,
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
    return createPauseModal({
      cupRestart: state.cupPractice?.competitive ? { remaining: state.cupPractice.remainingRestarts ?? 0,
        busy: state.cupPractice.status === 'loading', notice: state.notice } : undefined,
      garage: !state.cupPractice?.competitive && state.paused && !state.cup && !state.rankedRun && garagePauseAvailable(race)
        ? () => this.controller.dispatch({ type: 'open-garage', returnTo: 'pause' }) : undefined,
      resume: () =>
        this.controller.dispatch({ type: 'resume-race' }),
      restart: () =>
        this.controller.dispatch({ type: 'restart-race' }),
      options: () =>
        this.controller.dispatch({
          type: 'open-options',
          returnTo: 'race',
        }),
      abandon: () => this.controller.dispatch({ type: 'abandon-race' }),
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
    const track = state.currentTrack
    const saved = track && !isSharedTrack(track) && !isSeededTrack(track) && state.tracks.some(item => item.id === track.id)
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
      tagEditor: saved ? createSavedTagEditor(track, tags =>
        this.controller.dispatch({ type: 'set-track-tags', id: track.id, tags })) : undefined,
      rename: () =>
        this.controller.dispatch({
          type: 'open-track-name',
          purpose: 'rename',
        }),
      home: () => this.controller.dispatch({ type: 'go-home' }),
    }, isSharedTrack(state.currentTrack))
  }

}

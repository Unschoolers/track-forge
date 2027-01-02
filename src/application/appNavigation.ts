import { createEditorState } from '@/domain/editor/editorState'
import { isPlayerIdentity, type PlayerIdentity } from './multiplayer/playerIdentity'
import { isStarterAvatarId, profileAvatarOptions } from '@/domain/progression/profileAvatars'
import { profileAvatarContext } from './progression/profileAvatarContext'
import { type AppCommand, type AppSnapshot, raceAgainTrackFields } from './appState'
import type { Preferences, PreferencesStore } from './ports/storage'
import type { TrackLibraryService } from './library/trackLibraryService'
import type { TrackLibraryFlow } from './library/trackLibraryFlow'
import type { EditorGameCoordinator } from './editor/editorGameCoordinator'
import type { NearbyRace } from './multiplayer/nearbyRace'
import type { NearbyGameCoordinator } from './multiplayer/nearbyGameCoordinator'
import type { RaceGameCoordinator } from './race/raceGameCoordinator'
import type { CupFlow } from './race/cupFlow'
import type { PlayerIdentityCoordinator } from './progression/playerIdentityCoordinator'
import type { CloudGameCoordinator } from './progression/cloudGameCoordinator'
import { retainRaceSetupReturn, restoreRaceSetup } from './race/trackSelectionPolicy'
import { updateRaceAgainSelection } from './race/raceSetup'

interface AppNavigationDependencies {
  readonly preferencesStore: PreferencesStore
  readonly nearby: NearbyRace | undefined
  readonly library: Pick<TrackLibraryService, 'select'>
  readonly trackFlow: Pick<TrackLibraryFlow, 'openEditor' | 'selectTrackForRace' | 'librarySnapshot'>
  readonly editor: Pick<EditorGameCoordinator, 'cancelExit'>
  readonly nearbyFlow: Pick<NearbyGameCoordinator, 'activeRace' | 'closeNearbyOverlay'>
  readonly race: Pick<RaceGameCoordinator, 'resolveLastRace'>
  readonly cupFlow: Pick<CupFlow, 'previousTrack'>
  readonly identity: Pick<PlayerIdentityCoordinator, 'setPlayerName'>
  readonly cloud: Pick<CloudGameCoordinator, 'refreshCloudGameplay' | 'clearError' | 'cloudOwner' | 'economyAvailable' | 'runCloudMutation' | 'busy'>
  readonly hasPersonalSync: boolean
  readonly snapshot: () => AppSnapshot
  readonly update: (state: AppSnapshot) => void
  readonly dispatch: (command: AppCommand) => void
}

/** Cross-feature navigation and overlay return rules; never owns game state. */
export class AppNavigation {
  constructor(private readonly dependencies: AppNavigationDependencies) {}

  private get state(): AppSnapshot { return this.dependencies.snapshot() }

  private homeTrack({ cup, currentTrack }: AppSnapshot): AppSnapshot['currentTrack'] {
    if (cup) return this.dependencies.cupFlow.previousTrack
    if (currentTrack?.inboxChallengeOrigin) return this.dependencies.library.select(currentTrack.id) ?? null
    return currentTrack
  }

  private goHome(): void {
    const state = this.state
    const leavingArcade = state.mode === 'editor' && Boolean(state.editor.objectives)
    const track = leavingArcade ? state.tracks[0] ?? null : this.homeTrack(state)
    this.dependencies.update({
      ...state,
      mode: 'home',
      currentTrack: track,
      ...raceAgainTrackFields(this.dependencies.race.resolveLastRace()?.track),
      raceAgainSelection: undefined,
      ...(leavingArcade
        ? { editor: createEditorState(track?.points, track?.trees, track?.start, track?.terrain, track ?? {}) }
        : { cup: null, paused: false }),
      overlay: { type: 'none' },
      notice: null,
    })
  }

  dispatchModeNavigation(command: AppCommand): boolean {
    switch (command.type) {
      case 'go-home':
        this.goHome()
        break
      case 'open-editor':
        this.dependencies.trackFlow.openEditor()
        break
      case 'race-current-track':
        if (this.state.mode === 'editor' && this.state.currentTrack) {
          // Resolve the ID now, after any Save As, not before the save dialog.
          this.dependencies.trackFlow.selectTrackForRace(this.state.currentTrack.id)
        }
        break
      default:
        return false
    }
    return true
  }

  dispatch(command: AppCommand): boolean {
    if (this.dispatchCosmetics(command)) return true
    switch (command.type) {
      case 'open-inbox-action':
        this.openInboxAction(command.action)
        break
      case 'open-inbox':
      case 'open-friends':
      case 'open-app-exit':
        this.openHomeOverlay(command)
        break
      case 'close-overlay':
              this.closeOverlay()
              break
      case 'open-player-name':
              if (this.state.overlay.type === 'options') {
                this.dependencies.update({ ...this.state, overlay: { type: 'player-name', returnTo: this.state.overlay }, notice: null })
              } else if (this.state.mode === 'home' && !this.state.preferences.displayName) {
                this.dependencies.update({ ...this.state, overlay: { type: 'player-name' }, notice: null })
              }
              break
      case 'set-player-name':
              this.dependencies.identity.setPlayerName(command.name, command.avatarId)
              break
      case 'open-options':
              this.dependencies.update({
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
      default:
        return this.dispatchPreferences(command)
    }
    return true
  }

  private openHomeOverlay(command: Extract<AppCommand, { type: 'open-inbox' | 'open-friends' | 'open-app-exit' }>): void {
    const state = this.state
    if (state.mode !== 'home' || state.overlay.type !== 'none') return
    let overlay: AppSnapshot['overlay']
    switch (command.type) {
      case 'open-inbox':
        overlay = { type: 'inbox', ...(command.notification ? { notification: command.notification } : {}) }
        break
      case 'open-friends':
        overlay = { type: 'friends', ...(command.requests ? { requests: command.requests } : {}) }
        break
      case 'open-app-exit':
        overlay = { type: 'app-exit' }
        break
    }
    this.dependencies.update({ ...state, overlay, notice: null })
  }

  private dispatchPreferences(command: AppCommand): boolean {
    switch (command.type) {
      case 'set-preferences':
        this.setPreferences(command.preferences, command.ghostOpponent, command.raceDifficulty)
        return true
      case 'set-ghost-visibility':
        this.setGhostVisibility(command.showGhost)
        return true
      default:
        return false
    }
  }

  private dispatchCosmetics(command: AppCommand): boolean {
    const { overlay } = this.state
    switch (command.type) {
      case 'open-profile-topper':
        if (overlay.type === 'options') this.dependencies.update({ ...this.state, overlay: { type: 'profile-topper', returnTo: { ...overlay, tab: 'profile' } }, notice: null })
        return true
      case 'set-profile-topper':
        if (overlay.type === 'profile-topper') this.setProfileTopper(command.identity, overlay)
        return true
      case 'open-profile-avatar':
        if (overlay.type === 'options') this.dependencies.update({ ...this.state, overlay: { type: 'profile-avatar', returnTo: { ...overlay, tab: 'profile' } }, notice: null })
        return true
      case 'open-collection':
        if (overlay.type === 'options' || overlay.type === 'cup' || overlay.type === 'inbox' || (overlay.type === 'none' && this.state.mode === 'home')) {
          const returnTo = overlay.type === 'options' ? { ...overlay, tab: 'profile' as const } : overlay
          this.dependencies.update({ ...this.state, overlay: { type: 'racer-collection', returnTo }, notice: null })
          this.dependencies.cloud.refreshCloudGameplay()
        }
        return true
      case 'set-profile-avatar':
        if (overlay.type === 'profile-avatar') this.setProfileAvatar(command.avatarId, overlay)
        return true
      default:
        return false
    }
  }

  private setProfileTopper(identity: PlayerIdentity, overlay: Extract<AppSnapshot['overlay'], { type: 'profile-topper' }>): void {
    if (!isPlayerIdentity(identity)) {
      this.dependencies.update({ ...this.state, notice: 'Topper unavailable.' })
      return
    }
    if (this.setPreferences({ ...this.state.preferences, playerIdentity: identity })) {
      this.dependencies.update({ ...this.state, overlay: overlay.returnTo, notice: null })
    }
  }

  private setProfileAvatar(avatarId: string | null, overlay: Extract<AppSnapshot['overlay'], { type: 'profile-avatar' }>): void {
    const { cloud } = this.dependencies
    if (avatarId !== null && !profileAvatarOptions(profileAvatarContext(this.state)).some(option => option.id === avatarId)) {
      this.dependencies.update({ ...this.state, notice: 'Avatar unavailable.' })
      return
    }
    const owner = cloud.cloudOwner()
    if (owner) {
      if (!cloud.economyAvailable() || cloud.busy) {
        this.dependencies.update({ ...this.state, notice: 'Connect to your account to save your avatar.' })
        return
      }
      cloud.clearError()
      cloud.runCloudMutation(async service => {
        if (!service.equipProfileAvatar) throw new Error('Profile avatar changes are unavailable.')
        const result = await service.equipProfileAvatar(avatarId)
        if (result.userId === owner && this.state.overlay === overlay) {
          this.dependencies.update({ ...this.state, overlay: overlay.returnTo, notice: null })
        }
      })
      return
    }
    if (avatarId !== null && !isStarterAvatarId(avatarId)) return
    const preferences = { ...this.state.preferences, profileAvatarId: avatarId }
    delete preferences.profileAvatarPendingOwner
    if (!this.dependencies.preferencesStore.save(preferences)) {
      this.dependencies.update({ ...this.state, notice: 'Could not save your avatar. Try again.' })
      return
    }
    this.dependencies.update({ ...this.state, preferences, overlay: overlay.returnTo, notice: null })
  }

  private openInboxAction(action: Extract<AppCommand, { type: 'open-inbox-action' }>['action']): void {
    if (this.state.mode !== 'home' || this.state.overlay.type !== 'inbox') return
    if (action.kind === 'view-quests') {
      this.dependencies.dispatch({ type: 'open-quests' })
      return
    }
    if (action.kind === 'view-friends') {
      this.dependencies.update({ ...this.state, overlay: { type: 'friends', ...(action.requests ? { requests: true as const } : {}) }, notice: null })
      return
    }
    const overlay = action.kind === 'view-racer-cards'
      ? { type: 'racer-collection' as const, returnTo: { type: 'inbox' as const } }
      : { type: 'garage' as const, returnTo: 'home' as const }
    this.dependencies.update({ ...this.state, overlay, notice: null })
    this.dependencies.cloud.refreshCloudGameplay()
  }

  private closeOverlay(): void {
    const overlay = this.state.overlay
    if (this.closePrimaryOverlay(overlay) || this.dependencies.nearbyFlow.closeNearbyOverlay(overlay) ||
      this.closeCupOverlay(overlay) || this.closeNameAndPauseOverlay(overlay) ||
      this.closeTrackLibraryOverlay(overlay) || this.closeRaceSetupAndOptions(overlay)) return
    this.dependencies.update({ ...this.state, overlay: { type: 'none' }, notice: null })
  }

  private closePrimaryOverlay(overlay: AppSnapshot['overlay']): boolean {
    if (overlay.type === 'profile-avatar' || overlay.type === 'profile-topper' || overlay.type === 'racer-collection') {
      this.dependencies.update({ ...this.state, overlay: overlay.returnTo, notice: null })
      return true
    }
    if (overlay.type === 'garage') {
      const next = garageReturnOverlay(overlay)
      this.dependencies.update({ ...this.state, overlay: next, notice: null })
      return true
    }
    if (overlay.type === 'editor-exit') {
      this.dependencies.editor.cancelExit()
      return true
    }
    if (overlay.type === 'track-market') {
      const next = marketReturnOverlay(overlay)
      this.dependencies.update({ ...this.state, ...this.dependencies.trackFlow.librarySnapshot(), overlay: next, notice: null })
      return true
    }
    if (overlay.type === 'track-publication') {
      const track = this.dependencies.library.select(overlay.track.id)
      this.dependencies.update({ ...this.state, ...this.dependencies.trackFlow.librarySnapshot(),
        ...(track?.shortCode && this.state.currentTrack?.id === track.id ? { currentTrack: { ...this.state.currentTrack, shortCode: track.shortCode } } : {}),
        overlay: overlay.returnTo, notice: null })
      return true
    }
    if (overlay.type === 'track-share' || overlay.type === 'track-delete') {
      this.dependencies.update({ ...this.state, overlay: overlay.returnTo, notice: null })
      return true
    }
    return false
  }

  private closeCupOverlay(overlay: AppSnapshot['overlay']): boolean {
    if (overlay.type === 'cup-final' || overlay.type === 'results') {
      if (this.dependencies.nearbyFlow.activeRace) {
        this.dependencies.dispatch({ type: 'leave-nearby' })
        return true
      }
      this.dependencies.dispatch({ type: 'go-home' })
      return true
    }
    if (overlay.type !== 'cup') return false
    if (overlay.preparation) {
      this.dependencies.update({ ...this.state, overlay: { type: 'cup', view: 'weekly' }, notice: null })
      return true
    }
    const next = overlay.returnTo === 'nearby' ? { type: 'nearby' as const } : overlay.view ? { type: 'cup' as const } : { type: 'none' as const }
    this.dependencies.update({ ...this.state, overlay: next, notice: null })
    return true
  }

  private closeNameAndPauseOverlay(overlay: AppSnapshot['overlay']): boolean {
    if (overlay.type === 'player-name') {
      if (overlay.saving) return true
      if (overlay.returnTo) this.dependencies.update({ ...this.state, overlay: overlay.returnTo, notice: null })
      else if (this.state.preferences.displayName) this.dependencies.update({ ...this.state, overlay: { type: 'none' }, notice: null })
      return true
    }
    if (overlay.type === 'track-name') {
      this.dependencies.update({ ...this.state, overlay: overlay.returnTo, notice: null })
      return true
    }
    if (overlay.type === 'pause' && this.dependencies.nearbyFlow.activeRace) {
      this.dependencies.dispatch({ type: 'resume-race' })
      return true
    }
    return false
  }

  private closeTrackLibraryOverlay(overlay: AppSnapshot['overlay']): boolean {
    if (overlay.type !== 'track-library') return false
    if (overlay.purpose === 'cup') {
      this.dependencies.update({ ...this.state, overlay: { type: 'cup', ...(overlay.cupReturnTo ? { returnTo: overlay.cupReturnTo } : {}), ...(overlay.cupView ? { view: overlay.cupView } : {}) }, notice: null })
      return true
    }
    if (overlay.purpose === 'nearby') {
      this.dependencies.update({ ...this.state, overlay: { type: 'results' }, notice: null })
      return true
    }
    if (overlay.purpose === 'nearby-host') {
      this.dependencies.update({ ...this.state, overlay: { type: 'nearby' }, notice: null })
      return true
    }
    return false
  }

  private closeRaceSetupAndOptions(overlay: AppSnapshot['overlay']): boolean {
    if (overlay.type === 'race-setup') {
      if (this.state.raceAgainSelection && this.state.mode !== 'editor') return this.dispatchModeNavigation({ type: 'go-home' })
      this.dependencies.update({
        ...this.state,
        raceAgainSelection: undefined,
        overlay: this.state.mode === 'editor' ? { type: 'none' }
          : overlay.returnTo ?? { type: 'track-library', purpose: 'race' },
        notice: null,
      })
      return true
    }
    if (overlay.type !== 'options') return false
    this.dependencies.cloud.clearError()
    const next = overlay.returnTo === 'race-setup' ? restoreRaceSetup(overlay) : overlay.returnTo === 'race' ? { type: 'pause' as const } : overlay.returnTo === 'editor' ? { type: 'editor-menu' as const } : { type: 'none' as const }
    this.dependencies.update({ ...this.state, ...(this.state.mode === 'home' && this.dependencies.hasPersonalSync ? this.dependencies.trackFlow.librarySnapshot() : {}), overlay: next, notice: null })
    return true
  }

  private setPreferences(
    requested: Preferences,
    ghostOpponent?: 'personal' | 'creator',
    raceDifficulty?: true,
  ): boolean {
    // Only the owner-gated Garage can replace saved Drift setups.
    const { driftBuilds: ignored, ...general } = requested
    void ignored
    const { driftBuilds } = this.state.preferences
    const preferences = driftBuilds ? { ...general, driftBuilds } : general
    const selection = this.state.raceAgainSelection
    if (selection && this.state.overlay.type === 'race-setup' && selection.trackId === this.state.currentTrack?.id) {
      const { car, difficulty, raceLaps, raceMode } = preferences
      const choices = { car, difficulty, ...(raceLaps === undefined ? {} : { raceLaps }), ...(raceMode === undefined ? {} : { raceMode }) }
      this.dependencies.update({ ...this.state, raceAgainSelection: updateRaceAgainSelection(selection, choices, ghostOpponent), notice: null })
      return true
    }
    if (!this.persistPreferences(preferences)) return false
    this.dependencies.nearby?.setIdentity(preferences.playerIdentity)
    this.dependencies.nearby?.setDisplayName(preferences.displayName)
    const rematch = rematchAfterPreferences(this.state, preferences.difficulty, raceDifficulty)
    this.dependencies.update({ ...this.state, preferences, raceAgainSelection: rematch })
    return true
  }

  private setGhostVisibility(showGhost: boolean): void {
    const state = this.state
    if ((state.preferences.showGhost !== false) === showGhost) return
    const preferences = { ...state.preferences, showGhost }
    if (this.persistPreferences(preferences)) this.dependencies.update({ ...state, preferences })
  }

  private persistPreferences(preferences: Preferences): boolean {
    if (this.dependencies.preferencesStore.save(preferences)) return true
    this.dependencies.update({ ...this.state, notice: 'Preferences could not be saved on this device.' })
    return false
  }
}

function rematchAfterPreferences(state: AppSnapshot, difficulty: Preferences['difficulty'], raceDifficulty?: true) {
  const selection = state.raceAgainSelection
  return selection && selection.trackId === state.currentTrack?.id &&
      state.overlay.type === 'options' && state.overlay.returnTo === 'race-setup' && raceDifficulty
      ? updateRaceAgainSelection(selection, { ...selection.choices, difficulty }) : selection
}

function garageReturnOverlay(overlay: Extract<AppSnapshot['overlay'], { type: 'garage' }>): AppSnapshot['overlay'] {
  switch (overlay.returnTo) {
    case 'results': return { type: 'results' }
    case 'pause': return { type: 'pause' }
    case 'race-setup': return restoreRaceSetup(overlay)
    case 'cup': return { type: 'cup', view: 'weekly', ...(overlay.preparation ? { preparation: overlay.preparation } : {}) }
    case 'nearby': return { type: 'nearby' }
    case 'arcade': return overlay.arcadeReturn
    default: return { type: 'none' }
  }
}

function marketReturnOverlay(overlay: Extract<AppSnapshot['overlay'], { type: 'track-market' }>): AppSnapshot['overlay'] {
  if (overlay.returnTo === 'race-library') return { type: 'track-library', purpose: 'race' }
  if (overlay.returnTo === 'home') return { type: 'none' }
  return { type: 'nearby' }
}

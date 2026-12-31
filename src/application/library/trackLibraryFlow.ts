import type { AppCommand, AppSnapshot, OverlayReturn } from '@/application/appState'
import type { Track, TrackId } from '@/domain/model'
import type { PreferencesStore, ScoreEntry, ScoreStore, TrackStore } from '@/application/ports/storage'
import type { TrackGeometryService } from '@/domain/track/trackGeometryService'
import type { NearbyRace } from '@/application/multiplayer/nearbyRace'
import type { NearbyGameCoordinator } from '@/application/multiplayer/nearbyGameCoordinator'
import type { EditorGameCoordinator } from '@/application/editor/editorGameCoordinator'
import type { CupFlow } from '@/application/race/cupFlow'
import { collectTrackScores } from '@/application/race/trackScoreCollection'
import { OFFICIAL_COURSES } from '@/domain/track/officialCircuits'
import { isSeededTrack } from '@/domain/track/trackCreator'
import { isSharedTrack, SHARED_TRACK_READ_ONLY_MESSAGE } from '@/domain/track/trackAccess'
import type { TrackLibraryService, TrackMutationResult } from './trackLibraryService'
import type { TrackLibraryTransactions } from './trackLibraryTransactions'
import { TrackSelectionFlow } from './trackSelectionFlow'
import { TrackLibraryMutations } from './trackLibraryMutations'

interface TrackLibraryFlowDependencies {
  readonly selectDrift?: (track: Track) => void
  readonly library: TrackLibraryService
  readonly transactions: Pick<TrackLibraryTransactions, 'completePersistence' | 'importTrack'>
  readonly editor: Pick<EditorGameCoordinator, 'isDirty' | 'startDraft' | 'discardPendingSave'>
  readonly cupFlow: () => Pick<CupFlow, 'setCupLineup'>
  readonly nearbyFlow: () => Pick<NearbyGameCoordinator, 'selectNearbyRematch' | 'selectNearbyHost'>
  readonly nearby: NearbyRace | undefined
  readonly preferencesStore: PreferencesStore
  readonly trackStore: Pick<TrackStore, 'failureReason' | 'driftProblem' | 'isLegacyDrift'>
  readonly scoreStore: ScoreStore
  readonly geometry: TrackGeometryService
  readonly snapshot: () => AppSnapshot
  readonly update: (state: AppSnapshot) => void
  readonly now: () => number
  readonly creator: () => { readonly id: string; readonly name: string } | undefined
}

/** Application-facing track library commands and selection policies. */
export class TrackLibraryFlow {
  private readonly selection: TrackSelectionFlow
  private readonly mutations: TrackLibraryMutations

  constructor(private readonly dependencies: TrackLibraryFlowDependencies) {
    this.mutations = new TrackLibraryMutations({
      library: dependencies.library,
      transactions: dependencies.transactions,
      editor: dependencies.editor,
      trackStore: dependencies.trackStore,
      snapshot: dependencies.snapshot,
      update: dependencies.update,
      now: dependencies.now,
      creator: dependencies.creator,
      librarySnapshot: () => this.librarySnapshot(),
      scoresForTracks: tracks => this.scoresForTracks(tracks),
    })
    this.selection = new TrackSelectionFlow({
      selectDrift: dependencies.selectDrift,
      library: dependencies.library,
      transactions: dependencies.transactions,
      editor: dependencies.editor,
      cupFlow: dependencies.cupFlow,
      nearbyFlow: dependencies.nearbyFlow,
      nearby: dependencies.nearby,
      geometry: dependencies.geometry,
      snapshot: dependencies.snapshot,
      update: dependencies.update,
      creator: dependencies.creator,
      librarySnapshot: () => this.librarySnapshot(),
      applyTrackMutation: (result, enterEditor) => this.applyTrackMutation(result, enterEditor),
    })
  }

  private get state(): AppSnapshot { return this.dependencies.snapshot() }

  private get library(): TrackLibraryService { return this.dependencies.library }

  dispatchTrackSharing(command: AppCommand): boolean {
    switch (command.type) {
      case 'open-track-market':
              if (this.state.mode === 'home' && (!this.dependencies.nearby || this.dependencies.nearby.snapshot().phase === 'idle')) {
                this.openTrackMarket()
              }
              break
      case 'open-track-publication':
        this.openPublication(command)
        break
      case 'open-track-share':
        this.openShare(command)
        break
      default:
        return false
    }
    return true
  }

  private openPublication(command: Extract<AppCommand, { type: 'open-track-publication' }>): void {
    const returnTo = this.state.overlay
    if (returnTo.type !== 'track-library' && returnTo.type !== 'editor-menu') return
    const track = returnTo.type === 'editor-menu' ? this.state.currentTrack : this.library.list().find(item => item.id === command.track.id)
    if (!track || isSeededTrack(track) || isSharedTrack(track)) return
    if (this.dependencies.trackStore.isLegacyDrift?.(track.id)) {
      this.dependencies.update({ ...this.state, notice: 'Save this Drift track in the editor, then finish a run to publish it.' })
      return
    }
    if (returnTo.type === 'editor-menu' && this.dependencies.editor.isDirty()) {
      this.dependencies.update({ ...this.state, notice: 'Save your track before publishing.' })
      return
    }
    this.dependencies.update({ ...this.state, overlay: { type: 'track-publication', track, returnTo }, notice: null })
  }

  private openShare(command: Extract<AppCommand, { type: 'open-track-share' }>): void {
    const returnTo = this.state.overlay
    if (returnTo.type !== 'track-library' && returnTo.type !== 'editor-menu' && returnTo.type !== 'results' && returnTo.type !== 'friends') return
    if (this.dependencies.trackStore.isLegacyDrift?.(command.track.id)) {
      this.dependencies.update({ ...this.state, notice: 'Save this Drift track in the editor before sharing it.' })
      return
    }
    if (isSeededTrack(command.track)) {
      this.dependencies.update({ ...this.state, notice: 'Built-in tracks cannot be shared.' })
      return
    }
    this.dependencies.update({ ...this.state, overlay: { type: 'track-share', track: command.track, challenge: command.challenge, friendId: command.friendId, returnTo }, notice: null })
  }

  dispatchLibraryNavigation(command: AppCommand): boolean {
    switch (command.type) {
      case 'select-track':
        this.selection.selectTrack(command.id)
        break
      case 'open-track-library':
        this.openLibrary(command)
        break
      case 'open-track-name':
        if (command.purpose === 'rename' && isSharedTrack(this.state.currentTrack)) {
          this.dependencies.update({ ...this.state, notice: SHARED_TRACK_READ_ONLY_MESSAGE })
          break
        }
        this.dependencies.update({
          ...this.state,
          overlay: {
            type: 'track-name',
            purpose: command.purpose,
            returnTo: this.overlayReturn(),
          },
          notice: null,
        })
        break
      case 'toggle-track-favorite':
        this.toggleFavorite(command.id)
        break
      case 'delete-track':
        this.requestDelete(command)
        break
      case 'confirm-track-delete': {
        const overlay = this.state.overlay
        if (overlay.type !== 'track-delete' || overlay.track.id !== command.id) break
        this.dependencies.update({ ...this.state, overlay: overlay.returnTo, notice: null })
        this.mutations.deleteTrack(command.id)
        break
      }
      default:
        return false
    }
    return true
  }

  private openLibrary(command: Extract<AppCommand, { type: 'open-track-library' }>): void {
    if (command.purpose === 'nearby-host' &&
        (this.state.overlay.type !== 'nearby' || this.dependencies.nearby?.snapshot().phase !== 'idle')) return
    const library = this.librarySnapshot()
    this.dependencies.update({
      ...this.state,
      ...(this.state.mode === 'race' ? { mode: 'home' as const, paused: false, cup: null } : {}),
      overlay: {
        type: 'track-library',
        purpose: command.purpose,
      },
      ...library,
      driftProblem: this.dependencies.trackStore.driftProblem?.(),
    })
  }

  private requestDelete(command: Extract<AppCommand, { type: 'delete-track' }>): void {
    const returnTo = this.state.overlay
    if (returnTo.type !== 'track-library' || !['edit', 'race'].includes(returnTo.purpose)) return
    const track = this.library.list().find(candidate => candidate.id === command.id)
    if (!track || isSeededTrack(track)) return
    this.dependencies.update({ ...this.state, overlay: { type: 'track-delete', track, returnTo }, notice: null })
  }

  private toggleFavorite(id: Extract<AppCommand, { type: 'toggle-track-favorite' }>['id']): void {
    if (this.state.overlay.type !== 'track-library') return
    const track = this.library.select(id) ??
      OFFICIAL_COURSES.find(({ track: candidate }) => candidate.id === id)?.track
    if (!track) return
    const previous = this.state.preferences.favoriteTrackIds ?? []
    const favoriteTrackIds = previous.includes(track.id)
      ? previous.filter((id) => id !== track.id)
      : [...previous, track.id]
    if (favoriteTrackIds.length > 256) {
      this.dependencies.update({ ...this.state, notice: 'You can favorite up to 256 tracks.' })
      return
    }
    const preferences = { ...this.state.preferences, favoriteTrackIds }
    if (!this.dependencies.preferencesStore.save(preferences)) {
      this.dependencies.update({ ...this.state, notice: 'Could not save track favorites on this device.' })
      return
    }
    this.dependencies.update({ ...this.state, preferences, notice: null })

  }

  dispatchLibraryMutation(command: AppCommand): boolean {
    switch (command.type) {
      case 'select-track-for-edit':
        this.selection.selectTrackForEdit(command.id)
        return true
      case 'select-track-for-race':
        this.selectTrackForRace(command.id)
        return true
      default:
        return this.mutations.dispatch(command)
    }
  }

  applyTrackMutation(result: TrackMutationResult, enterEditor: boolean): void {
    this.mutations.applyTrackMutation(result, enterEditor)
  }

  private openTrackMarket(): void {
    const origin = this.state.overlay
    if (origin.type === 'track-library' && origin.purpose === 'race') {
      this.dependencies.update({ ...this.state, overlay: { type: 'track-market', returnTo: 'race-library' }, notice: null })
    } else if (origin.type === 'none' || origin.type === 'nearby') {
      const overlay = origin.type === 'none' ? { type: 'track-market' as const, returnTo: 'home' as const } : { type: 'track-market' as const }
      this.dependencies.update({ ...this.state, overlay, ...this.librarySnapshot(), notice: null })
    }
  }

  private overlayReturn(): OverlayReturn {
    const overlay = this.state.overlay
    if (overlay.type === 'track-library') return overlay
    if (overlay.type === 'editor-menu' || overlay.type === 'editor-exit') return overlay
    return { type: 'none' }
  }

  scoresForTracks(
    tracks: readonly Track[],
  ): Readonly<Record<string, readonly ScoreEntry[]>> {
    return collectTrackScores(
      tracks,
      OFFICIAL_COURSES.map(({ track }) => track),
      this.dependencies.scoreStore,
    )
  }

  librarySnapshot(): Pick<
    AppSnapshot,
    'tracks' | 'scoresByTrack'
  > {
    const tracks = this.library.list()
    return {
      tracks,
      scoresByTrack: this.scoresForTracks(tracks),
    }
  }

  selectTrackForRace(id: TrackId): void {
    this.selection.selectTrackForRace(id)
  }

  selectSoloRaceTrack(track: Track, preferences = this.state.preferences): void {
    this.selection.selectSoloRaceTrack(track, preferences)
  }

  openEditor(): void {
    this.selection.openEditor()
  }
}

import type { AppCommand, AppSnapshot, OverlayReturn } from '@/application/appState'
import type { Track, TrackId } from '@/domain/model'
import type { PreferencesStore, ScoreEntry, ScoreStore, TrackStore } from '@/application/ports/storage'
import type { TrackGeometryService } from '@/domain/track/trackGeometryService'
import type { NearbyRace } from '@/application/multiplayer/nearbyRace'
import type { NearbyGameCoordinator } from '@/application/multiplayer/nearbyGameCoordinator'
import type { EditorGameCoordinator } from '@/application/editor/editorGameCoordinator'
import type { CupFlow } from '@/application/race/cupFlow'
import { DEFAULT_CUP_TRACK_IDS } from '@/application/race/circuitCup'
import { decideTrackSelection, raceSetupFromSelection, type TrackSelectionDecision } from '@/application/race/trackSelectionPolicy'
import { collectTrackScores } from '@/application/race/trackScoreCollection'
import { OFFICIAL_COURSES } from '@/domain/track/officialCircuits'
import { DEFAULT_WEATHER } from '@/domain/race/weather'
import { validateTrack } from '@/domain/track/trackValidation'
import { isSeededTrack } from '@/domain/track/trackCreator'
import { isSharedTrack, SHARED_TRACK_READ_ONLY_MESSAGE } from '@/domain/track/trackAccess'
import { createEditorState } from '@/domain/editor/editorState'
import type { TrackLibraryService, TrackMutationResult } from './trackLibraryService'
import type { TrackLibraryTransactions } from './trackLibraryTransactions'

interface TrackLibraryFlowDependencies {
  readonly library: TrackLibraryService
  readonly transactions: Pick<TrackLibraryTransactions, 'completePersistence' | 'importTrack'>
  readonly editor: Pick<EditorGameCoordinator, 'isDirty' | 'startDraft' | 'discardPendingSave'>
  readonly cupFlow: () => Pick<CupFlow, 'setCupLineup'>
  readonly nearbyFlow: () => Pick<NearbyGameCoordinator, 'selectNearbyRematch' | 'selectNearbyHost'>
  readonly nearby: NearbyRace | undefined
  readonly preferencesStore: PreferencesStore
  readonly trackStore: Pick<TrackStore, 'failureReason'>
  readonly scoreStore: ScoreStore
  readonly geometry: TrackGeometryService
  readonly snapshot: () => AppSnapshot
  readonly update: (state: AppSnapshot) => void
  readonly now: () => number
  readonly creator: () => { readonly id: string; readonly name: string } | undefined
}

/** Application-facing track library commands and selection policies. */
export class TrackLibraryFlow {
  constructor(private readonly dependencies: TrackLibraryFlowDependencies) {}

  private get state(): AppSnapshot { return this.dependencies.snapshot() }

  private get library(): TrackLibraryService { return this.dependencies.library }

  dispatchTrackSharing(command: AppCommand): boolean {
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
              if (returnTo.type === 'editor-menu' && this.dependencies.editor.isDirty()) {
                this.dependencies.update({ ...this.state, notice: 'Save your track before publishing.' })
                break
              }
              this.dependencies.update({ ...this.state, overlay: { type: 'track-publication', track, returnTo }, notice: null })
              break
            }
      case 'open-track-share': {
              const returnTo = this.state.overlay
              if (returnTo.type !== 'track-library' && returnTo.type !== 'editor-menu' && returnTo.type !== 'results' && returnTo.type !== 'friends') break
              if (isSeededTrack(command.track)) {
                this.dependencies.update({ ...this.state, notice: 'Built-in tracks cannot be shared.' })
                break
              }
              this.dependencies.update({ ...this.state, overlay: { type: 'track-share', track: command.track, challenge: command.challenge, friendId: command.friendId, returnTo }, notice: null })
              break
            }
      default:
        return false
    }
    return true
  }

  dispatchLibraryNavigation(command: AppCommand): boolean {
    switch (command.type) {
      case 'select-track':
        this.selectTrack(command.id)
        break
      case 'open-track-library': {
        if (command.purpose === 'nearby-host' &&
            (this.state.overlay.type !== 'nearby' || this.dependencies.nearby?.snapshot().phase !== 'idle')) break
        const library = this.librarySnapshot()
        this.dependencies.update({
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
          this.dependencies.update({ ...this.state, notice: 'You can favorite up to 256 tracks.' })
          break
        }
        const preferences = { ...this.state.preferences, favoriteTrackIds }
        if (!this.dependencies.preferencesStore.save(preferences)) {
          this.dependencies.update({ ...this.state, notice: 'Could not save track favorites on this device.' })
          break
        }
        this.dependencies.update({ ...this.state, preferences, notice: null })
        break
      }
      case 'delete-track': {
        const returnTo = this.state.overlay
        if (returnTo.type !== 'track-library' ||
            (returnTo.purpose !== 'edit' && returnTo.purpose !== 'race')) break
        const track = this.library.list().find(candidate => candidate.id === command.id)
        if (!track || isSeededTrack(track)) break
        this.dependencies.update({ ...this.state, overlay: { type: 'track-delete', track, returnTo }, notice: null })
        break
      }
      case 'confirm-track-delete': {
        const overlay = this.state.overlay
        if (overlay.type !== 'track-delete' || overlay.track.id !== command.id) break
        this.dependencies.update({ ...this.state, overlay: overlay.returnTo, notice: null })
        this.deleteTrack(command.id)
        break
      }
      default:
        return false
    }
    return true
  }

  dispatchLibraryMutation(command: AppCommand): boolean {
    switch (command.type) {
      case 'set-track-tags':
        if (this.state.overlay.type === 'track-library' && this.state.overlay.purpose === 'edit') {
          this.dependencies.transactions.completePersistence(this.library.setTags(command.id, command.tags), result => {
            if (!result.ok) {
              this.dependencies.update({ ...this.state, notice: result.message })
              return
            }
            this.dependencies.update({ ...this.state, tracks: this.library.list(), notice: null })
          })
        }
        break
      case 'start-track-draft':
        this.dependencies.editor.startDraft()
        break
      case 'create-track':
        this.dependencies.transactions.completePersistence(this.library.create(command.name, this.dependencies.creator()), result => this.applyTrackMutation(result, true))
        break
      case 'rename-track':
        if (this.state.currentTrack) {
          const mutation = this.state.mode === 'editor'
            ? this.library.renameDraft(this.state.currentTrack, command.name)
            : this.library.rename(this.state.currentTrack.id, command.name)
          this.dependencies.transactions.completePersistence(mutation, result => {
            if (!result.ok) {
              this.dependencies.update({ ...this.state, notice: result.message })
            } else {
              const track = this.state.mode === 'editor'
                ? { ...result.track, updatedAt: this.dependencies.now() }
                : result.track
              this.dependencies.update({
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
        this.dependencies.transactions.importTrack(command.content, command.preserveUi)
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

  private selectTrack(id: TrackId): void {
    const track = this.library.select(id)
    if (!track) return
    this.dependencies.editor.discardPendingSave()
    this.dependencies.update({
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
      this.dependencies.transactions.completePersistence(this.library.forkSeededForEdit(source, this.dependencies.creator()), result => this.applyTrackMutation(result, true))
      return
    }
    const track = source
    this.dependencies.editor.discardPendingSave()
    const library = this.librarySnapshot()
    this.dependencies.update({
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

  selectTrackForRace(id: TrackId): void {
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
        this.dependencies.update({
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
        this.dependencies.nearbyFlow().selectNearbyRematch(track)
        return
      case 'nearby-host':
        this.dependencies.nearbyFlow().selectNearbyHost(track, decision.available)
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
      this.dependencies.update({ ...this.state, overlay: cupOverlay, notice: 'Cup is limited to 12 races.' })
      return
    }
    this.dependencies.cupFlow().setCupLineup([...lineup, track.id])
    this.dependencies.update({ ...this.state, overlay: cupOverlay })
  }

  selectSoloRaceTrack(track: Track, preferences = this.state.preferences): void {
    this.dependencies.editor.discardPendingSave()
    this.dependencies.update({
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

  applyTrackMutation(
    result: TrackMutationResult,
    enterEditor: boolean,
  ): void {
    if (!result.ok) {
      this.dependencies.update({ ...this.state, notice: result.message })
      return
    }
    this.dependencies.editor.discardPendingSave()
    const library = this.librarySnapshot()
    this.dependencies.update({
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
    this.dependencies.transactions.completePersistence(this.library.delete(id), deleted => {
      if (!deleted) {
        const conflict = this.dependencies.trackStore.failureReason?.() === 'track_conflict'
        this.dependencies.update({ ...this.state, notice: conflict
          ? 'This track changed in another window. Refresh the page before deleting it.'
          : 'Track could not be deleted.' })
        return
      }
      if (this.state.currentTrack?.id === id) {
        this.dependencies.editor.discardPendingSave()
      }
      const tracks = this.library.list()
      const currentTrack =
        this.state.currentTrack?.id === id
          ? (tracks[0] ?? null)
          : this.state.currentTrack
      this.dependencies.update({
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

  openEditor(): void {
    if (this.state.currentTrack && !isSharedTrack(this.state.currentTrack) && isSeededTrack(this.state.currentTrack)) {
      this.dependencies.transactions.completePersistence(this.library.forkSeededForEdit(this.state.currentTrack, this.dependencies.creator()), copy => this.applyTrackMutation(copy, true))
      return
    }
    this.dependencies.update({ ...this.state, cup: null, mode: 'editor', paused: false, overlay: { type: 'none' }, notice: null })
  }
}

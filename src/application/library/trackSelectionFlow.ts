import { DRIFT_PRACTICE } from '@/application/race/driftPractice'
import { friendChallengeSetup } from '@/application/race/friendChallengeSetup'
import type { AppSnapshot } from '@/application/appState'
import { clearSceneryCopy } from '@/application/editor/editorUiReducer'
import type { Track, TrackId } from '@/domain/model'
import type { TrackGeometryService } from '@/domain/track/trackGeometryService'
import type { NearbyRace } from '@/application/multiplayer/nearbyRace'
import type { NearbyGameCoordinator } from '@/application/multiplayer/nearbyGameCoordinator'
import type { EditorGameCoordinator } from '@/application/editor/editorGameCoordinator'
import type { CupFlow } from '@/application/race/cupFlow'
import { DEFAULT_CUP_TRACK_IDS } from '@/application/race/circuitCup'
import { decideTrackSelection, raceSetupFromSelection, type TrackSelectionDecision } from '@/application/race/trackSelectionPolicy'
import { OFFICIAL_COURSES } from '@/domain/track/officialCircuits'
import { DEFAULT_WEATHER } from '@/domain/race/weather'
import { validateTrack } from '@/domain/track/trackValidation'
import { isSeededTrack } from '@/domain/track/trackCreator'
import { isSharedTrack } from '@/domain/track/trackAccess'
import { createEditorState } from '@/domain/editor/editorState'
import type { TrackLibraryService, TrackMutationResult } from './trackLibraryService'
import type { TrackLibraryTransactions } from './trackLibraryTransactions'

interface TrackSelectionDependencies {
  readonly selectDrift?: ((track: Track) => void) | undefined
  readonly library: Pick<TrackLibraryService, 'select' | 'forkSeededForEdit'>
  readonly transactions: Pick<TrackLibraryTransactions, 'completePersistence'>
  readonly editor: Pick<EditorGameCoordinator, 'discardPendingSave'>
  readonly cupFlow: () => Pick<CupFlow, 'setCupLineup'>
  readonly nearbyFlow: () => Pick<NearbyGameCoordinator, 'selectNearbyRematch' | 'selectNearbyHost'>
  readonly nearby: Pick<NearbyRace, 'snapshot'> | undefined
  readonly geometry: TrackGeometryService
  readonly snapshot: () => AppSnapshot
  readonly update: (state: AppSnapshot) => void
  readonly creator: () => { readonly id: string; readonly name: string } | undefined
  readonly librarySnapshot: () => Pick<AppSnapshot, 'tracks' | 'scoresByTrack'>
  readonly applyTrackMutation: (result: TrackMutationResult, enterEditor: boolean) => void
}

function editorRaceSelection(state: AppSnapshot, track: Track): AppSnapshot['raceAgainSelection'] {
  const car = state.editorUi.testCar
  if (!car || state.mode !== 'editor' || state.currentTrack?.id !== track.id || state.overlay.type === 'track-library') return
  const { difficulty, raceMode, raceLaps } = state.preferences
  return { trackId: track.id, choices: { car, difficulty, ...(raceMode && { raceMode }), ...(raceLaps && { raceLaps }) } }
}

/** Owns selecting a track for the editor, solo race, cup or Nearby session. */
export class TrackSelectionFlow {
  constructor(private readonly dependencies: TrackSelectionDependencies) {}

  private get state(): AppSnapshot { return this.dependencies.snapshot() }
  private get library(): TrackSelectionDependencies['library'] { return this.dependencies.library }

  selectTrack(id: TrackId): void {
    const track = this.library.select(id)
    if (!track) return
    this.dependencies.editor.discardPendingSave()
    this.dependencies.update({
      ...this.state,
      currentTrack: track,
      editorUi: clearSceneryCopy(this.state.editorUi),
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

  selectTrackForEdit(id: TrackId): void {
    const source = this.library.select(id)
    if (!source) return
    if (!isSharedTrack(source) && isSeededTrack(source)) {
      this.dependencies.transactions.completePersistence(this.library.forkSeededForEdit(source, this.dependencies.creator()), result => this.dependencies.applyTrackMutation(result, true))
      return
    }
    const track = source
    this.dependencies.editor.discardPendingSave()
    const library = this.dependencies.librarySnapshot()
    this.dependencies.update({
      ...this.state,
      mode: 'editor',
      paused: false,
      overlay: { type: 'none' },
      currentTrack: track,
      ...library,
      editorUi: clearSceneryCopy(this.state.editorUi),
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
    const overlay = this.state.overlay
    const purpose = overlay.type === 'track-library' ? overlay.purpose : undefined
    const nearby = purpose === 'nearby-host' || purpose === 'nearby'
    const practice = nearby ? DRIFT_PRACTICE.find(entry => entry.id === id) : undefined
    const track = practice ?? this.resolveTrack(id)
    if (!track || (track.drift && purpose === 'cup')) return
    if (track.drift && !nearby) this.dependencies.selectDrift?.(track)
    else this.selectRace(track)
  }

  private resolveTrack(id: TrackId) {
    return OFFICIAL_COURSES.find(entry => entry.track.id === id)?.track ?? this.library.select(id)
  }

  private selectRace(track: Track) {
    const { path } = this.dependencies.geometry.get(track)
    const validation = validateTrack(track, path.totalLength, path)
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
          ...this.dependencies.librarySnapshot(),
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
    if (track.drift) {
      this.dependencies.selectDrift?.(track)
      return
    }
    const locked = friendChallengeSetup(track)
    this.dependencies.editor.discardPendingSave()
    this.dependencies.update({
      ...this.state,
      overlay: raceSetupFromSelection(this.state.overlay),
      raceAgainSelection: locked ? undefined : editorRaceSelection(this.state, track),
      preferences: locked ? { ...preferences, car: locked.car, raceMode: locked.mode, raceLaps: locked.laps } : preferences,
      currentTrack: track,
      ...this.dependencies.librarySnapshot(),
      editor: createEditorState(track.points, track.trees, track.start, track.terrain, track),
      raceLighting: locked?.lighting ?? track.lighting,
      raceWeather: locked?.weather ?? DEFAULT_WEATHER,
      notice: null,
    })
  }

  openEditor(): void {
    if (this.state.currentTrack && !isSharedTrack(this.state.currentTrack) && isSeededTrack(this.state.currentTrack)) {
      this.dependencies.transactions.completePersistence(this.library.forkSeededForEdit(this.state.currentTrack, this.dependencies.creator()), copy => this.dependencies.applyTrackMutation(copy, true))
      return
    }
    this.dependencies.update({ ...this.state, cup: null, mode: 'editor', paused: false, overlay: { type: 'none' }, notice: null })
  }
}

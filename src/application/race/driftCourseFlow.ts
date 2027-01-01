import { withDriftBests } from './driftBests'
import type { AppCommand, AppSnapshot, DriftDraft, DriftOverlay } from '../appState'
import type { DriftBestStore } from '../ports/driftBestStore'
import { isCarId, isLightingMode, type CarId, type Track } from '@/domain/model'
import { isWeatherId } from '@/domain/race/weather'
import { circuit, sprint, type Layout } from '@/domain/race/driftLayouts'
import { driftRoadIssue, layoutFromRoad } from '@/domain/track/driftTrack'
import { createEditorState } from '@/domain/editor/editorState'
import { driftPresentation } from '../editor/driftDraft'

interface Dependencies {
  readonly play: (state: AppSnapshot, draft: DriftDraft) => void
  readonly bests: DriftBestStore | undefined
  readonly owner: () => string | undefined
  readonly epoch: () => number | undefined
  readonly available: (state: AppSnapshot) => boolean
  readonly trackLibrary: () => Pick<AppSnapshot, 'tracks' | 'scoresByTrack'>
  readonly update: (state: AppSnapshot) => void
  readonly snapshot: () => AppSnapshot
  readonly startDraft: (layout: Layout) => void
  readonly editTrack: (track: Track) => void
}

/** Drift adapts the library's selection to a scoring session. All mutations use the shared editor. */
export class DriftCourseFlow {
  private owner: string | undefined
  private epoch: number | undefined

  constructor(private readonly deps: Dependencies) {
    this.rememberAccount()
  }

  private rememberAccount() {
    this.owner = this.deps.owner()
    this.epoch = this.deps.epoch()
  }

  expired(): boolean {
    return this.owner !== this.deps.owner() || this.epoch !== this.deps.epoch()
  }

  project(state: AppSnapshot): AppSnapshot {
    if (this.expired()) {
      this.rememberAccount()
      return this.refreshOwner(state)
    }
    return driftPresentation(state, this.deps.snapshot())
  }

  private refreshOwner(state: AppSnapshot): AppSnapshot {
    const library = this.deps.trackLibrary()
    const overlay = state.overlay
    const privateScreen = state.currentTrack?.drift || state.driftEditor || overlay.type === 'drift' ||
      (overlay.type === 'garage' && overlay.returnTo === 'drift') || ('track' in overlay && overlay.track?.drift)
    if (!privateScreen) return { ...state, ...library, driftProblem: undefined }
    return { ...state, ...library, mode: 'home', overlay: { type: 'none' }, currentTrack: null,
      editor: createEditorState(), driftEditor: undefined, driftProblem: undefined, notice: null }
  }

  openEditor(state: AppSnapshot) {
    this.show(state, { type: 'drift' })
  }

  private show(state: AppSnapshot, overlay: AppSnapshot['overlay']) {
    this.deps.update({ ...state, overlay, notice: null })
  }

  selectTrack(track: Track) {
    const state = this.deps.snapshot()
    if (!this.owner || this.expired() || !track.drift) return
    const issue = driftRoadIssue(track, track.drift)
    if (issue) return this.deps.update({ ...state, notice: issue })
    const layout = layoutFromRoad(track, track.drift)
    const course = { id: track.id, name: track.name, revision: track.raceRevision ?? track.updatedAt, layout }
    this.solo({ ...state, mode: 'home', currentTrack: track, ...this.deps.trackLibrary(),
      editor: createEditorState(track.points, track.trees, track.start, track.terrain, track) }, { type: 'drift', course, layout })
  }

  private solo(state: AppSnapshot, selection: DriftOverlay) {
    if (!this.owner) return
    this.show(state, withDriftBests({ ...selection, solo: true, source: 'race' }, this.owner, state.preferences, this.deps.bests))
  }

  private staleCommand(state: AppSnapshot): boolean {
    if (this.expired()) {
      const stale = !!state.driftEditor || state.overlay.type === 'drift' || state.overlay.type === 'track-library' ||
        state.overlay.type === 'track-name' || state.currentTrack?.drift !== undefined
      this.deps.update(state)
      if (stale) return true
    }
    return false
  }

  dispatch(state: AppSnapshot, command: AppCommand): boolean {
    if (this.staleCommand(state)) return true
    if (state.driftEditor && this.editorCommand(state, state.driftEditor, command)) return true
    if (command.type === 'draw-drift-course' || command.type === 'new-drift-course') {
      this.beginCourse(state, command)
      return true
    }
    return this.dispatchOverlay(state, command)
  }

  private dispatchOverlay(state: AppSnapshot, command: AppCommand) {
    const { overlay } = state
    switch (command.type) {
      case 'edit-drift-course':
        if (overlay.type === 'drift') this.edit(state, overlay, command.car)
        return true
      case 'set-drift-lighting':
      case 'set-drift-weather':
        if (overlay.type === 'drift') this.setPresentation(state, overlay, command)
        return true
      case 'prepare-drift':
        if (overlay.type === 'drift') this.prepare(state, overlay)
        return true
      case 'close-overlay':
        if (overlay.type !== 'drift' || !overlay.solo) return false
        this.show({ ...state, ...this.deps.trackLibrary() }, { type: 'track-library', purpose: 'race' })
        return true
      default: return false
    }
  }

  private beginCourse(state: AppSnapshot, command: Extract<AppCommand, { type: 'draw-drift-course' | 'new-drift-course' }>) {
    const layout = command.route === 'circuit' ? circuit : sprint
    if (command.type === 'new-drift-course') this.practice(state, layout)
    else if (this.owner && state.overlay.type === 'track-name' && state.overlay.purpose === 'create') {
      this.deps.startDraft({ ...layout, points: [] })
    }
  }

  private setPresentation(state: AppSnapshot, overlay: DriftOverlay,
    command: Extract<AppCommand, { type: 'set-drift-lighting' | 'set-drift-weather' }>): void {
    if (!overlay.solo || overlay.result || !this.owner || !isCarId(command.car) || !this.deps.available(state)) return
    if (command.type === 'set-drift-lighting' && isLightingMode(command.lighting)) {
      this.show(state, { ...overlay, car: command.car, lighting: command.lighting })
    } else if (command.type === 'set-drift-weather' && isWeatherId(command.weather)) {
      this.show(state, { ...overlay, car: command.car, weather: command.weather })
    }
  }

  private prepare(state: AppSnapshot, overlay: DriftOverlay) {
    const { result, ...selection } = overlay
    if (result && overlay.solo) this.show(state, selection)
  }

  private practice(state: AppSnapshot, layout: Layout) {
    const { overlay } = state
    if (!this.owner || overlay.type !== 'track-library' || !this.deps.available(state)) return
    if (overlay.purpose === 'edit') this.deps.startDraft(layout)
    if (overlay.purpose === 'race') this.solo(state, { type: 'drift', layout })
  }

  private edit(state: AppSnapshot, overlay: DriftOverlay, car: CarId) {
    if (!isCarId(car) || !this.deps.available(state)) return
    if (overlay.course) {
      const track = state.currentTrack
      if (!track?.drift || track.id !== overlay.course.id) return
      this.deps.editTrack(track)
    } else this.deps.startDraft(overlay.layout ?? sprint)
    const next = this.deps.snapshot()
    if (next.driftEditor) this.deps.update({ ...next, editorUi: { ...next.editorUi, testCar: car } })
  }

  private editorCommand(state: AppSnapshot, draft: DriftDraft, command: AppCommand) {
    if (command.type !== 'test-drive-editor') return false
    if (state.editor.gestureStart || draft.issue || !this.deps.available(state)) return true
    if (state.overlay.type === 'editor-menu') this.show(state, { type: 'none' })
    const next = this.deps.snapshot()
    if (next.overlay.type === 'none') this.deps.play(next, draft)
    return true
  }
}

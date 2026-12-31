import type { AppCommand, AppOverlay, AppSnapshot, DriftLibraryOverlay } from '../appState'
import type { SavedDriftCourse } from '../ports/driftCourseStore'
import { reduceEditorUi } from './editorUiReducer'
import { createEditorState, patchEditorState } from '@/domain/editor/editorState'
import { layoutIssue } from '@/domain/editor/driftDrawing'
import { editDriftRoad } from '@/domain/editor/driftRoadEdit'
import { isCarId, type CarId } from '@/domain/model'
import type { EditorTool } from '@/domain/editor/editorGeometry'
import { driftDraftTrack, MAX_DRIFT_SECONDS, MIN_DRIFT_SECONDS, type Layout } from '@/domain/race/driftLayouts'
import { isRaceLapCount } from '@/domain/race/raceLaps'

export type DriftExit = 'home' | 'library'
export interface DriftDraft {
  readonly source: DriftLibraryOverlay['source']
  readonly course?: SavedDriftCourse
  readonly car: CarId
  readonly seconds: number
  readonly laps: number
  readonly initial: Layout
  readonly issue: string | undefined
  readonly exit?: DriftExit | undefined
  readonly previous: Pick<AppSnapshot, 'editor' | 'currentTrack' | 'editorUi'>
}

export function driftTool(tool: EditorTool): boolean {
  return ['draw', 'select', 'insert', 'pan', 'erase'].includes(tool)
}

export function beginDriftDraft(state: AppSnapshot, source: DriftDraft['source'], layout: Layout,
  course?: SavedDriftCourse, car = state.preferences.car): AppSnapshot {
  const name = course?.name ?? (layout.routeKind === 'circuit' ? 'Circuit' : 'Point to point')
  const track = driftDraftTrack(layout, name)
  const previous = { currentTrack: state.currentTrack, editor: state.editor, editorUi: state.editorUi }
  const draft: DriftDraft = { previous, source, car, initial: layout, seconds: layout.seconds, laps: layout.laps,
    ...(course ? { course } : {}), issue: layoutIssue(layout) }
  return { ...state, mode: 'editor', currentTrack: track, driftEditor: draft, notice: null, overlay: { type: 'none' },
    editor: createEditorState(layout.points, [], track.start, track.terrain, { routeKind: layout.routeKind, environmentId: 'cityscape' }),
    editorUi: { tool: 'draw', surface: 'street', grid: false, terrainBrush: state.editorUi.terrainBrush,
      structure: 'overpass', selectedCrossing: null, selectedPoint: null, cameraRequest: null } }
}

export function driftLayout(state: Pick<AppSnapshot, 'editor'>, draft: DriftDraft): Layout {
  return { points: state.editor.points, routeKind: state.editor.routeKind, seconds: draft.seconds, laps: draft.laps }
}

export function driftDirty(state: AppSnapshot, draft: DriftDraft) {
  const { points, seconds, laps } = draft.initial
  return seconds !== draft.seconds || laps !== draft.laps || points.length !== state.editor.points.length ||
    points.some((point, i) => point.x !== state.editor.points[i]?.x || point.y !== state.editor.points[i]?.y)
}

export function exitDriftDraft(state: AppSnapshot, draft: DriftDraft): AppSnapshot {
  return { ...state, ...draft.previous, driftEditor: undefined, mode: 'home', overlay: { type: 'none' }, notice: null }
}

function updateDraft(state: AppSnapshot, draft: DriftDraft, editor = state.editor): AppSnapshot {
  const issue = editor.gestureStart ? draft.issue : layoutIssue(driftLayout({ editor }, draft))
  return { ...state, editor, driftEditor: issue === draft.issue ? draft : { ...draft, issue },
    currentTrack: state.currentTrack && editor.points !== state.editor.points ? { ...state.currentTrack, points: editor.points } : state.currentTrack,
    notice: null }
}

function changeRules(state: AppSnapshot, draft: DriftDraft, command: Extract<AppCommand, {type: 'set-drift-rules'}>) {
  const { seconds, laps } = command
  if (!Number.isInteger(seconds) || seconds < MIN_DRIFT_SECONDS || seconds > MAX_DRIFT_SECONDS ||
    !isRaceLapCount(laps) || (state.editor.routeKind !== 'circuit' && laps !== 1)) {
    return { ...state, notice: 'Invalid Drift course layout. Check the time and lap count.' }
  }
  return updateDraft(state, { ...draft, seconds, laps })
}

function editRoad(state: AppSnapshot, draft: DriftDraft, command: AppCommand): AppSnapshot {
  if (state.overlay.type !== 'none') return state
  if (command.type === 'editor' || command.type === 'reverse-drift') {
    const editor = editDriftRoad(state.editor, command.type === 'editor' ? command.command : command)
    return editor === state.editor ? state : updateDraft(state, draft, editor)
  }
  if (command.type === 'set-editor-tool' && !driftTool(command.tool)) return state
  if (command.type === 'set-editor-tool' || command.type === 'select-editor-point' ||
    command.type === 'toggle-editor-grid' || command.type === 'request-editor-camera') {
    return { ...state, editorUi: reduceEditorUi(state.editorUi, command, 'cityscape'), notice: null }
  }
  return state
}

export function changeDriftDraft(state: AppSnapshot, draft: DriftDraft, command: AppCommand): AppSnapshot {
  const show = (overlay: AppOverlay) => ({ ...state, overlay, notice: null })
  switch (command.type) {
    case 'open-editor-menu': return show({ type: 'drift-tools' })
    case 'save-current-track': return show({ type: 'drift-save' })
    case 'close-overlay': return { ...show({ type: 'none' }), driftEditor: { ...draft, exit: undefined } }
    case 'set-drift-rules': return changeRules(state, draft, command)
    case 'select-drift-car': return isCarId(command.car) ? { ...state, driftEditor: { ...draft, car: command.car } } : state
    case 'reset-drift': {
      const { points, laps, seconds } = draft.initial
      return updateDraft(show({ type: 'none' }), { ...draft, seconds, laps, exit: undefined }, patchEditorState(state.editor, { points }))
    }
    default: return editRoad(state, draft, command)
  }
}

import type { AppCommand, AppOverlay, AppSnapshot, DriftDraft } from '../appState'
import type { SavedDriftCourse } from '../ports/driftCourseStore'
import { driftAppearance } from '@/domain/race/driftAppearance'
import { editorControlsAfterEdit } from './editorCommandProjection'
import { projectEditableTrack } from './editorSession'
import { isEditorUiCommand, reduceEditorUi, type EditorUiCommand } from './editorUiReducer'
import { createEditorState, patchEditorState } from '@/domain/editor/editorState'
import { layoutIssue } from '@/domain/editor/driftDrawing'
import { applyDriftEdit } from '@/domain/editor/driftRoadEdit'
import { isCarId } from '@/domain/model'
import type { EditorTool } from '@/domain/editor/editorGeometry'
import { driftDraftTrack, MAX_DRIFT_SECONDS, MIN_DRIFT_SECONDS, type Layout } from '@/domain/race/driftLayouts'
import { isRaceLapCount } from '@/domain/race/raceLaps'

export function driftTool(tool: EditorTool): boolean {
  return ['draw', 'select', 'insert', 'texture', 'zone', 'pan', 'tree', 'erase'].includes(tool)
}

export function beginDriftDraft(state: AppSnapshot, source: DriftDraft['source'], layout: Layout,
  course?: SavedDriftCourse, car = state.preferences.car): AppSnapshot {
  const name = course?.name ?? (layout.routeKind === 'circuit' ? 'Circuit' : 'Point to point')
  const track = driftDraftTrack(layout, name)
  const previous = { currentTrack: state.currentTrack, editor: state.editor, editorUi: state.editorUi }
  const draft: DriftDraft = { previous, source, car, initial: layout, seconds: layout.seconds, laps: layout.laps,
    ...(course ? { course } : {}), issue: layoutIssue(layout) }
  return { ...state, mode: 'editor', currentTrack: track, driftEditor: draft, notice: null, overlay: { type: 'none' },
    editor: createEditorState(layout.points, track.trees, track.start, track.terrain, track),
    editorUi: { tool: 'draw', surface: 'street', grid: false, terrainBrush: state.editorUi.terrainBrush,
      structure: 'overpass', selectedCrossing: null, selectedPoint: null, cameraRequest: null } }
}

export function driftLayout(state: Pick<AppSnapshot, 'editor'>, draft: DriftDraft): Layout {
  return { ...driftAppearance(state.editor), points: state.editor.points, routeKind: state.editor.routeKind, seconds: draft.seconds, laps: draft.laps }
}

export function driftDirty(state: AppSnapshot, draft: DriftDraft) {
  const { points, seconds, laps } = draft.initial
  return seconds !== draft.seconds || laps !== draft.laps || points.length !== state.editor.points.length ||
    points.some((point, i) => point.x !== state.editor.points[i]?.x || point.y !== state.editor.points[i]?.y) ||
    JSON.stringify(driftAppearance(draft.initial)) !== JSON.stringify(driftAppearance(state.editor))
}

export function exitDriftDraft(state: AppSnapshot, draft: DriftDraft): AppSnapshot {
  return { ...state, ...draft.previous, driftEditor: undefined, mode: 'home', overlay: { type: 'none' }, notice: null }
}

function updateDraft(state: AppSnapshot, draft: DriftDraft, editor = state.editor): AppSnapshot {
  // Only recompute the corridor after a road gesture or rule change, never on brush moves.
  const check = !editor.gestureStart && (editor.points !== state.editor.points ||
    state.editor.gestureStart?.points !== undefined || state.driftEditor !== draft)
  const issue = check ? layoutIssue({ points: editor.points, routeKind: editor.routeKind,
    seconds: draft.seconds, laps: draft.laps }) : draft.issue
  const current = state.currentTrack
  const currentTrack = current && state.editor !== editor ? projectEditableTrack(current, editor, {
    raceChanged: false, raceRevision: current.raceRevision ?? 1, updatedAt: current.updatedAt,
  }) : current
  return { ...state, currentTrack, editor, driftEditor: issue === draft.issue ? draft : { ...draft, issue }, notice: null }
}

function changeRules(state: AppSnapshot, draft: DriftDraft, command: Extract<AppCommand, {type: 'set-drift-rules'}>) {
  const { seconds, laps } = command
  if (!Number.isInteger(seconds) || seconds < MIN_DRIFT_SECONDS || seconds > MAX_DRIFT_SECONDS ||
    !isRaceLapCount(laps) || (state.editor.routeKind !== 'circuit' && laps !== 1)) {
    return { ...state, notice: 'Invalid Drift course layout. Check the time and lap count.' }
  }
  return updateDraft(state, { ...draft, seconds, laps })
}

const DRIFT_CONTROLS = new Set<EditorUiCommand['type']>([
  'set-editor-tool', 'select-editor-point', 'toggle-editor-grid', 'request-editor-camera',
  'set-editor-scenery', 'set-editor-scenery-copy', 'select-editor-scenery', 'set-editor-texture',
  'set-editor-zone', 'set-editor-zone-edit-mode', 'select-editor-zone',
])

type DraftCommand = Extract<AppCommand, { type: 'editor' | 'reverse-drift' }>

function editCourse(state: AppSnapshot, draft: DriftDraft, command: DraftCommand): AppSnapshot {
  const edit = command.type === 'editor' ? command.command : command
  const { state: editor, rejection } = applyDriftEdit(state.editor, edit)
  if (rejection) return { ...state, notice: rejection.message }
  if (editor === state.editor) return state
  const controls = edit.type === 'reverse-drift' ? state.editorUi : editorControlsAfterEdit(state, editor, edit.type)
  const editorUi = edit.type === 'expand'
    ? reduceEditorUi(controls, { type: 'request-editor-camera', action: 'fit' }, editor.environmentId)
    : controls
  return updateDraft({ ...state, editorUi }, draft, editor)
}

function editDraft(state: AppSnapshot, draft: DriftDraft, command: AppCommand): AppSnapshot {
  if (state.overlay.type === 'drift-tools' && command.type === 'editor' && command.command.type === 'set-environment') {
    return editCourse(state, draft, command)
  }
  if (state.overlay.type !== 'none') return state
  if (command.type === 'editor' || command.type === 'reverse-drift') return editCourse(state, draft, command)
  if (!isEditorUiCommand(command) || !DRIFT_CONTROLS.has(command.type)) return state
  if (command.type === 'set-editor-tool' && !driftTool(command.tool)) return state
  return { ...state, editorUi: reduceEditorUi(state.editorUi, command, state.editor.environmentId), notice: null }
}

function resetCourse(state: AppSnapshot, draft: DriftDraft) {
  const { points, seconds, laps } = draft.initial
  const track = driftDraftTrack(draft.initial, state.currentTrack?.name ?? 'Drift')
  const restored = createEditorState(points, track.trees, track.start, track.terrain, track)
  const clearLayers = { cityscapeAppearance: {}, desertAppearance: {}, kidsRoomAppearance: {} }
  const editor = patchEditorState(state.editor, { ...clearLayers, ...restored })
  return updateDraft({ ...state, editorUi: editorControlsAfterEdit(state, editor, 'clear') },
    { ...draft, seconds, laps, exit: undefined }, editor)
}

export function changeDriftDraft(state: AppSnapshot, draft: DriftDraft, command: AppCommand): AppSnapshot {
  const show = (overlay: AppOverlay) => ({ ...state, overlay, notice: null })
  switch (command.type) {
    case 'open-editor-menu': return show({ type: 'drift-tools' })
    case 'save-current-track': return show({ type: 'drift-save' })
    case 'close-overlay': return { ...show({ type: 'none' }), driftEditor: { ...draft, exit: undefined } }
    case 'set-drift-rules': return changeRules(state, draft, command)
    case 'select-drift-car': return isCarId(command.car) ? { ...state, driftEditor: { ...draft, car: command.car } } : state
    case 'reset-drift': return resetCourse(show({ type: 'none' }), draft)
    default: return editDraft(state, draft, command)
  }
}

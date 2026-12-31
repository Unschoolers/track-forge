import type { AppSnapshot, DriftDraft } from '../appState'
import type { EditorTool } from '@/domain/editor/editorGeometry'
import type { EditorState } from '@/domain/editor/editorState'
import { driftRoadIssue, layoutFromRoad } from '@/domain/track/driftTrack'

export function driftTool(tool: EditorTool): boolean {
  return ['draw', 'select', 'insert', 'texture', 'zone', 'pan', 'tree', 'erase'].includes(tool)
}

export function driftLayout(state: Pick<AppSnapshot, 'editor'>, { seconds, laps }: DriftDraft) {
  return layoutFromRoad(state.editor, { seconds, laps })
}

/** The editor owns the road, history and rules. Only test car and inline guidance live here. */
export function driftPresentation(state: AppSnapshot, previous: AppSnapshot): AppSnapshot {
  if (state.editorTestDrive) return state
  const { editor } = state
  if (state.mode !== 'editor' || !editor.drift) {
    return state.driftEditor ? { ...state, driftEditor: undefined } : state
  }
  const entering = enteringDrift(state, previous)
  const draft = entering ? undefined : state.driftEditor
  if (draft && unchangedRoad(previous.editor, editor)) return state
  const car = draft?.car ?? state.preferences.car
  const issue = driftRoadIssue(editor, editor.drift)
  const driftEditor = { ...editor.drift, car, issue }
  const editorUi = entering ? { ...state.editorUi, surface: 'street' as const, selectedPoint: null,
    selectedCrossing: null, tool: 'draw' as const } : state.editorUi
  return { ...state, driftEditor, editorUi }
}

function enteringDrift(state: AppSnapshot, previous: AppSnapshot) {
  return !state.driftEditor || (!previous.editorTestDrive && previous.currentTrack?.id !== state.currentTrack?.id)
}

function unchangedRoad(previous: EditorState, editor: EditorState) {
  if (editor.gestureStart) return true
  return !previous.gestureStart && previous.points === editor.points && previous.drift === editor.drift &&
    previous.routeKind === editor.routeKind
}

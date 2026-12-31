import { ROAD_LENGTH_REJECTION } from './editorConstraints'
import type { EditorCommand, EditorCommandResult, EditorState } from '@/domain/editor/editorState'
import { applyEditorCommand, patchEditorState } from '@/domain/editor/editorState'
import { strokeControls } from '@/domain/editor/driftDrawing'
import { driftRoadWithinLengthLimit, isDriftPosition, street } from '@/domain/race/driftLayouts'
import type { TrackPoint, Vector2 } from '@/domain/model'

// All non-road tools use the same operations and history as a standard track.
const EDIT_COMMANDS = new Set<EditorCommand['type']>([
  'begin-gesture', 'add-point', 'move-point', 'erase-point', 'insert-point', 'clear', 'finalize-draw',
  'end-gesture', 'cancel-gesture', 'undo', 'redo', 'expand', 'set-environment', 'set-texture-paint', 'set-scenery-zones',
  'add-scenery-prop', 'move-scenery-prop', 'erase-scenery-prop', 'transform-scenery',
  'add-tree', 'move-tree', 'erase-tree', 'set-tree-season',
])

export function applyDriftEdit(
  editor: EditorState,
  command: EditorCommand | { readonly type: 'reverse-drift' },
): EditorCommandResult {
  if (command.type === 'reverse-drift') return { state: reverseRoad(editor), rejection: null }
  if (command.type === 'finalize-draw') return { state: finalizeRoadStroke(editor, command), rejection: null }
  const valid = EDIT_COMMANDS.has(command.type) && roadCommand(command)
  if (!valid) return { state: editor, rejection: null }
  const result = applyEditorCommand(editor, valid)
  if (valid.type === 'expand' && !result.rejection && !expandable(result.state)) {
    return { state: editor, rejection: ROAD_LENGTH_REJECTION }
  }
  return result
}

function expandable(editor: EditorState): boolean {
  return editor.points.every(isDriftPosition) && driftRoadWithinLengthLimit(editor)
}

function roadCommand(command: EditorCommand): EditorCommand | undefined {
  if (command.type === 'move-point') {
    const { x, y } = command.point
    return isDriftPosition({ x, y }) ? { ...command, point: { x, y } } : undefined
  }
  if (command.type === 'add-point' || command.type === 'insert-point') {
    const point = roadPoint(command.point)
    return point ? { ...command, point } : undefined
  }
  return command
}

function roadPoint(point: Vector2): TrackPoint | undefined {
  return isDriftPosition(point) ? street([point])[0] : undefined
}

function finalizeRoadStroke(
  editor: EditorState,
  command: Extract<EditorCommand, { type: 'finalize-draw' }>,
): EditorState {
  const startIndex = command.startIndex
  if (!Number.isInteger(startIndex) || startIndex < 0 || startIndex > editor.points.length ||
      !Number.isFinite(command.zoom) || command.zoom <= 0) return editor

  const prefix = editor.points.slice(0, startIndex)
  const samples = editor.points.slice(startIndex)
  if (!samples.length || !samples.every(isDriftPosition)) return cancelStroke(editor)
  const additions = strokeControls({ routeKind: editor.routeKind, points: prefix }, samples, command.zoom)
  if (!additions.length) return cancelStroke(editor)
  const points = [...prefix, ...additions]
  return patchEditorState(editor, { points })
}

function cancelStroke(editor: EditorState): EditorState {
  return applyEditorCommand(editor, { type: 'cancel-gesture' }).state
}

function reverseRoad(editor: EditorState): EditorState {
  if (editor.routeKind === 'circuit') {
    const [start, ...route] = editor.points
    return start && route.length > 1
      ? patchEditorState(editor, { points: [start, ...route.reverse()] })
      : editor
  }
  return editor.points.length > 1
    ? patchEditorState(editor, { points: [...editor.points].reverse() })
    : editor
}
